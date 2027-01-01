//! Only explicit user-approved updates. Native verification binds a signed
//! stable release to an exact repository asset, never a renderer-supplied URL.
use base64::{engine::general_purpose::STANDARD,Engine as _};
use reqwest::{Client,Url,header};
use ring::{digest,rand::{SecureRandom,SystemRandom},signature};
use serde_json::{Value,json};
use std::{fs::{self,File,OpenOptions},io::{Read,Write},path::{Path,PathBuf},sync::{Mutex,OnceLock,atomic::{AtomicU8,Ordering}},time::Duration};
use tauri::Manager;

const REPO:&str="KTL-deep/MangoReader";
const LATEST:&str="https://api.github.com/repos/KTL-deep/MangoReader/releases/latest";
const MANIFEST:&str="MangoReader-update-v1.json";
const PUBLIC_KEY:[u8;32]=[0x5a,0x22,0x3e,0xf2,0x43,0x50,0xbc,0x93,0x00,0x66,0x12,0xdc,0xdb,0x99,0xb5,0xe3,0x01,0x4a,0x20,0xba,0x9f,0x6f,0x64,0x17,0x03,0xcd,0xc7,0xd1,0x1e,0x8b,0xc2,0x18];
const METADATA_CAP:usize=256*1024;
const MANIFEST_CAP:usize=128*1024;
const PAYLOAD_CAP:usize=64*1024;
const MB:u64=1024*1024;
const BAD:&str="Не удалось безопасно проверить обновление.";
const CANCELED:&str="Обновление отменено.";

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Target {AndroidArm64,WindowsPortable,WindowsSetup}
impl Target{
    fn key(self)->&'static str{match self{Self::AndroidArm64=>"androidArm64",Self::WindowsPortable=>"windowsX64",Self::WindowsSetup=>"windowsSetupX64"}}
    fn name(self,v:&str)->String{match self{Self::AndroidArm64=>format!("MangoReader-{v}-Android.apk"),Self::WindowsPortable=>format!("MangoReader-{v}-Windows-x64.exe"),Self::WindowsSetup=>format!("MangoReader-{v}-Windows-x64-Setup.exe")}}
    fn limit(self)->u64{match self{Self::AndroidArm64|Self::WindowsPortable=>128*MB,Self::WindowsSetup=>256*MB}}
}
#[derive(Clone,Debug,PartialEq,Eq)]
struct Asset{target:Target,name:String,size:u64,sha:String}
#[derive(Clone,Debug,PartialEq,Eq)]
struct Checked{version:String,published_at:String,notes:Vec<String>,asset:Asset}
#[derive(Clone)]
struct Staged{checked:Checked,path:PathBuf}
#[derive(Default)]
struct State{checked:Option<Checked>,staged:Option<Staged>,permission_required:bool}
fn state()->&'static Mutex<State>{static S:OnceLock<Mutex<State>>=OnceLock::new();S.get_or_init(||Mutex::new(State::default()))}
// 0 idle, 1 active, 2 cancellation requested; a single atomic avoids races
// between marking a request active and resetting its cancellation flag.
static OP:AtomicU8=AtomicU8::new(0);
struct Operation;
impl Operation{
    fn begin()->Result<Self,String>{
        OP.compare_exchange(0,1,Ordering::AcqRel,Ordering::Acquire).map_err(|_|"Проверка или загрузка обновления уже выполняется.".to_owned())?;
        Ok(Self)
    }
}
impl Drop for Operation{fn drop(&mut self){OP.store(0,Ordering::Release)}}
fn canceled()->Result<(),String>{if OP.load(Ordering::Acquire)==2{Err(CANCELED.into())}else{Ok(())}}
fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
fn version(v:&str)->Option<[u32;3]>{
    let p:Vec<_>=v.split('.').collect();if p.len()!=3{return None}
    let mut out=[0;3];for (i,s) in p.iter().enumerate(){if s.is_empty()||s.len()>9||s.len()>1&&s.starts_with('0')||!s.bytes().all(|b|b.is_ascii_digit()){return None}out[i]=s.parse().ok()?}
    Some(out)
}
fn newer(v:&str,current:&str)->bool{matches!((version(v),version(current)),(Some(a),Some(b)) if a>b)}
fn exact_keys(v:&Value,keys:&[&str])->bool{v.as_object().is_some_and(|o|o.len()==keys.len()&&keys.iter().all(|k|o.contains_key(*k)))}
fn is_hash(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn valid_date(s:&str)->bool{
    let b=s.as_bytes();if !matches!(b.len(),20|24){return false}
    for (i,c) in b.iter().enumerate(){let want=match i{4|7=>Some(b'-'),10=>Some(b'T'),13|16=>Some(b':'),19 if b.len()==24=>Some(b'.'),i if i==b.len()-1=>Some(b'Z'),_=>None};if want.map_or(!c.is_ascii_digit(),|v|*c!=v){return false}}
    true
}
fn plain_notes(v:&Value)->Result<Vec<String>,String>{
    let lines=v.as_array().ok_or(BAD)?;if lines.len()>64{return Err(BAD.into())}
    let mut out=Vec::new();for l in lines{
        let text=l.as_str().ok_or(BAD)?;if text.len()>2048{return Err(BAD.into())}
        let clean:String=text.chars().filter(|c|!c.is_control()&&!matches!(c,'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')).take(180).collect();
        if !clean.trim().is_empty(){out.push(clean.trim().to_owned());if out.len()>=8{break}}
    }Ok(out)
}
fn parse_asset(v:&Value,target:Target,ver:&str)->Result<Asset,String>{
    if !exact_keys(v,&["name","size","sha256"]){return Err(BAD.into())}
    let name=v["name"].as_str().ok_or(BAD)?;let size=v["size"].as_u64().ok_or(BAD)?;let sha=v["sha256"].as_str().ok_or(BAD)?;
    if name!=target.name(ver)||size==0||size>target.limit()||!is_hash(sha){return Err(BAD.into())}
    Ok(Asset{target,name:name.to_owned(),size,sha:sha.to_owned()})
}
fn release_version(body:&[u8])->Result<String,String>{
    let v:Value=serde_json::from_slice(body).map_err(|_|BAD)?;if v["draft"].as_bool()!=Some(false)||v["prerelease"].as_bool()!=Some(false){return Err(BAD.into())}
    let tag=v["tag_name"].as_str().ok_or(BAD)?;let ver=tag.strip_prefix('v').ok_or(BAD)?;
    if version(ver).is_none()||v["html_url"].as_str()!=Some(format!("https://github.com/{REPO}/releases/tag/{tag}").as_str()){return Err(BAD.into())}
    Ok(ver.to_owned())
}
fn parse_manifest(body:&[u8],ver:&str,target:Target,key:&[u8])->Result<Checked,String>{
    if body.len()>MANIFEST_CAP||version(ver).is_none(){return Err(BAD.into())}
    let envelope:Value=serde_json::from_slice(body).map_err(|_|BAD)?;
    if !exact_keys(&envelope,&["schema","payload","signature"])||envelope["schema"].as_u64()!=Some(1){return Err(BAD.into())}
    let encoded=envelope["payload"].as_str().ok_or(BAD)?;let sig_encoded=envelope["signature"].as_str().ok_or(BAD)?;
    if encoded.len()>PAYLOAD_CAP*4/3+8||sig_encoded.len()>96{return Err(BAD.into())}
    let payload=STANDARD.decode(encoded).map_err(|_|BAD)?;let sig=STANDARD.decode(sig_encoded).map_err(|_|BAD)?;
    if payload.is_empty()||payload.len()>PAYLOAD_CAP||sig.len()!=64{return Err(BAD.into())}
    signature::UnparsedPublicKey::new(&signature::ED25519,key).verify(&payload,&sig).map_err(|_|"Подпись обновления не прошла проверку.")?;
    let v:Value=serde_json::from_slice(&payload).map_err(|_|BAD)?;
    if !exact_keys(&v,&["schema","repository","version","publishedAt","notes","assets"])||v["schema"].as_u64()!=Some(1)||v["repository"].as_str()!=Some(REPO)||v["version"].as_str()!=Some(ver){return Err(BAD.into())}
    let date=v["publishedAt"].as_str().filter(|s|valid_date(s)).ok_or(BAD)?;
    let notes=plain_notes(&v["notes"])?;
    let assets=&v["assets"];
    if !exact_keys(assets,&["androidArm64","windowsX64","windowsSetupX64","windowsPortableZip"]){return Err(BAD.into())}
    // Check all declared artifacts, even though only the current platform is
    // requested. A release manifest must describe the full expected set.
    for t in [Target::AndroidArm64,Target::WindowsPortable,Target::WindowsSetup]{parse_asset(&assets[t.key()],t,ver)?;}
    let zip=&assets["windowsPortableZip"];
    if !exact_keys(zip,&["name","size","sha256"])||zip["name"].as_str()!=Some(format!("MangoReader-{ver}-Windows-x64-Portable.zip").as_str())||!zip["size"].as_u64().is_some_and(|n|n>0&&n<=512*MB)||!zip["sha256"].as_str().is_some_and(is_hash){return Err(BAD.into())}
    Ok(Checked{version:ver.to_owned(),published_at:date.to_owned(),notes,asset:parse_asset(&assets[target.key()],target,ver)?})
}
fn asset_url(ver:&str,name:&str)->Result<Url,String>{
    if version(ver).is_none()||!(name==MANIFEST||[Target::AndroidArm64,Target::WindowsPortable,Target::WindowsSetup].iter().any(|t|t.name(ver)==name)){return Err(BAD.into())}
    Url::parse(&format!("https://github.com/{REPO}/releases/download/v{ver}/{name}")).map_err(|_|BAD.into())
}
fn cdn_url(raw:&str)->Result<Url,String>{
    // Only the explicit release asset delivery hosts, never credentials,
    // fragments, alternate ports, path traversal or another repo URL.
    if raw.len()>8192||raw.contains('\\')||raw.chars().any(|c|c.is_control()){return Err(BAD.into())}
    let u=Url::parse(raw).map_err(|_|BAD)?;
    if u.scheme()!="https"||!matches!(u.host_str(),Some("release-assets.githubusercontent.com"|"objects.githubusercontent.com"))||u.port_or_known_default()!=Some(443)||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||!u.path().starts_with("/github-production-release-asset"){return Err("Небезопасное перенаправление обновления.".into())}
    let raw_path=raw.split_once("://").and_then(|(_,s)|s.find('/').map(|i|&s[i..])).and_then(|p|p.split('?').next()).ok_or(BAD)?;
    if raw_path.split('/').any(|s|crate::dav::decode_segment(s).is_none_or(|v|v=="."||v==".."||v.chars().any(|c|c=='/'||c=='\\'||c.is_control()))){return Err("Небезопасное перенаправление обновления.".into())}
    Ok(u)
}
fn client()->Result<Client,String>{
    let roots=rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let tls=rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions().map_err(|_|BAD)?.with_root_certificates(roots).with_no_client_auth();
    Client::builder().tls_backend_preconfigured(tls).https_only(true).no_proxy().redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(180))
        .user_agent("MangoReader-Update-v1").build().map_err(|_|BAD.into())
}
async fn get(cli:&Client,url:Url,metadata:bool)->Result<reqwest::Response,String>{
    let mut url=url;for hop in 0..=2{
        canceled()?;
        let mut req=cli.get(url.clone()).header(header::ACCEPT_ENCODING,"identity");
        if metadata{req=req.header(header::ACCEPT,"application/vnd.github+json").header("X-GitHub-Api-Version","2022-11-28").timeout(Duration::from_secs(12))}else{req=req.header(header::ACCEPT,"application/octet-stream")}
        let res=req.send().await.map_err(|_|"Не удалось подключиться к серверу обновлений.")?;
        canceled()?;
        let code=res.status().as_u16();
        if code==200{
            if res.headers().get(header::CONTENT_ENCODING).is_some_and(|h|h.to_str().ok()!=Some("identity")){return Err(BAD.into())}
            return Ok(res)
        }
        if metadata||!matches!(code,301|302|303|307|308)||hop==2{return Err("Релиз или файл обновления недоступен.".into())}
        let location=res.headers().get(header::LOCATION).and_then(|v|v.to_str().ok()).ok_or(BAD)?;
        url=cdn_url(location)?;
    }Err(BAD.into())
}
async fn bounded(mut res:reqwest::Response,cap:usize)->Result<Vec<u8>,String>{
    if res.content_length().unwrap_or(0)>cap as u64{return Err(BAD.into())}
    let mut out=Vec::new();while let Some(chunk)=res.chunk().await.map_err(|_|"Загрузка обновления прервана.")?{
        canceled()?;if out.len()+chunk.len()>cap{return Err(BAD.into())}out.extend_from_slice(&chunk)
    }Ok(out)
}
#[cfg(target_os="windows")]
fn installed_windows()->bool{
    use winreg::{RegKey,enums::{HKEY_CURRENT_USER,HKEY_LOCAL_MACHINE,KEY_READ,KEY_WOW64_64KEY,KEY_WOW64_32KEY}};
    let Ok(exe)=std::env::current_exe().and_then(fs::canonicalize)else{return false};
    let Some(parent)=exe.parent()else{return false};
    // Only this application's exact uninstall keys are inspected. No generic
    // installed-app scan, and the marker must agree with the running exe.
    for root in [HKEY_CURRENT_USER,HKEY_LOCAL_MACHINE]{
        let key=RegKey::predef(root);
        for name in ["Mango Reader","ru.ktl.mangoreader","MangoReader"]{
            let path=format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{name}");
            for flags in [KEY_READ,KEY_READ|KEY_WOW64_64KEY,KEY_READ|KEY_WOW64_32KEY]{
                let Ok(k)=key.open_subkey_with_flags(&path,flags)else{continue};
                let Ok(display):Result<String,_>=k.get_value("DisplayName")else{continue};
                if display!="Mango Reader"{continue}
                let Ok(location):Result<String,_>=k.get_value("InstallLocation")else{continue};
                if let Ok(dir)=fs::canonicalize(Path::new(location.trim_matches('"'))){
                    if dir==parent&&dir.join("uninstall.exe").is_file(){return true}
                }
            }
        }
    }false
}
fn platform()->Result<Target,String>{
    #[cfg(all(target_os="android",target_arch="aarch64"))]{return Ok(Target::AndroidArm64)}
    #[cfg(all(target_os="windows",target_arch="x86_64"))]{return Ok(if installed_windows(){Target::WindowsSetup}else{Target::WindowsPortable})}
    #[allow(unreachable_code)]Err("Для этой платформы автоматическая загрузка обновлений недоступна.".into())
}
fn safe_remove(staged:&Staged){
    // Only unlink the exact file already created by this process; never walk
    // or recursively delete staging directories.
    if let Some(dir)=staged.path.parent(){let _=fs::remove_file(&staged.path);let _=fs::remove_dir(dir);}
}
fn reset_checked(){
    if let Ok(mut s)=state().lock(){if let Some(old)=s.staged.take(){safe_remove(&old)}s.checked=None;s.permission_required=false}
}
#[tauri::command]
pub async fn reader_update_check()->Result<Value,String>{
    let _operation=Operation::begin()?;
    // A previous permission-required verified stage is not authority for a
    // later check. All subsequent install requests must bind this check.
    reset_checked();
    let target=platform()?;
    let cli=client()?;
    let meta=bounded(get(&cli,Url::parse(LATEST).map_err(|_|BAD)?,true).await?,METADATA_CAP).await?;
    let ver=release_version(&meta)?;
    if !newer(&ver,env!("CARGO_PKG_VERSION")){return Ok(Value::Null)}
    let signed=bounded(get(&cli,asset_url(&ver,MANIFEST)?,false).await?,MANIFEST_CAP).await?;
    let checked=parse_manifest(&signed,&ver,target,&PUBLIC_KEY)?;
    canceled()?;
    let result=json!({"version":checked.version,"notes":checked.notes,"publishedAt":checked.published_at});
    state().lock().map_err(|_|BAD)?.checked=Some(checked);
    Ok(result)
}
#[cfg(target_os="android")]
pub struct ReaderUpdate(pub tauri::plugin::PluginHandle<tauri::Wry>);
async fn cache_root(app:&tauri::AppHandle)->Result<PathBuf,String>{
    #[cfg(target_os="android")]{
        let plugin=app.try_state::<ReaderUpdate>().ok_or(BAD)?;
        let v=plugin.0.run_mobile_plugin_async::<Value>("cacheRoot",()).await.map_err(|_|BAD)?;
        return Ok(PathBuf::from(v["path"].as_str().ok_or(BAD)?))
    }
    #[cfg(not(target_os="android"))] {app.path().app_local_data_dir().map_err(|_|"Не удалось открыть папку обновлений.".into())}
}
fn stage_directory(root:&Path)->Result<PathBuf,String>{
    fs::create_dir_all(root).map_err(|_|"Не удалось создать папку обновлений.")?;
    let base=fs::canonicalize(root).map_err(|_|BAD)?;let updates=root.join("reader-updates");
    match fs::create_dir(&updates){Ok(())=>{},Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err(BAD.into())}
    if fs::symlink_metadata(&updates).map_err(|_|BAD)?.file_type().is_symlink()||fs::canonicalize(&updates).map_err(|_|BAD)?!=base.join("reader-updates"){return Err(BAD.into())}
    let mut random=[0u8;16];SystemRandom::new().fill(&mut random).map_err(|_|BAD)?;
    let dir=updates.join(hex(&random));fs::create_dir(&dir).map_err(|_|BAD)?;
    Ok(dir)
}
struct Partial{dir:PathBuf,file:PathBuf,keep:bool}
impl Drop for Partial{fn drop(&mut self){if !self.keep{let _=fs::remove_file(&self.file);let _=fs::remove_dir(&self.dir);}}}
async fn download(app:&tauri::AppHandle,checked:&Checked)->Result<Staged,String>{
    let root=cache_root(app).await?;let dir=stage_directory(&root)?;let tmp=dir.join("download.part");
    let mut partial=Partial{dir:dir.clone(),file:tmp.clone(),keep:false};
    let mut file=OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|_|BAD)?;
    let cli=client()?;let mut res=get(&cli,asset_url(&checked.version,&checked.asset.name)?,false).await?;
    if res.content_length().is_some_and(|len|len!=checked.asset.size){return Err("Размер обновления не совпадает с подписанным манифестом.".into())}
    let mut hash=digest::Context::new(&digest::SHA256);let mut count=0u64;
    while let Some(c)=res.chunk().await.map_err(|_|"Загрузка обновления прервана.")?{
        canceled()?;
        count=count.checked_add(c.len() as u64).ok_or(BAD)?;if count>checked.asset.size{return Err("Размер обновления не совпадает с подписанным манифестом.".into())}
        file.write_all(&c).map_err(|_|"Не удалось сохранить обновление.")?;hash.update(&c);
    }
    canceled()?;
    if count!=checked.asset.size||hex(hash.finish().as_ref())!=checked.asset.sha{return Err("Контрольная сумма обновления не совпадает.".into())}
    file.sync_all().map_err(|_|BAD)?;drop(file);let final_path=dir.join(&checked.asset.name);
    fs::rename(&tmp,&final_path).map_err(|_|BAD)?;partial.file=final_path.clone();partial.keep=true;
    Ok(Staged{checked:checked.clone(),path:final_path})
}
fn verify_file(staged:&Staged)->Result<(),String>{
    let meta=fs::symlink_metadata(&staged.path).map_err(|_|BAD)?;
    if !meta.is_file()||meta.file_type().is_symlink()||meta.len()!=staged.checked.asset.size{return Err(BAD.into())}
    let mut file=File::open(&staged.path).map_err(|_|BAD)?;let mut buf=[0u8;65536];let mut sum=digest::Context::new(&digest::SHA256);let mut count=0u64;
    loop{canceled()?;let n=file.read(&mut buf).map_err(|_|BAD)?;if n==0{break}count+=n as u64;if count>staged.checked.asset.size{return Err(BAD.into())}sum.update(&buf[..n]);}
    if count!=staged.checked.asset.size||hex(sum.finish().as_ref())!=staged.checked.asset.sha{return Err("Контрольная сумма обновления не совпадает.".into())}
    Ok(())
}
#[cfg(target_os="windows")]
fn windows_handoff(staged:&Staged)->Result<Value,String>{
    use std::{ffi::c_void,os::windows::ffi::OsStrExt,ptr};
    #[link(name="shell32")]extern "system"{fn ShellExecuteW(hwnd:*mut c_void,op:*const u16,file:*const u16,args:*const u16,dir:*const u16,show:i32)->isize;}
    let target=staged.checked.asset.target;
    // Confirm an x64 PE file before either executable handoff (signed hash is
    // still the main trust check), avoiding mislabeled archives and scripts.
    // Deny write/delete sharing while the verified image is handed to CreateProcess.
    // Avoid ShellExecute for executable launch: no delayed elevation or force-close.
    use std::os::windows::fs::OpenOptionsExt;
    let mut f=OpenOptions::new().read(true).share_mode(0x00000001).open(&staged.path).map_err(|_|BAD)?;
    let mut ctx=digest::Context::new(&digest::SHA256);let mut buf=[0u8;65536];let mut bytes=0u64;
    loop{canceled()?;let n=f.read(&mut buf).map_err(|_|BAD)?;if n==0{break}bytes+=n as u64;if bytes>staged.checked.asset.size{return Err(BAD.into())}ctx.update(&buf[..n]);}
    if bytes!=staged.checked.asset.size||hex(ctx.finish().as_ref())!=staged.checked.asset.sha{return Err("Контрольная сумма обновления не совпадает.".into())}
    use std::io::{Seek,SeekFrom};
    f.seek(SeekFrom::Start(0)).map_err(|_|BAD)?;
    let mut mz=[0u8;64];f.read_exact(&mut mz).map_err(|_|BAD)?;
    if &mz[..2]!=b"MZ"{return Err(BAD.into())}
    let off=u32::from_le_bytes(mz[60..64].try_into().map_err(|_|BAD)?) as u64;
    if off>staged.checked.asset.size.saturating_sub(6){return Err(BAD.into())}
    f.seek(SeekFrom::Start(off)).map_err(|_|BAD)?;let mut pe=[0u8;6];f.read_exact(&mut pe).map_err(|_|BAD)?;
    let machine=u16::from_le_bytes([pe[4],pe[5]]);
    // NSIS Setup is commonly a 32-bit installer stub for a signed x64 package.
    // The portable program itself must be an x64 executable.
    if pe[..4]!=[b'P',b'E',0,0]||!(machine==0x8664||target==Target::WindowsSetup&&machine==0x014c){return Err(BAD.into())}
    canceled()?;
    if target==Target::WindowsSetup&&!installed_windows(){return Err("Способ установки изменился. Проверьте релиз ещё раз.".into())}
    if target==Target::WindowsSetup{
        canceled()?;
        // Standard per-user installer, exact absolute signed path, no silent
        // flags, no elevation request, no overwrite/forced close by this app.
        // Lock stays held until the new process image has been opened.
        if std::process::Command::new(&staged.path).spawn().is_ok(){
            drop(f);
            return Ok(json!({"status":"installer-opened","message":"Проверенный установщик открыт. Следуйте его указаниям; приложение не закрывается автоматически."}))
        }
        // If a Windows policy/elevation requirement prevents CreateProcess,
        // do not retry an executable launch through a delayed shell/UAC path.
        // Reveal the verified download for an explicit manual launch instead.
    }
    drop(f);canceled()?;
    let open:Vec<u16>="open".encode_utf16().chain(Some(0)).collect();
    let selected=staged.path.parent().ok_or(BAD)?;
    let path:Vec<u16>=selected.as_os_str().encode_wide().chain(Some(0)).collect();
    let result=unsafe{ShellExecuteW(ptr::null_mut(),open.as_ptr(),path.as_ptr(),ptr::null(),ptr::null(),1)};
    let message=if target==Target::WindowsSetup{
        "Проверенный установщик сохранён. Закройте Mango Reader и запустите установщик вручную; автоматический запуск Windows не разрешил."
    }else if result>32{
        "Проверенная переносная версия сохранена в открытой папке. Закройте Mango Reader и запустите новый EXE вручную. Старая версия сохранена."
    }else{
        "Проверенная переносная версия сохранена. Откройте указанный файл вручную после закрытия Mango Reader. Старая версия сохранена."
    };
    Ok(json!({"status":"downloaded","path":staged.path.to_string_lossy(),"message":message}))

}
async fn handoff(app:&tauri::AppHandle,staged:&Staged)->Result<Value,String>{
    verify_file(staged)?;
    #[cfg(target_os="android")] {
        let plugin=app.try_state::<ReaderUpdate>().ok_or(BAD)?;
        let args=json!({"path":staged.path.to_string_lossy(),"version":staged.checked.version,"sha256":staged.checked.asset.sha,"size":staged.checked.asset.size});
        let v=plugin.0.run_mobile_plugin_async::<Value>("verify",args.clone()).await.map_err(|_|"Не удалось проверить APK.")?;
        canceled()?;
        match v["status"].as_str(){
            Some("permission-required")=>Ok(json!({"status":"permission-required","message":"Разрешите установку обновлений для Mango Reader в системных настройках и затем повторите нажатие «Обновить»."})),
            Some("ready")=>{let done=plugin.0.run_mobile_plugin_async::<Value>("launch",args).await.map_err(|_|"Не удалось открыть системный установщик Android.")?;
                if done["status"].as_str()!=Some("installer-opened"){return Err(BAD.into())}
                Ok(json!({"status":"installer-opened","message":"Открыто системное подтверждение установки. Завершите обновление в Android."}))
            }
            _=>Err(BAD.into())
        }
    }
    #[cfg(target_os="windows")]{let _=app;windows_handoff(staged)}
    #[cfg(not(any(target_os="android",target_os="windows")))]{let _=app;Err(BAD.into())}
}
#[tauri::command]
pub async fn reader_update_download_install(app:tauri::AppHandle,version:String)->Result<Value,String>{
    let _operation=Operation::begin()?;
    let (checked,reuse)={
        let mut s=state().lock().map_err(|_|BAD)?;
        let checked=s.checked.clone().ok_or("Сначала проверьте наличие обновления.")?;
        if checked.version!=version||!newer(&version,env!("CARGO_PKG_VERSION"))||platform()?!=checked.asset.target{return Err("Подтверждённая версия обновления изменилась.".into())}
        s.permission_required=false;let reuse=match s.staged.take(){Some(v) if v.checked==checked=>Some(v),Some(v)=>{safe_remove(&v);None},None=>None};
        (checked,reuse)
    };
    let staged=if let Some(staged)=reuse{if verify_file(&staged).is_ok(){staged}else{safe_remove(&staged);canceled()?;download(&app,&checked).await?}}else{download(&app,&checked).await?};
    let outcome=handoff(&app,&staged).await;
    match outcome{
        Ok(v) if v["status"].as_str()==Some("permission-required")=>{
            let mut s=state().lock().map_err(|_|BAD)?;s.permission_required=true;s.staged=Some(staged);Ok(v)
        }
        Ok(v)=>{let mut s=state().lock().map_err(|_|BAD)?;s.checked=None;s.permission_required=false;Ok(v)}
        Err(e)=>{safe_remove(&staged);if e==CANCELED{Ok(json!({"status":"cancelled","message":CANCELED}))}else{Err(e)}}
    }
}
#[tauri::command]
pub fn reader_update_cancel()->bool{
    OP.compare_exchange(1,2,Ordering::AcqRel,Ordering::Acquire).is_ok()||OP.load(Ordering::Acquire)==2
}
#[tauri::command]
pub async fn reader_update_open_install_settings(app:tauri::AppHandle)->Result<bool,String>{
    #[cfg(target_os="android")]{
        if OP.load(Ordering::Acquire)!=0{return Err("Дождитесь завершения загрузки.".into())}
        let allowed={let s=state().lock().map_err(|_|BAD)?;s.permission_required&&s.staged.is_some()};
        if !allowed{return Err("Сначала подготовьте и подтвердите обновление.".into())}
        let plugin=app.try_state::<ReaderUpdate>().ok_or(BAD)?;
        let v=plugin.0.run_mobile_plugin_async::<Value>("openSettings",()).await.map_err(|_|BAD)?;
        Ok(v["opened"].as_bool()==Some(true))
    }
    #[cfg(not(target_os="android"))]{let _=app;Ok(false)}
}
#[cfg(test)]
mod tests{
    use super::*;
    use ring::signature::{Ed25519KeyPair,KeyPair};
    fn fixture()->Value{
        let v="0.1.18";let mut assets=serde_json::Map::new();for t in [Target::AndroidArm64,Target::WindowsPortable,Target::WindowsSetup]{assets.insert(t.key().into(),json!({"name":t.name(v),"size":30,"sha256":"a".repeat(64)}));}
        assets.insert("windowsPortableZip".into(),json!({"name":"MangoReader-0.1.18-Windows-x64-Portable.zip","size":50,"sha256":"b".repeat(64)}));
        json!({"schema":1,"repository":REPO,"version":v,"publishedAt":"2027-01-01T00:00:00.000Z","notes":["Тест"],"assets":assets})
    }
    fn envelope(payload:&Value)->(Vec<u8>,Vec<u8>){
        let key=Ed25519KeyPair::from_seed_unchecked(&[7u8;32]).unwrap();
        let data=serde_json::to_vec(payload).unwrap();let signed=key.sign(&data);
        (serde_json::to_vec(&json!({"schema":1,"payload":STANDARD.encode(data),"signature":STANDARD.encode(signed.as_ref())})).unwrap(),key.public_key().as_ref().to_vec())
    }
    #[test]fn stable_and_pinned_paths(){
        for v in ["0.1.18","1.0.0","10.20.300"]{assert!(version(v).is_some())}
        for v in ["v0.1.18","0.01.18","0.1.18-beta","0.1.18+foo","0.1"," 0.1.18","0.1.18/../x"]{assert!(version(v).is_none())}
        assert!(newer("0.1.18","0.1.17"));assert!(!newer("0.1.17","0.1.17"));assert!(!newer("0.1.16","0.1.17"));
        assert!(asset_url("0.1.18","MangoReader-0.1.18-Android.apk").is_ok());
        assert!(asset_url("0.1.18","../MangoReader-0.1.18-Android.apk").is_err());
        assert!(asset_url("0.1.18","MangoReader-0.1.17-Android.apk").is_err());
        assert!(cdn_url("https://release-assets.githubusercontent.com/github-production-release-asset/42/x?opaque=1").is_ok());
        for u in ["http://release-assets.githubusercontent.com/github-production-release-asset/x","https://other.invalid/github-production-release-asset/x","https://release-assets.githubusercontent.com:444/github-production-release-asset/x","https://a@release-assets.githubusercontent.com/github-production-release-asset/x","https://release-assets.githubusercontent.com/github-production-release-asset/../x","https://release-assets.githubusercontent.com/github-production-release-asset/%2e%2e/x","https://release-assets.githubusercontent.com/github-production-release-asset/x#fragment"]{assert!(cdn_url(u).is_err(),"{u}")}
        let meta=json!({"draft":false,"prerelease":false,"tag_name":"v0.1.18","html_url":"https://github.com/KTL-deep/MangoReader/releases/tag/v0.1.18"});
        assert_eq!(release_version(&serde_json::to_vec(&meta).unwrap()).unwrap(),"0.1.18");
    }
    #[test]fn signature_and_manifest_guards(){
        let payload=fixture();let (body,key)=envelope(&payload);
        let got=parse_manifest(&body,"0.1.18",Target::AndroidArm64,&key).unwrap();
        assert_eq!(got.asset.name,"MangoReader-0.1.18-Android.apk");
        assert_eq!(hex(&PUBLIC_KEY),"5a223ef24350bc93006612dcdb99b5e3014a20ba9f6f641703cdc7d11e8bc218");
        assert!(parse_manifest(&body,"0.1.18",Target::AndroidArm64,&PUBLIC_KEY).is_err());
        assert!(parse_manifest(&body,"0.1.19",Target::AndroidArm64,&key).is_err());
        let mut tampered:Value=serde_json::from_slice(&body).unwrap();tampered["payload"]=json!(STANDARD.encode(br#"{}"#));
        assert!(parse_manifest(&serde_json::to_vec(&tampered).unwrap(),"0.1.18",Target::AndroidArm64,&key).is_err());
        for (field,val) in [("repository",json!("Other/Reader")),("version",json!("0.1.17")),("schema",json!(2))]{
            let mut p=fixture();p[field]=val;let (b,k)=envelope(&p);assert!(parse_manifest(&b,"0.1.18",Target::AndroidArm64,&k).is_err())
        }
        for (field,val) in [("name",json!("../evil.apk")),("size",json!(128*MB+1)),("sha256",json!("bad"))]{
            let mut p=fixture();p["assets"]["androidArm64"][field]=val;let (b,k)=envelope(&p);assert!(parse_manifest(&b,"0.1.18",Target::AndroidArm64,&k).is_err())
        }
    }
}
