//! Single-account verification and OS-protected WebDAV credentials. Never return the password to WebView.
use serde_json::{Value,json};
#[cfg(target_os="android")]
use tauri::Manager;
const BAD: &str = "Защищённое хранилище недоступно";
#[cfg(target_os="android")]
pub struct ReaderVault(pub tauri::plugin::PluginHandle<tauri::Wry>);
fn validate(endpoint:&str,user:&str,password:&str)->Result<(),String>{
    crate::dav::validate_raw_endpoint(endpoint)?;
    let u=reqwest::Url::parse(endpoint).map_err(|_|"Некорректный адрес WebDAV")?;
    if u.scheme()!="https" || u.host_str().is_none() || !u.username().is_empty() || u.password().is_some() || u.query().is_some() || u.fragment().is_some() || user.is_empty() || user.contains(':') || password.is_empty() || user.len()>512 || password.len()>2048 || endpoint.len()>2048 { return Err("Некорректные данные WebDAV".into()) }
    Ok(())
}
#[cfg(target_os="windows")]
mod win {
    use std::{ffi::c_void,ptr,slice};
    const TYPE_GENERIC:u32=1;
    const PERSIST_LOCAL_MACHINE:u32=2;
    const ERROR_NOT_FOUND:u32=1168;
    #[repr(C)] struct CREDENTIALW{
        flags:u32,kind:u32,target:*mut u16,comment:*mut u16,last_written:[u32;2],blob_size:u32,blob:*mut u8,persist:u32,attribute_count:u32,attributes:*mut c_void,target_alias:*mut u16,user_name:*mut u16,
    }
    #[link(name="advapi32")] extern "system"{
        fn CredWriteW(cred:*const CREDENTIALW,flags:u32)->i32;
        fn CredReadW(target:*const u16,kind:u32,flags:u32,cred:*mut *mut CREDENTIALW)->i32;
        fn CredDeleteW(target:*const u16,kind:u32,flags:u32)->i32;
        fn CredFree(p:*mut c_void);
    }
    fn target(name:&str)->Vec<u16>{ name.encode_utf16().chain(Some(0)).collect() }
    const PRODUCTION_TARGET:&str="MangoReader/WebDAV/v1";
    fn err()->u32{std::io::Error::last_os_error().raw_os_error().unwrap_or(0) as u32}
    pub fn write(payload:&str)->Result<(),String>{write_at(PRODUCTION_TARGET,payload)}
    fn write_at(key:&str,payload:&str)->Result<(),String>{
        if payload.len()>2560 {return Err("Размер данных превышает предел защищённого хранилища".into())}
        let mut data=payload.as_bytes().to_vec();
        let mut path=target(key);let mut name:Vec<u16>="MangoReader".encode_utf16().chain(Some(0)).collect();
        let c=CREDENTIALW{flags:0,kind:TYPE_GENERIC,target:path.as_mut_ptr(),comment:ptr::null_mut(),last_written:[0;2],blob_size:data.len() as u32,blob:data.as_mut_ptr(),persist:PERSIST_LOCAL_MACHINE,attribute_count:0,attributes:ptr::null_mut(),target_alias:ptr::null_mut(),user_name:name.as_mut_ptr()};
        let result=unsafe{CredWriteW(&c,0)};
        data.fill(0);
        if result==0 {return Err(super::BAD.into())}
        Ok(())
    }
    pub fn read()->Result<Option<String>,String>{read_at(PRODUCTION_TARGET)}
    fn read_at(key:&str)->Result<Option<String>,String>{
        let path=target(key);let mut c: *mut CREDENTIALW=ptr::null_mut();
        if unsafe{CredReadW(path.as_ptr(),TYPE_GENERIC,0,&mut c)}==0 {
            return if err()==ERROR_NOT_FOUND {Ok(None)} else {Err(super::BAD.into())}
        }
        let result=unsafe{
            if c.is_null(){return Err(super::BAD.into())}
            let ans=if (*c).blob_size>2560||(*c).blob.is_null(){Err(super::BAD.into())}else{
                let data=slice::from_raw_parts_mut((*c).blob,(*c).blob_size as usize);
                let ans=std::str::from_utf8(data).map(|s|Some(s.to_owned())).map_err(|_|super::BAD.into());
                data.fill(0);ans
            };
            CredFree(c.cast());ans
        };
        result
    }
    pub fn clear()->Result<(),String>{clear_at(PRODUCTION_TARGET)}
    fn clear_at(key:&str)->Result<(),String>{
        let path=target(key);if unsafe{CredDeleteW(path.as_ptr(),TYPE_GENERIC,0)}==0&&err()!=ERROR_NOT_FOUND{Err(super::BAD.into())}else{Ok(())}
    }
    #[cfg(test)] mod tests {
      use super::*;
      #[test] fn qa_credential_roundtrip(){
        let nonce=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let key=format!("MangoReader/QA-credential-roundtrip/{}-{}",std::process::id(),nonce);
        assert_ne!(key,PRODUCTION_TARGET);
        struct Cleanup(String);impl Drop for Cleanup {fn drop(&mut self){let _=clear_at(&self.0);}}
        let _cleanup=Cleanup(key.clone());
        let payload=r#"{"endpoint":"https://qa.example.invalid","user":"fixture","password":"synthetic-password-only"}"#;
        assert_eq!(read_at(&key).unwrap(),None);
        write_at(&key,payload).unwrap();assert_eq!(read_at(&key).unwrap().as_deref(),Some(payload));
        clear_at(&key).unwrap();assert_eq!(read_at(&key).unwrap(),None);
      }
    }
}
async fn read_raw(app:&tauri::AppHandle)->Result<Option<String>,String>{
    #[cfg(target_os="windows")] {let _=app;win::read()}
    #[cfg(target_os="android")] {
        let plugin=app.try_state::<ReaderVault>().ok_or(BAD)?;
        // Read-only lookup may be delayed when Android pauses the Activity or
        // Keystore binder. Don't block a Rust worker or wait indefinitely, and
        // never retain a credential cache merely to hide that delay.
        let v=tokio::time::timeout(std::time::Duration::from_secs(4),plugin.0.run_mobile_plugin_async::<Value>("read",()))
            .await.map_err(|_|"Защищённое хранилище не ответило вовремя")?.map_err(|_|BAD)?;
        Ok(v.get("payload").and_then(Value::as_str).map(str::to_owned))
    }
    #[cfg(not(any(target_os="windows",target_os="android")))] {let _=app;Err(BAD.into())}
}
async fn write_raw(app:&tauri::AppHandle,payload:&str)->Result<(),String>{
    #[cfg(target_os="windows")] {let _=app;win::write(payload)}
    #[cfg(target_os="android")] {
        app.try_state::<ReaderVault>().ok_or(BAD)?.0.run_mobile_plugin_async::<Value>("save",json!({"payload":payload})).await.map_err(|_|BAD)?;
        Ok(())
    }
    #[cfg(not(any(target_os="windows",target_os="android")))] {let _=(app,payload);Err(BAD.into())}
}
async fn clear_raw(app:&tauri::AppHandle)->Result<(),String>{
    #[cfg(target_os="windows")] {let _=app;win::clear()}
    #[cfg(target_os="android")] {
        app.try_state::<ReaderVault>().ok_or(BAD)?.0.run_mobile_plugin_async::<Value>("clear",()).await.map_err(|_|BAD)?;
        Ok(())
    }
    #[cfg(not(any(target_os="windows",target_os="android")))] {let _=app;Err(BAD.into())}
}
async fn credentials(app:&tauri::AppHandle)->Result<Option<(String,String,String)>,String>{
    let Some(s)=read_raw(app).await? else{return Ok(None)};
    let v:Value=serde_json::from_str(&s).map_err(|_|BAD)?;
    let value=|k:&str|v.get(k).and_then(Value::as_str).ok_or(BAD);
    let (endpoint,user,password)=(value("endpoint")?,value("user")?,value("password")?);
    validate(endpoint,user,password)?;
    Ok(Some((endpoint.to_owned(),user.to_owned(),password.to_owned())))
}
#[tauri::command]
pub async fn reader_vault_status(app:tauri::AppHandle)->Value{
    match credentials(&app).await{
      Ok(Some((endpoint,user,_)))=>json!({"available":true,"configured":true,"endpoint":endpoint,"user":user}),
      Ok(None)=>json!({"available":true,"configured":false}),
      Err(_)=>json!({"available":false,"configured":false}),
    }
}
#[tauri::command]
pub async fn reader_vault_save(app:tauri::AppHandle,endpoint:String,user:String,password:String)->Result<(),String>{
    validate(&endpoint,&user,&password)?;
    write_raw(&app,&json!({"endpoint":endpoint,"user":user,"password":password}).to_string()).await
}
#[tauri::command]
pub async fn reader_vault_clear(app:tauri::AppHandle)->Result<(),String>{clear_raw(&app).await}
#[tauri::command]
pub async fn reader_dav_stored(app:tauri::AppHandle,expected_endpoint:String,expected_user:String,path:String,method:String,payload:Option<String>,etag:Option<String>,immutable:Option<bool>,source_folder:Option<String>,scope:Option<String>,max_bytes:Option<usize>,confirm_delete:Option<bool>)->Result<Value,String>{
    let (endpoint,user,password)=credentials(&app).await?.ok_or("Синхронизация не настроена")?;
    // Pin session to expected account, so queued requests cannot accidentally use a newly connected account.
    if endpoint!=expected_endpoint||user!=expected_user{return Err("Аккаунт синхронизации изменён".into())}
    crate::dav::reader_dav(endpoint,user,password,path,method,payload,etag,immutable,source_folder,scope,max_bytes,confirm_delete).await
}
