use reqwest::{Client, Method, Url, header};
use std::time::Duration;
use base64::{Engine as _, engine::general_purpose::STANDARD};
const MAX: usize = 128_000_000;
const MAX_BOOK: usize = 64_000_000;
const MAX_META: usize = 8_000_000;
const MAX_POSITION: usize = 512 * 1024;
const POSITION_TIMEOUT:Duration=Duration::from_secs(8);
const CONNECTION_IDLE:Duration=Duration::from_secs(120);
pub(crate) fn decode_segment(s:&str)->Option<String>{
    let bytes=s.as_bytes();let mut out=Vec::new();let mut i=0;
    while i<bytes.len(){
        if bytes[i]==b'%' {
            let hi=(*bytes.get(i+1)? as char).to_digit(16)?;
            let lo=(*bytes.get(i+2)? as char).to_digit(16)?;
            out.push((hi*16+lo) as u8);i+=3;
        }else{out.push(bytes[i]);i+=1;}
    }
    String::from_utf8(out).ok()
}
// WHATWG URL parsing silently removes dot segments, tabs/newlines and
// converts a backslash into a slash for HTTPS. Reject such ambiguous input
// before parsing, so an entered collection cannot resolve somewhere else.
pub(crate) fn validate_raw_endpoint(endpoint:&str)->Result<(),&'static str>{
    if endpoint.trim()!=endpoint||endpoint.chars().any(|c|c=='\\'||c.is_control()){
        return Err("Некорректный путь в адресе WebDAV")
    }
    let (scheme,rest)=endpoint.split_once("://").ok_or("Укажите HTTPS-адрес WebDAV")?;
    if !scheme.eq_ignore_ascii_case("https"){return Err("Укажите HTTPS-адрес WebDAV")}
    let authority_end=rest.find(['/', '?', '#']).unwrap_or(rest.len());
    if authority_end==0{return Err("Некорректный адрес WebDAV")}
    let suffix=&rest[authority_end..];
    if suffix.starts_with('/'){
        let path_end=suffix.find(['?', '#']).unwrap_or(suffix.len());
        let path=suffix[..path_end].trim_end_matches('/');
        if !path.is_empty(){
            for raw in path[1..].split('/'){
                let part=decode_segment(raw).ok_or("Некорректный путь в адресе WebDAV")?;
                if part.is_empty()||part=="."||part==".."||part.chars().any(|c|c=='/'||c=='\\'||c.is_control()){
                    return Err("Некорректный путь в адресе WebDAV")
                }
            }
        }
    }
    Ok(())
}
fn parse_dav_endpoint(endpoint:&str)->Result<Url,&'static str>{
    validate_raw_endpoint(endpoint)?;
    let mut url=Url::parse(endpoint).map_err(|_|"Некорректный адрес WebDAV")?;
    if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some(){
        return Err("WebDAV: требуется HTTPS без логина, пароля и параметров в адресе")
    }
    // The form's normalizeEndpoint removes trailing repeated slashes. Preserve
    // all actual non-empty encoded segments, and normalize only empty suffixes.
    while url.path().ends_with("//"){
        url.path_segments_mut().map_err(|_|"Некорректный адрес WebDAV")?.pop_if_empty();
    }
    Ok(url)
}
fn supported_source(name:&str)->bool{
    if name.is_empty() || name.len()>255 || name.starts_with('.') || name.chars().any(|c|c=='/'||c=='\\'||c.is_control()) {return false}
    let lower=name.to_ascii_lowercase();
    [".epub",".fb2",".fb2.zip",".pdf",".txt",".cbz",".html",".htm"].iter().any(|ext|lower.ends_with(ext))
}
// A DAV file/collection is only admitted through this logical route table.
// The URL is formed from the explicitly entered endpoint, not response hrefs.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Scope { Canonical, LegacyEntry, LegacySource, SourceUpload }
impl Scope {
    fn parse(value:Option<&str>)->Result<Self,&'static str>{
        match value.unwrap_or("canonical") {
            "canonical"=>Ok(Self::Canonical),
            "legacy-entry"=>Ok(Self::LegacyEntry),
            "legacy-source"=>Ok(Self::LegacySource),
            "source-upload"=>Ok(Self::SourceUpload),
            _=>Err("Недопустимая область синхронизации")
        }
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Route { Collection, ManagedBook, DeviceRecord, SourceList, SourceBook, PositionCollection, PositionRecord }
fn is_hash(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn is_uuid(s:&str)->bool{
    s.len()==36&&s.bytes().enumerate().all(|(i,b)|if [8,13,18,23].contains(&i){b==b'-'}else{b.is_ascii_digit()||(b'a'..=b'f').contains(&b)})
}
fn device_name(name:&str)->bool{
    let Some(stem)=name.strip_suffix(".json")else{return false};
    if is_uuid(stem){return true}
    let Some((id,suffix))=stem.split_once('.')else{return false};
    is_uuid(id)&&(suffix=="v2"||is_hash(suffix))
}
fn route(path:&str)->Result<(Route,Option<String>),&'static str>{
    if path=="source-list"{return Ok((Route::SourceList,None))}
    if let Some(encoded)=path.strip_prefix("source/"){
        if encoded.len()>765 || encoded.contains('/') {return Err("Недопустимый путь к книге")}
        let name=decode_segment(encoded).ok_or("Некорректное имя книги")?;
        if !supported_source(&name){return Err("Недопустимое имя или формат книги")}
        return Ok((Route::SourceBook,Some(name)))
    }
    if matches!(path,""|"books"|"devices"){return Ok((Route::Collection,None))}
    if path=="positions"{return Ok((Route::PositionCollection,None))}
    if let Some(name)=path.strip_prefix("positions/"){
        if name.strip_suffix(".json").is_some_and(is_hash){return Ok((Route::PositionRecord,None))}
    }
    if let Some(name)=path.strip_prefix("books/"){
        if name.strip_suffix(".bin").is_some_and(is_hash){return Ok((Route::ManagedBook,None))}
    }
    if let Some(name)=path.strip_prefix("devices/"){
        if device_name(name){return Ok((Route::DeviceRecord,None))}
    }
    Err("Путь за пределами синхронизации")
}
fn allowed_method(route:Route,scope:Scope,method:&str)->Result<(),&'static str>{
    if scope==Scope::SourceUpload {
        return if route==Route::SourceBook&&method=="PUT"{Ok(())}else{Err("Ручное добавление разрешает только создание выбранной книги")}
    }
    if matches!(route,Route::PositionCollection|Route::PositionRecord)&&scope!=Scope::Canonical{
        return Err("Позиции чтения доступны только в основной области синхронизации")
    }

    if scope!=Scope::Canonical && (!matches!(method,"GET"|"HEAD"|"PROPFIND")||matches!(route,Route::SourceList|Route::SourceBook)){
        return Err("Прежняя область синхронизации доступна только для чтения")
    }
    let allowed=match route{
        Route::Collection=>matches!(method,"PROPFIND"|"MKCOL"|"HEAD"),
        Route::PositionCollection=>matches!(method,"PROPFIND"|"MKCOL"),
        Route::PositionRecord=>matches!(method,"GET"|"PUT"),
        Route::ManagedBook=>matches!(method,"GET"|"HEAD"|"PUT"|"DELETE"),
        Route::DeviceRecord=>matches!(method,"GET"|"HEAD"|"PUT"),
        Route::SourceList=>method=="PROPFIND",
        Route::SourceBook=>matches!(method,"GET"|"HEAD"|"DELETE")
    };
    if allowed { Ok(()) } else if matches!(route,Route::SourceList|Route::SourceBook) { Err("Исходные книги доступны только для чтения") } else { Err("Недопустимый метод для объекта WebDAV") }
}
fn path_segments(url:&Url)->Result<Vec<String>,&'static str>{
    let mut parts:Vec<String>=url.path_segments().ok_or("Некорректный адрес WebDAV")?.map(|s|decode_segment(s).ok_or("Некорректный адрес WebDAV")).collect::<Result<_,_>>()?;
    if parts.last().is_some_and(String::is_empty){parts.pop();}
    if parts.iter().any(|s|s.is_empty()||s=="."||s==".."||s.chars().any(|c|c=='/'||c=='\\'||c.is_control())){
        return Err("Некорректный путь в адресе WebDAV")
    }
    Ok(parts)
}
// Identify the account prefix for validating exact source paths; it is not the metadata root.
// A legacy /remote.php/webdav endpoint identifies its account via authentication.
fn nextcloud_root(parts:&[String])->Result<Option<usize>,&'static str>{
    if let Some(i)=parts.iter().position(|s|s=="remote.php"){
        if parts.get(i+1).map(String::as_str)==Some("dav")&&parts.get(i+2).map(String::as_str)==Some("files"){
            if parts.len()<i+4{return Err("Укажите WebDAV-адрес аккаунта")}
            return Ok(Some(i+4))
        }
        if parts.get(i+1).map(String::as_str)==Some("webdav"){return Ok(Some(i+2))}
    }
    Ok(None)
}
fn explicit_subfolder(parts:&[String],root:Option<usize>)->bool{
    root.map_or(!parts.is_empty()&&!parts.iter().any(|p|p=="remote.php"),|n|parts.len()>n)
}
fn source_selected(url:&mut Url, parts:&[String], root:Option<usize>, folder:&str)->Result<(),&'static str>{
    let is_managed=parts.last().map(String::as_str)==Some("MangoReader")&&root.map_or(true,|n|parts.len()>n);
    let mut selected=Vec::new();
    if folder!="MangoReader"&&folder!="."{
        if folder.len()>512{return Err("Путь к папке книг слишком длинный")}
        for s in folder.split('/'){
            if s.is_empty()||s=="."||s==".."||s.len()>255||s.chars().any(|c|c=='\\'||c.is_control()||c==':'){return Err("Укажите относительный путь к папке книг")}
            selected.push(s);
        }
        if selected.len()>8{return Err("Путь к папке книг слишком глубокий")}
    }
    let mut out=url.path_segments_mut().map_err(|_|"Некорректный адрес WebDAV")?;
    out.pop_if_empty();
    if folder=="MangoReader"&&!is_managed{out.push("MangoReader");}
    else if folder!="MangoReader"&&folder!="."{for s in selected{out.push(s);}}
    Ok(())
}
fn target_scoped(endpoint:&str,path:&str,folder:Option<&str>,scope:Scope)->Result<Url,&'static str>{
    target_named(endpoint,path,folder,scope,"Mango Reader")
}
fn target_named(endpoint:&str,path:&str,folder:Option<&str>,scope:Scope,name:&str)->Result<Url,&'static str>{
    if !matches!(name,"Mango Reader"|"MangoReader"){return Err("Недопустимое имя каталога данных")}
    let mut url=parse_dav_endpoint(endpoint)?;
    let (kind,source)=route(path)?;
    if matches!(kind,Route::PositionCollection|Route::PositionRecord)&&scope!=Scope::Canonical{return Err("Позиции чтения доступны только в основной области синхронизации")}

    if scope==Scope::SourceUpload&&(kind!=Route::SourceBook||folder.is_none()){return Err("Укажите файл и выбранную папку для ручного добавления")};
    let source_route=matches!(kind,Route::SourceList|Route::SourceBook);
    let segments=path_segments(&url)?;
    let root=nextcloud_root(&segments)?;
    if source_route {
        if scope!=Scope::Canonical&&scope!=Scope::SourceUpload{return Err("Исходные книги запрашиваются относительно указанного адреса")}
        source_selected(&mut url,&segments,root,folder.unwrap_or("MangoReader"))?;
        let mut out=url.path_segments_mut().map_err(|_|"Некорректный адрес WebDAV")?;
        if let Some(name)=source{out.push(&name);}else{out.push("");}
        drop(out);
        return Ok(url)
    }
    // Canonical records always belong inside the exact selected book folder.
    // These are trusted, fixed names, never taken from an arbitrary DAV href.
    if scope==Scope::Canonical {
        source_selected(&mut url,&segments,root,folder.unwrap_or("."))?;
    } else if scope==Scope::LegacySource {
        let f=folder.ok_or("Укажите папку книг")?;
        if f=="."&&!explicit_subfolder(&segments,root){return Err("Не указана прежняя папка")}
        source_selected(&mut url,&segments,root,f)?;
    }
    let managed_parts=path_segments(&url)?;
    let skip=scope!=Scope::Canonical&&managed_parts.last().map(String::as_str)==Some("MangoReader")&&root.map_or(true,|n|managed_parts.len()>n);
    let mut out=url.path_segments_mut().map_err(|_|"Некорректный адрес WebDAV")?;
    out.pop_if_empty();
    if !skip{out.push(if scope==Scope::Canonical{name}else{"MangoReader"});}
    for s in path.split('/').filter(|s|!s.is_empty()){out.push(s);}
    if matches!(kind,Route::Collection|Route::PositionCollection){out.push("");}
    drop(out);
    Ok(url)
}
#[cfg(test)]
fn target(endpoint:&str,path:&str)->Result<Url,&'static str>{target_scoped(endpoint,path,None,Scope::Canonical)}
#[cfg(test)]
fn target_with_source(endpoint:&str,path:&str,folder:Option<&str>)->Result<Url,&'static str>{target_scoped(endpoint,path,folder,Scope::Canonical)}
// A write is always protected by a strong version precondition (overwrite) or
// If-None-Match: * (immutable creation). Weak etags cannot satisfy If-Match.
fn strong_etag(tag:&str)->bool{
    tag.len()>=2&&tag.len()<=512&&tag.starts_with('"')&&tag.ends_with('"')&&tag.as_bytes()[1..tag.len()-1].iter().all(|b|*b==0x21||(*b>=0x23&&*b<=0x7e)||*b>=0x80)
}
fn check_conditions(method:&str,etag:Option<&str>,immutable:bool)->Result<(),&'static str>{
    if let Some(tag)=etag{
        if !strong_etag(tag)||!matches!(method,"GET"|"HEAD"|"PUT"|"DELETE")||immutable{return Err("Некорректная версия")}
    }
    if immutable&&method!="PUT"{return Err("Недопустимое условие записи")}
    if matches!(method,"PUT"|"DELETE")&&etag.is_none()&&!immutable{return Err("Для безопасной записи требуется ETag")}
    Ok(())
}
const MAX_DELETE_PREFLIGHT:usize=131_072;
#[derive(Debug)]
struct DavNode {dav:bool,name:String,text:String,children:Vec<DavNode>}
impl DavNode {
    fn is(&self,name:&str)->bool { self.dav&&self.name==name }
    fn named<'a>(&'a self,name:&'a str)->impl Iterator<Item=&'a DavNode> {self.children.iter().filter(move|n|n.is(name))}
    fn one(&self,name:&str)->Option<&DavNode> {
        let mut found=self.children.iter().filter(|n|n.is(name));
        let first=found.next()?;
        if found.next().is_some(){None}else{Some(first)}
    }
    fn leaf(&self)->Option<&str>{if self.children.is_empty(){Some(&self.text)}else{None}}
}
fn xml_char(s:&str)->Option<char>{
    match s{
        "amp"=>Some('&'),"lt"=>Some('<'),"gt"=>Some('>'),"apos"=>Some('\''),"quot"=>Some('"'),
        _=>{
            let num=s.strip_prefix('#')?;
            let n=if let Some(hex)=num.strip_prefix('x'){u32::from_str_radix(hex,16).ok()?}else{num.parse::<u32>().ok()?};
            let c=char::from_u32(n)?;
            if c=='\u{9}'||c=='\u{a}'||c=='\u{d}'||c>='\u{20}'&&c!='\u{fffe}'&&c!='\u{ffff}'{Some(c)}else{None}
        }
    }
}
fn strict_dav_xml(bytes:&[u8])->Option<DavNode>{
    use quick_xml::{NsReader,events::Event,name::ResolveResult};
    if bytes.len()>MAX_DELETE_PREFLIGHT{return None}
    let input=std::str::from_utf8(bytes).ok()?;
    // Never allow DTD or external/custom entity references. Only the XML standard
    // five entities and numeric character references are interpreted as data.
    let mut r=NsReader::from_str(input);
    r.config_mut().check_comments=true;
    let mut declaration_seen=false;
    let mut stack:Vec<DavNode>=Vec::new();
    let mut root=None;
    let mut count=0usize;
    loop{
        let (resolved,event)=r.read_resolved_event().ok()?;
        let dav=match resolved{ResolveResult::Bound(ns)=>ns.as_ref()=="DAV:",ResolveResult::Unbound=>false,ResolveResult::Unknown(_)=>return None};
        match event{
            Event::Start(ref e)|Event::Empty(ref e)=>{
                count+=1;if count>256||stack.len()>=16{return None}
                let name=e.local_name().as_ref().to_owned();
                // Force strict attribute syntax/duplicates. Namespace declarations
                // have already been resolved by NsReader.
                for attr in e.attributes().with_checks(true){attr.ok()?;}
                let node=DavNode{dav,name,text:String::new(),children:Vec::new()};
                if matches!(event,Event::Start(_)){stack.push(node)}else if let Some(parent)=stack.last_mut(){parent.children.push(node)}else if root.replace(node).is_some(){return None}
            }
            Event::End(_)=>{
                let node=stack.pop()?;
                if let Some(parent)=stack.last_mut(){parent.children.push(node)}else if root.replace(node).is_some(){return None}
            }
            Event::Text(e)=>{
                let text=e.as_ref();
                if let Some(node)=stack.last_mut(){node.text.push_str(text)}else if !text.trim().is_empty(){return None}
            }
            Event::CData(e)=>{
                let text=e.as_ref();
                stack.last_mut()?.text.push_str(text)
            }
            Event::GeneralRef(e)=>{
                let value=xml_char(e.as_ref())?;
                stack.last_mut()?.text.push(value)
            }
            Event::Decl(_) if !declaration_seen&&root.is_none()&&stack.is_empty()=>{declaration_seen=true},
            Event::Comment(_)=>{},
            Event::Eof=>return if stack.is_empty(){root}else{None},
            _=>return None
        }
    }
}
fn dav_status(node:&DavNode)->Option<u16>{
    let mut parts=node.leaf()?.split_whitespace();
    let protocol=parts.next()?;
    if !matches!(protocol,"HTTP/1.0"|"HTTP/1.1"|"HTTP/2"|"HTTP/2.0"|"HTTP/3"){return None}
    let code=parts.next()?;
    if code.len()!=3||!code.bytes().all(|c|c.is_ascii_digit()){return None}
    let status=code.parse::<u16>().ok()?;
    (100..=599).contains(&status).then_some(status)
}
fn exact_dav_href(href:&str,target:&Url)->bool{
    if href.is_empty()||href.trim()!=href||href.starts_with("//")||href.contains('\\')||href.chars().any(|c|c.is_control())||href.split('/').any(|s|decode_segment(s).is_some_and(|s|s=="."||s=="..")){return false}
    let parsed=if href.starts_with('/'){target.join(href)}else{Url::parse(href)};
    let Ok(url)=parsed else{return false};
    if url.scheme()!="https"||url.origin()!=target.origin()||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some()||url.path().ends_with('/')||target.path().ends_with('/'){return false}
    match (path_segments(&url),path_segments(target)){(Ok(a),Ok(b))=>a==b,_=>false}
}
fn safe_preflight_status(status:u16)->u16{if matches!(status,401|403|404|412){status}else{412}}
// Exact depth-0 PROPFIND must certify a single file with exactly the expected
// strong validator. Ambiguous/malformed XML is a failed precondition, not permission.
fn verified_delete_target(bytes:&[u8],target:&Url,expected:&str)->Result<(),u16>{
    let fail=412u16;
    if !strong_etag(expected){return Err(fail)}
    let root=strict_dav_xml(bytes).ok_or(fail)?;
    if !root.is("multistatus")||!root.text.trim().is_empty(){return Err(fail)}
    let response=root.one("response").ok_or(fail)?;
    if root.children.iter().any(|n|!n.is("response")&&!(n.is("responsedescription")&&n.children.is_empty()))||!response.text.trim().is_empty(){return Err(fail)}
    if response.children.iter().any(|n|!n.is("href")&&!n.is("propstat")&&!n.is("status")&&!(n.is("responsedescription")&&n.children.is_empty())){return Err(fail)}
    if !exact_dav_href(response.one("href").and_then(DavNode::leaf).ok_or(fail)?,target){return Err(fail)}
    // A direct response-level error is only meaningful for that exact href.
    let direct_count=response.named("status").count();
    let propstats:Vec<_>=response.named("propstat").collect();
    if direct_count!=0{
        if direct_count!=1||!propstats.is_empty(){return Err(fail)}
        let status=dav_status(response.one("status").ok_or(fail)?).ok_or(fail)?;
        return Err(safe_preflight_status(status))
    }
    if propstats.is_empty()||response.children.iter().any(|n|n.is("error")){return Err(fail)}
    let mut seen_type=false;let mut seen_tag=false;
    for ps in propstats{
        if !ps.text.trim().is_empty()||ps.children.iter().any(|n|!n.is("status")&&!n.is("prop")&&!(n.is("responsedescription")&&n.children.is_empty())){return Err(fail)}
        let status=dav_status(ps.one("status").ok_or(fail)?).ok_or(fail)?;
        let prop=ps.one("prop").ok_or(fail)?;
        if !prop.text.trim().is_empty(){return Err(fail)}
        for node in &prop.children{
            if node.is("resourcetype"){
                if seen_type{return Err(fail)} seen_type=true;
                if status!=200{return Err(safe_preflight_status(status))}
                // DAV:collection, vendor collection/type extensions, and any
                // children at all make deletion unsafe. An ordinary file has
                // an empty DAV:resourcetype element.
                if !node.children.is_empty()||!node.text.trim().is_empty(){return Err(fail)}
            }else if node.is("getetag"){
                if seen_tag{return Err(fail)} seen_tag=true;
                if status!=200{return Err(safe_preflight_status(status))}
                let tag=node.leaf().ok_or(fail)?.trim();
                if !strong_etag(tag)||tag!=expected{return Err(fail)}
            }else{return Err(fail)}
        }
    }
    if seen_type&&seen_tag{Ok(())}else{Err(fail)}
}
async fn preflight_delete(cli:&Client,url:&Url,user:&str,password:&str,etag:&str)->Result<Option<serde_json::Value>,String>{
    let verb=Method::from_bytes(b"PROPFIND").map_err(|_|"Недопустимый метод")?;
    let mut res=cli.request(verb,url.clone()).basic_auth(user,Some(password))
        .header(header::CACHE_CONTROL,"no-cache").header("Depth","0").header(header::CONTENT_TYPE,"application/xml; charset=utf-8")
        .body("<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getetag/></d:prop></d:propfind>")
        .send().await.map_err(|e|transport_error(&e).1)?;
    let raw=res.status().as_u16();
    let status=if raw==207{
        if res.content_length().unwrap_or(0)>MAX_DELETE_PREFLIGHT as u64{412}
        else {
            let mut body=Vec::new();let mut overflow=false;
            while let Some(c)=res.chunk().await.map_err(|e|transport_error(&e).1)?{
                if body.len()+c.len()>MAX_DELETE_PREFLIGHT{overflow=true;break}
                body.extend_from_slice(&c)
            }
            if overflow{412}else{match verified_delete_target(&body,url,etag){Ok(())=>return Ok(None),Err(code)=>code}}
        }
    }else if (200..300).contains(&raw){412}else{raw};
    let text=|h:header::HeaderName,max:usize|res.headers().get(h).and_then(|v|v.to_str().ok()).filter(|s|s.len()<=max).map(str::to_owned);
    Ok(Some(serde_json::json!({"status":status,"etag":text(header::ETAG,512),"date":text(header::DATE,128),"retryAfter":text(header::RETRY_AFTER,128),"contentLength":null,"path":url.path(),"body":"","preflight":true})))
}
fn check_object_hash(path:&str,kind:Route,bytes:&[u8])->Result<(),&'static str>{
    let expected=match kind{
        Route::ManagedBook=>path.strip_prefix("books/").and_then(|v|v.strip_suffix(".bin")),
        Route::DeviceRecord=>path.strip_prefix("devices/").and_then(|v|v.strip_suffix(".json")).and_then(|v|v.split_once('.')).map(|(_,hash)|hash).filter(|v|is_hash(v)),
        _=>None
    };
    if let Some(expected)=expected{
        let hash=ring::digest::digest(&ring::digest::SHA256,bytes);
        let got:String=hash.as_ref().iter().map(|b|format!("{b:02x}")).collect();
        if got!=expected{return Err("Контрольная сумма объекта не совпадает с его именем WebDAV")}
    }
    Ok(())
}
fn route_cap(kind:Route,source:Option<&str>,max:Option<usize>)->usize{
    let hard=match kind{
        Route::Collection|Route::SourceList|Route::DeviceRecord=>MAX_META,
        Route::PositionCollection|Route::PositionRecord=>MAX_POSITION,
        Route::SourceBook=>if source.is_some_and(|s|s.to_ascii_lowercase().ends_with(".pdf")){MAX}else{MAX_BOOK},
        Route::ManagedBook=>MAX
    };
    max.map_or(hard,|n|n.min(hard))
}
// The fast lane sometimes creates its managed parent collection on an empty
// server. Its explicit 512 KiB cap distinguishes that root MKCOL from catalog
// creation; ordinary catalog requests keep the established 90-second limit.
fn position_fast_request(kind:Route,path:&str,method:&str,max_bytes:Option<usize>)->bool{
    matches!(kind,Route::PositionCollection|Route::PositionRecord)||
        kind==Route::Collection&&path.is_empty()&&method=="MKCOL"&&max_bytes==Some(MAX_POSITION)
}
fn client_builder() -> Result<reqwest::ClientBuilder, &'static str> {
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions().map_err(|_| "TLS недоступен")?
        .with_root_certificates(roots).with_no_client_auth();
    Ok(Client::builder()
        .tls_backend_preconfigured(config)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .pool_idle_timeout(CONNECTION_IDLE)
        .pool_max_idle_per_host(2)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(90)))
}
fn client()->Result<Client,&'static str>{
    static POOL:std::sync::OnceLock<Result<Client,&'static str>>=std::sync::OnceLock::new();
    POOL.get_or_init(||client_builder().and_then(|b|b.build().map_err(|_|"Не удалось создать защищённое соединение"))).clone()
}
// Never return reqwest's raw Debug/Display (which can include the full request URL).
fn transport_kind(detail:&str,timeout:bool,connect:bool)->(&'static str,&'static str){
    let d=detail.to_lowercase();
    let any=|xs:&[&str]|xs.iter().any(|x|d.contains(x));
    if any(&["certificate","unknownissuer","unknown issuer","invalid peer","webpki","certnotvalid","hostname mismatch"]){
        return ("tls","Сертификат HTTPS не прошёл строгую проверку. Проверьте дату устройства, имя сервера и цепочку сертификата.")
    }
    if any(&["tls handshake","handshake failure","tls alert"]){return ("tls-handshake","Не завершилось защищённое TLS-соединение. Проверьте сеть и HTTPS-адрес.")}
    if any(&["permission denied","operation not permitted","os error 13","eacces","eperm"]){
        return ("permission","ОС запретила сетевое соединение. На Android проверьте разрешение доступа к локальной сети для Mango Reader.")
    }
    if any(&["dns error","failed to lookup address","getaddrinfo","name resolution","no such host","name or service not known","nodename nor servname","unknown host"]){
        return ("dns","Не удалось разрешить адрес Nextcloud (DNS). Проверьте адрес, сеть и настройки DNS/VPN.")
    }
    if timeout||any(&["timed out","timeout"]){return ("timeout","Сервер не ответил вовремя. Проверьте открытие этого HTTPS-адреса в браузере телефона на той же сети.")}
    if connect||any(&["connection refused","no route","network is unreachable","host is unreachable","connection reset"]){
        return ("connect","Не удалось подключиться к Nextcloud по сети (TCP). Проверьте Wi-Fi, VPN и доступность HTTPS-адреса в браузере.")
    }
    ("network","Соединение с Nextcloud прервалось. Проверьте сеть и повторите синхронизацию.")
}
fn transport_error(e:&reqwest::Error)->(&'static str,&'static str){
    use std::error::Error;
    let mut details=e.to_string();let mut source=e.source();
    for _ in 0..12{if let Some(cause)=source{details.push(' ');details.push_str(&cause.to_string());source=cause.source()}else{break}}
    transport_kind(&details,e.is_timeout(),e.is_connect())
}
#[cfg(target_os="android")]
pub struct ReaderNetwork(pub tauri::plugin::PluginHandle<tauri::Wry>);
#[tauri::command]
pub async fn reader_dav_probe(app:tauri::AppHandle,endpoint:String,ask_local:Option<bool>)->Result<serde_json::Value,String>{
    use serde_json::json;
    let url=parse_dav_endpoint(&endpoint)?;
    #[allow(unused_mut)] let mut route=String::from("unknown");
    #[allow(unused_mut,unused_variables)] let mut permission_needed=false;
    #[cfg(target_os="android")]
    {
        use tauri::Manager;
        if let Some(plugin)=app.try_state::<ReaderNetwork>(){
            if let Ok(info)=plugin.0.run_mobile_plugin::<serde_json::Value>("inspect",json!({"host":url.host_str().unwrap()})){
                route=info.get("route").and_then(|v|v.as_str()).unwrap_or("unknown").to_string();
                permission_needed=info.get("permissionNeeded").and_then(|v|v.as_bool()).unwrap_or(false);
                // Only an explicit user attempt at a locally resolved server may request LAN access.
                if route=="local"&&permission_needed&&ask_local==Some(true){
                    let answer=plugin.0.run_mobile_plugin::<serde_json::Value>("requestLocal",()).ok();
                    permission_needed=!answer.and_then(|v|v.get("granted").and_then(|x|x.as_bool())).unwrap_or(false);
                }
            }
        }
        if route=="local"&&permission_needed{return Ok(json!({"ok":false,"kind":"permission","route":route,"message":"Для локальной папки Nextcloud разрешите Mango Reader доступ к локальной сети в Android и повторите подключение."}))}
    }
    #[cfg(not(target_os="android"))] {let _=(app,ask_local);}
    // No password or file contents are sent or read by the address check.
    let cli=client()?;
    #[allow(unused_mut)] let mut response=cli.head(url.clone()).send().await;
    #[cfg(target_os="android")]
    if permission_needed&&ask_local==Some(true)&&route!="local"&&response.as_ref().err().is_some_and(|e|transport_error(e).0=="permission"){
        use tauri::Manager;
        // A DNS answer may contain mixed public and private routes. Only an explicit OS
        // network denial triggers a prompt, never a generic DNS/TLS failure.
        if let Some(plugin)=app.try_state::<ReaderNetwork>(){
            let answer=plugin.0.run_mobile_plugin::<serde_json::Value>("requestLocal",()).ok();
            if answer.and_then(|v|v.get("granted").and_then(|x|x.as_bool())).unwrap_or(false){
                response=cli.head(url).send().await;
            }
        }
    }
    match response{
        Ok(res)=>{
            let status=res.status().as_u16();
            if (300..400).contains(&status){Ok(json!({"ok":false,"kind":"redirect","route":route,"status":status,"message":"Адрес перенаправляет запрос. Укажите конечный HTTPS-адрес WebDAV без перенаправления."}))}
            else if status>=500{Ok(json!({"ok":false,"kind":"server","route":route,"status":status,"message":format!("Сервер доступен, но ответил HTTP {status}. Повторите позже.")}))}
            else{Ok(json!({"ok":true,"route":route,"status":status,"message":"HTTPS-соединение установлено; сертификат проверен."}))}
        }
        Err(e)=>{let (kind,message)=transport_error(&e);Ok(json!({"ok":false,"kind":kind,"route":route,"message":message}))}
    }
}

#[tauri::command]
pub async fn reader_dav(endpoint:String,user:String,password:String,path:String,method:String,payload:Option<String>,etag:Option<String>,immutable:Option<bool>,source_folder:Option<String>,scope:Option<String>,max_bytes:Option<usize>,confirm_delete:Option<bool>)->Result<serde_json::Value,String>{
    let compat=scope.as_deref()==Some("selected-joined");
    let scope=if compat { Scope::Canonical } else { Scope::parse(scope.as_deref())? };
    // Check endpoint/path before method so insecure addresses always produce a clear diagnostic.
    let url=if compat{target_named(&endpoint,&path,source_folder.as_deref(),scope,"MangoReader")?}
        else{target_scoped(&endpoint,&path,source_folder.as_deref(),scope)?};
    let actual_path=url.path().to_owned();
    let (kind,source)=route(&path)?;
    allowed_method(kind,scope,&method)?;
    check_conditions(&method,etag.as_deref(),immutable.unwrap_or(false))?;
    if scope==Scope::SourceUpload&&(immutable!=Some(true)||etag.is_some()||confirm_delete==Some(true)){return Err("Ручное добавление должно создать новый файл без перезаписи".into())}
    if user.is_empty()||password.is_empty()||user.contains(':')||user.len()>512||password.len()>2048{return Err("Укажите пользователя и пароль приложения".into())}
    if payload.is_some()&&method!="PUT"{return Err("Данные допускаются только при загрузке файла".into())}
    if method=="DELETE"{
        if confirm_delete!=Some(true){return Err("Удаление файла требует явного подтверждения".into())}
        if kind==Route::SourceBook&&source_folder.is_none(){return Err("Укажите выбранную папку исходных книг".into())}
        if kind==Route::SourceBook&&source_folder.as_deref()==Some("."){
            let entered=parse_dav_endpoint(&endpoint)?;let parts=path_segments(&entered)?;
            if !explicit_subfolder(&parts,nextcloud_root(&parts)?){return Err("Для удаления выберите отдельную папку книг, а не корень аккаунта.".into())}
        }
        if etag.is_none(){return Err("Для безопасного удаления требуется ETag".into())}
    }
    let verb=Method::from_bytes(method.as_bytes()).map_err(|_|"Недопустимый метод")?;
    let cli=client()?;
    if method=="DELETE"{
        let tag=etag.as_deref().ok_or("Для безопасного удаления требуется ETag")?;
        if let Some(failure)=preflight_delete(&cli,&url,&user,&password,tag).await?{return Ok(failure)}
    }
    let mut req=cli.request(verb,url).basic_auth(user,Some(password)).header(header::CACHE_CONTROL,"no-cache");
    if position_fast_request(kind,&path,&method,max_bytes){req=req.timeout(POSITION_TIMEOUT);}
    if method=="PROPFIND"{
        req=req.header("Depth",if kind==Route::PositionCollection{"0"}else{"1"}).header(header::CONTENT_TYPE,"application/xml; charset=utf-8")
            .body("<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getetag/><d:getcontentlength/><d:getcontenttype/><d:getlastmodified/></d:prop></d:propfind>");
    }
    let cap=route_cap(kind,source.as_deref(),max_bytes);
    if method=="PUT"{
        let s=payload.ok_or("Отсутствуют данные загрузки")?;
        if s.len()>cap*4/3+8{return Err("Файл слишком большой".into())}
        let bytes=STANDARD.decode(s.as_bytes()).map_err(|_|"Некорректные данные загрузки")?;
        if bytes.len()>cap{return Err("Файл слишком большой".into())}
        if scope==Scope::SourceUpload&&bytes.is_empty(){return Err("Пустая книга".into())}
        check_object_hash(&path,kind,&bytes)?;
        req=req.header(header::CONTENT_TYPE,if matches!(kind,Route::DeviceRecord|Route::PositionRecord){"application/json"}else{"application/octet-stream"}).body(bytes);
        if immutable.unwrap_or(false){req=req.header(header::IF_NONE_MATCH,"*")}
    }
    if let Some(tag)=etag{req=req.header(header::IF_MATCH,tag)}
    let mut res=req.send().await.map_err(|e|transport_error(&e).1)?;
    let status=res.status().as_u16();
    let get_header=|name:header::HeaderName,max:usize|res.headers().get(name).and_then(|v|v.to_str().ok()).filter(|s|s.len()<=max).map(str::to_owned);
    let etag=get_header(header::ETAG,512);
    let date=get_header(header::DATE,128);
    let retry_after=get_header(header::RETRY_AFTER,128);
    let length=get_header(header::CONTENT_LENGTH,32).and_then(|v|v.parse::<u64>().ok()).or_else(||res.content_length());
    let mut bytes=vec![];
    if matches!(method.as_str(),"GET"|"PROPFIND")&&(200..300).contains(&status){
        if length.unwrap_or(0)>cap as u64{return Err("Ответ WebDAV слишком большой".into())}
        while let Some(c)=res.chunk().await.map_err(|e|transport_error(&e).1)?{
            if bytes.len()+c.len()>cap{return Err("Ответ WebDAV слишком большой".into())}
            bytes.extend_from_slice(&c)
        }
    }
    Ok(serde_json::json!({"status":status,"etag":etag,"date":date,"retryAfter":retry_after,"contentLength":length,"path":actual_path,"body":STANDARD.encode(&bytes)}))
}
#[cfg(test)]
mod tests {
    use super::*;
    // Explicitly opt-in, unauthenticated HEAD of a caller-selected DAV URL.
    #[test] #[ignore] fn strict_tls_probe(){
        let endpoint=std::env::var("MANGO_QA_TLS_ENDPOINT").expect("explicit test URL");
        let u=Url::parse(&endpoint).expect("URL");assert_eq!(u.scheme(),"https");assert!(u.username().is_empty()&&u.password().is_none()&&u.query().is_none()&&u.fragment().is_none());
        let mut builder=client_builder().expect("TLS builder");
        if let Ok(ip)=std::env::var("MANGO_QA_TLS_RESOLVE"){
            let addr:std::net::SocketAddr=format!("{}:{}",ip,u.port_or_known_default().unwrap_or(443)).parse().expect("test address");
            builder=builder.resolve(u.host_str().unwrap(),addr);
        }
        let cli=builder.build().expect("strict client");
        tauri::async_runtime::block_on(async{let r=cli.head(u).send().await.expect("strict Rust TLS HEAD");println!("Strict bundled WebPKI: HTTP {}",r.status().as_u16());assert!(matches!(r.status().as_u16(),401|403|200|405))});
    }
    // Explicit, anonymous HEAD only: compare fresh strict clients against
    // pooled requests without ever sending credentials or retrieving files.
    #[test] #[ignore] fn strict_head_latency(){
        let endpoint=std::env::var("MANGO_QA_TLS_ENDPOINT").expect("explicit test URL");
        let u=Url::parse(&endpoint).expect("URL");
        assert_eq!(u.scheme(),"https");
        assert!(u.username().is_empty()&&u.password().is_none()&&u.query().is_none()&&u.fragment().is_none());
        let build=||{
            let mut builder=client_builder().expect("TLS builder");
            if let Ok(ip)=std::env::var("MANGO_QA_TLS_RESOLVE"){
                let addr:std::net::SocketAddr=format!("{}:{}",ip,u.port_or_known_default().unwrap_or(443)).parse().expect("test address");
                builder=builder.resolve(u.host_str().unwrap(),addr);
            }
            builder.build().expect("strict client")
        };
        async fn head(cli:&Client,url:Url,label:&str,i:usize){
            let t=std::time::Instant::now();
            let response=cli.head(url).timeout(POSITION_TIMEOUT).send().await;
            let ms=t.elapsed().as_millis();
            match response {
                Ok(res)=>{let code=res.status().as_u16();println!("{label}[{i}] HTTP {code}, {ms}ms");assert!(matches!(code,401|403|200|405));},
                Err(e)=>println!("{label}[{i}] {}, {ms}ms",transport_error(&e).0)
            }
        }
        tauri::async_runtime::block_on(async {
            for i in 0..2 {let start=std::time::Instant::now();let c=build();println!("fresh client build {i}: {}ms",start.elapsed().as_millis());head(&c,u.clone(),"cold",i).await}
            let c=build();for i in 0..3{head(&c,u.clone(),"pool",i).await}
        });
    }
    #[test] fn network_error_labels(){
        assert_eq!(transport_kind("dns error: temporary failure in name resolution",false,true).0,"dns");
        assert_eq!(transport_kind("invalid peer certificate: UnknownIssuer",false,true).0,"tls");
        assert_eq!(transport_kind("Permission denied (os error 13)",false,true).0,"permission");
        assert_eq!(transport_kind("dns error: Permission denied (os error 13)",false,true).0,"permission");
        assert_eq!(transport_kind("connection timed out",true,true).0,"timeout");
        assert_eq!(transport_kind("connection refused",false,true).0,"connect");
    }
    #[test] fn secure_paths() {
        let u=target("https://example.test/remote.php/dav/files/tim/","books/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.bin").unwrap();
        assert_eq!(u.as_str(),"https://example.test/remote.php/dav/files/tim/Mango%20Reader/books/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.bin");
        assert_eq!(target("https://example.test/MangoReader/","devices").unwrap().as_str(),"https://example.test/MangoReader/Mango%20Reader/devices/");
        assert_eq!(target("https://example.test/a/MangoReader","").unwrap().as_str(),"https://example.test/a/MangoReader/Mango%20Reader/");
        assert_eq!(target("https://example.test/a/%4DangoReader/","source/A%20%23%25%20book.EPUB").unwrap().as_str(),"https://example.test/a/%4DangoReader/A%20%23%25%20book.EPUB");
        assert_eq!(target("https://example.test/remote.php/dav/files/tim/","source/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B0.pdf").unwrap().as_str(),"https://example.test/remote.php/dav/files/tim/MangoReader/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B0.pdf");

        assert_eq!(target_with_source("https://example.test/remote.php/dav/files/tim/","source-list",Some("Книги/Чтение")).unwrap().as_str(),"https://example.test/remote.php/dav/files/tim/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B8/%D0%A7%D1%82%D0%B5%D0%BD%D0%B8%D0%B5/");
        assert_eq!(target_with_source("https://example.test/remote.php/dav/files/tim/","source-list",Some(".")).unwrap().path(),"/remote.php/dav/files/tim/");
        assert_eq!(target_with_source("https://example.test/remote.php/dav/files/tim/Books/","source/A.pdf",Some(".")).unwrap().as_str(),"https://example.test/remote.php/dav/files/tim/Books/A.pdf");
        assert!(target_with_source("https://example.test/remote.php/dav/files/tim/","source-list",Some("../private")).is_err());
        for url in ["http://localhost","https://u:p@example.test/","https://example.test/?password=abc","file:///tmp"] {assert!(target(url,"").is_err())}
        for path in ["../secret","books/%2e%2e.bin","books/a.bin?x","books/sub/a.bin","foo","https://else.test/","source/%2e%2e.epub","source/%2e%2e%2Fsecret.epub","source/dir%5Csecret.pdf","source/file.exe","source/.secret.epub","source/file%00.epub"] {assert!(target("https://example.test/",path).is_err())}
    }
    #[test] fn explicit_source_upload_only_creates_in_selected_folder(){
        let root="https://fixture.invalid/remote.php/dav/files/demo/";
        let path="source/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B0%20A%23.txt";
        assert_eq!(target_scoped(root,path,Some("Books/Reading"),Scope::SourceUpload).unwrap().as_str(),"https://fixture.invalid/remote.php/dav/files/demo/Books/Reading/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B0%20A%23.txt");
        assert!(target_scoped(root,path,None,Scope::SourceUpload).is_err());
        assert!(target_scoped(root,"source/%2e%2e%2FSecret.txt",Some("Books"),Scope::SourceUpload).is_err());
        assert!(target_scoped(root,"source-list",Some("Books"),Scope::SourceUpload).is_err());
        assert!(target_scoped(root,"devices",Some("Books"),Scope::SourceUpload).is_err());
        assert!(allowed_method(Route::SourceBook,Scope::SourceUpload,"PUT").is_ok());
        assert!(allowed_method(Route::SourceBook,Scope::Canonical,"PUT").is_err());
        for method in ["GET","HEAD","DELETE","MOVE","COPY","PROPFIND"]{assert!(allowed_method(Route::SourceBook,Scope::SourceUpload,method).is_err());}
        assert!(allowed_method(Route::ManagedBook,Scope::SourceUpload,"PUT").is_err());
        assert!(allowed_method(Route::SourceList,Scope::SourceUpload,"PUT").is_err());
        tauri::async_runtime::block_on(async{
            for (tag,immutable) in [(Some(r#""old""#),Some(false)),(None,Some(false)),(None,None)]{
                let result=reader_dav(root.into(),"demo".into(),"synthetic".into(),path.into(),"PUT".into(),Some(STANDARD.encode(b"fixture")),tag.map(str::to_owned),immutable,Some("Books".into()),Some("source-upload".into()),None,None).await;
                assert!(result.is_err());
            }
            let empty=reader_dav(root.into(),"demo".into(),"synthetic".into(),path.into(),"PUT".into(),Some(String::new()),None,Some(true),Some("Books".into()),Some("source-upload".into()),None,None).await;
            assert!(empty.unwrap_err().contains("Пустая книга"));
        });
    }
    #[test] fn canonical_and_legacy_scopes(){
        let root="https://example.test/nc/remote.php/dav/files/tim/";
        let books="https://example.test/nc/remote.php/dav/files/tim/Books/";
        let canonical="https://example.test/nc/remote.php/dav/files/tim/Books/Mango%20Reader/devices/";
        assert_eq!(target_scoped(root,"devices",Some("Books"),Scope::Canonical).unwrap().as_str(),canonical);
        assert_eq!(target("https://example.test/remote.php/dav/files/MangoReader/","devices").unwrap().as_str(),"https://example.test/remote.php/dav/files/MangoReader/Mango%20Reader/devices/");
        assert_eq!(target_scoped(books,"devices",Some("."),Scope::Canonical).unwrap().as_str(),canonical);
        assert_eq!(target_scoped("https://example.test/nc/remote.php/dav/files/tim/Books/MangoReader/","devices",Some("."),Scope::Canonical).unwrap().as_str(),"https://example.test/nc/remote.php/dav/files/tim/Books/MangoReader/Mango%20Reader/devices/");
        let legacy="https://example.test/nc/remote.php/dav/files/tim/Books/MangoReader/devices/";
        assert_eq!(target_scoped(books,"devices",Some("."),Scope::LegacyEntry).unwrap().as_str(),legacy);
        assert_eq!(target_scoped(root,"devices",Some("Books"),Scope::LegacySource).unwrap().as_str(),legacy);
        assert_eq!(target_scoped(books,"devices",Some("."),Scope::LegacySource).unwrap().as_str(),legacy);
        assert_eq!(target_scoped(root,"devices",Some("Books"),Scope::LegacyEntry).unwrap().as_str(),"https://example.test/nc/remote.php/dav/files/tim/MangoReader/devices/");
        assert_eq!(target_scoped(books,"source-list",Some("."),Scope::Canonical).unwrap().as_str(),books);
        assert_eq!(target_scoped(books,"source/A.pdf",Some("."),Scope::Canonical).unwrap().as_str(),format!("{books}A.pdf"));
        assert!(target_scoped(root,"devices",Some("."),Scope::LegacySource).is_err());
        assert!(target_scoped(root,"devices",Some("../private"),Scope::LegacySource).is_err());
        assert!(target_scoped(root,"devices",None,Scope::LegacySource).is_err());
        assert!(target_scoped(root,"source/A.pdf",Some("Books"),Scope::LegacySource).is_err());
        assert!(target_scoped("https://example.test/remote.php/dav/files/","devices",None,Scope::Canonical).is_err());
        assert!(target_scoped("https://example.test/remote.php/dav/files/tim%2fother/","devices",None,Scope::Canonical).is_err());
        assert!(Scope::parse(Some("arbitrary")).is_err());
        assert_eq!(target_scoped("https://example.test/nc/remote.php/webdav/Books/","devices",Some("."),Scope::Canonical).unwrap().as_str(),"https://example.test/nc/remote.php/webdav/Books/Mango%20Reader/devices/");
        assert_eq!(target_scoped("https://example.test/storage/direct/Books/","devices",Some("."),Scope::Canonical).unwrap().as_str(),"https://example.test/storage/direct/Books/Mango%20Reader/devices/");
    }
    #[test] fn routes_methods_and_conditional_guards(){
        let uuid="0a123456-1111-2222-3333-0123456789ab";
        let hash="0".repeat(64);
        for name in [format!("{uuid}.json"),format!("{uuid}.v2.json"),format!("{uuid}.{hash}.json")]{
            let path=format!("devices/{name}");
            assert_eq!(route(&path).unwrap().0,Route::DeviceRecord);
            assert!(target("https://example.test/remote.php/dav/files/tim/",&path).is_ok());
        }
        for path in ["devices/notes.json","devices/../../notes.json","books/not-a-hash.bin","devices/0a123456-1111-2222-3333-0123456789ab.v99.json"]{assert!(route(path).is_err())}
        for scope in [Scope::LegacyEntry,Scope::LegacySource]{
            assert!(allowed_method(Route::Collection,scope,"PROPFIND").is_ok());
            assert!(allowed_method(Route::ManagedBook,scope,"GET").is_ok());
            assert!(allowed_method(Route::DeviceRecord,scope,"HEAD").is_ok());
            assert!(allowed_method(Route::Collection,scope,"MKCOL").is_err());
            assert!(allowed_method(Route::ManagedBook,scope,"PUT").is_err());
            assert!(allowed_method(Route::SourceBook,scope,"GET").is_err());
        }
        assert!(allowed_method(Route::Collection,Scope::Canonical,"PUT").is_err());
        assert!(allowed_method(Route::ManagedBook,Scope::Canonical,"MKCOL").is_err());
        assert!(allowed_method(Route::SourceList,Scope::Canonical,"GET").is_err());
        assert!(allowed_method(Route::SourceBook,Scope::Canonical,"PUT").is_err());
        assert!(allowed_method(Route::DeviceRecord,Scope::Canonical,"DELETE").is_err());
        assert!(check_conditions("PUT",None,true).is_ok());
        assert!(check_conditions("PUT",Some(r#""abc""#),false).is_ok());
        assert!(check_conditions("PUT",Some(r#"W/"abc""#),false).is_err());
        assert!(check_conditions("PUT",Some(r#""abc""#),true).is_err());
        assert!(check_conditions("PUT",None,false).is_err());
        assert!(check_conditions("GET",Some("*"),false).is_err());
        assert!(check_conditions("GET",Some(r#""abc""#),false).is_ok());
    }

    #[test] fn bounded_transfer_and_native_commands(){
        assert_eq!(route_cap(Route::SourceBook,Some("Книга.PDF"),None),128_000_000);
        assert_eq!(route_cap(Route::SourceBook,Some("Книга.epub"),Some(usize::MAX)),64_000_000);
        assert_eq!(route_cap(Route::ManagedBook,None,Some(12_345)),12_345);
        assert_eq!(route_cap(Route::ManagedBook,None,Some(0)),0);
        assert_eq!(route_cap(Route::DeviceRecord,None,Some(usize::MAX)),8_000_000);
        assert_eq!(route_cap(Route::Collection,None,None),8_000_000);
        let known="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(check_object_hash(&format!("books/{known}.bin"),Route::ManagedBook,b"abc").is_ok());
        assert!(check_object_hash(&format!("books/{known}.bin"),Route::ManagedBook,b"wrong").is_err());
        let who="0a123456-1111-2222-3333-0123456789ab";
        assert!(check_object_hash(&format!("devices/{who}.{known}.json"),Route::DeviceRecord,b"abc").is_ok());
        assert!(check_object_hash(&format!("devices/{who}.{known}.json"),Route::DeviceRecord,b"wrong").is_err());
        assert!(check_object_hash(&format!("devices/{who}.v2.json"),Route::DeviceRecord,b"abc").is_ok());

        tauri::async_runtime::block_on(async {
            let hash="0".repeat(64);
            let path=format!("books/{hash}.bin");
            for (p,method,scope,expected) in [
                (path.as_str(),"PUT",Some("legacy-entry"),"только для чтения"),
                ("source-list","PUT",None,"только для чтения"),
                ("source/A.pdf","PUT",None,"только для чтения"),
                (path.as_str(),"PUT",None,"ETag"),
                ("devices/not-a-uuid.json","GET",None,"Путь за пределами"),
                ("devices","GET",None,"Недопустимый метод"),
            ] {
                // All cases reject before a client/network request is created.
                let e=reader_dav("https://fixture.invalid/remote.php/dav/files/fixture/".into(),"fixture".into(),"synthetic".into(),p.into(),method.into(),None,None,None,Some("Books".into()),scope.map(str::to_owned),None,None).await.unwrap_err();
                assert!(e.contains(expected),"{e:?}");
            }
            for object in [path,format!("devices/0a123456-1111-2222-3333-0123456789ab.{hash}.json")]{
                let e=reader_dav("https://fixture.invalid/remote.php/dav/files/fixture/".into(),"fixture".into(),"synthetic".into(),object,"PUT".into(),Some(STANDARD.encode(b"wrong")),None,Some(true),None,None,None,None).await.unwrap_err();
                assert!(e.contains("Контрольная сумма"),"{e:?}");
            }
        });
    }

    #[test] fn exact_delete_xml_and_guarded_methods(){
        let url=target_with_source("https://fixture.invalid/remote.php/dav/files/tim/","source/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B0%20A%26B.pdf",Some("Books")).unwrap();
        let href=url.path();
        let xml_escape=|value:&str|value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let escaped=xml_escape(href);
        let props="<d:resourcetype/><d:getetag>&quot;v1&quot;</d:getetag>";
        let fixture=|href:&str,props:&str,status:&str|{let href=xml_escape(href);format!("<d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{href}</d:href><d:propstat><d:prop>{props}</d:prop><d:status>HTTP/1.1 {status}</d:status></d:propstat></d:response></d:multistatus>")};
        let valid=fixture(href,props,"200 OK");
        assert_eq!(verified_delete_target(valid.as_bytes(),&url,r#""v1""#),Ok(()));
        assert_eq!(verified_delete_target(fixture(url.as_str(),props,"200 OK").as_bytes(),&url,r#""v1""#),Ok(()));
        assert_eq!(verified_delete_target(fixture(&href.replace("%26","&"),props,"200 OK").as_bytes(),&url,r#""v1""#),Ok(()));
        let split=format!("<multistatus xmlns=\"DAV:\"><response><href>{escaped}</href><propstat><prop><getetag>\"v1\"</getetag></prop><status>HTTP/1.1 200 OK</status></propstat><propstat><prop><resourcetype/></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>");
        assert_eq!(verified_delete_target(split.as_bytes(),&url,r#""v1""#),Ok(()));
        for (body,label) in [
            (fixture(href,"<d:resourcetype><d:collection/></d:resourcetype><d:getetag>\"v1\"</d:getetag>","200 OK"),"collection"),
            (fixture(href,"<d:getetag>\"v1\"</d:getetag>","200 OK"),"missing type"),
            (fixture(href,"<d:resourcetype/><d:getetag>W/\"v1\"</d:getetag>","200 OK"),"weak validator"),
            (fixture(href,"<d:resourcetype/><d:getetag>\"v2\"</d:getetag>","200 OK"),"changed validator"),
            (fixture(href,"<d:resourcetype/><d:getetag>\"v1\"</d:getetag><d:getetag>\"v1\"</d:getetag>","200 OK"),"duplicate validator"),
            (fixture(href,"<d:resourcetype/><d:getetag xmlns:d=\"wrong\">\"v1\"</d:getetag>","200 OK"),"namespace spoof"),
            (fixture(&format!("https://other.invalid{href}"),props,"200 OK"),"foreign host"),
            (fixture(&format!("{href}/"),props,"200 OK"),"collection href slash"),
            (fixture(&format!("{href}?other"),props,"200 OK"),"query injection"),
            (fixture(&href.replace("/Books/","/Books/../Books/"),props,"200 OK"),"normalized traversal"),
            (fixture("/remote.php/dav/files/tim/other.pdf",props,"200 OK"),"different path"),
            (valid.replace("</d:href>","</d:href><d:href>/other</d:href>"),"duplicate href"),
            (valid.replace("</d:response>","</d:response><d:response><d:href>/other</d:href></d:response>"),"multiple response"),
            (valid.replace("</d:multistatus>","<d:foo><d:response><d:href>/other</d:href></d:response></d:foo></d:multistatus>"),"hidden extra response"),
            (valid.replace("200 OK","202 Accepted"),"non-200 property status"),
            (valid.replace("HTTP/1.1 200 OK","200 OK"),"malformed status"),
            (format!("<!DOCTYPE a [<!ENTITY x SYSTEM \"file:///invalid\">]>{valid}"),"DTD/entity"),
            (valid.replace("&quot;v1&quot;","&unsafe;"),"custom entity"),
            (format!("{valid}{valid}"),"two roots"),
            (valid[..valid.len()-11].to_owned(),"truncated XML"),
        ]{assert_eq!(verified_delete_target(body.as_bytes(),&url,r#""v1""#),Err(412),"{label}")}
        for status in [403u16,404,412]{
            let direct=format!("<d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{escaped}</d:href><d:status>HTTP/1.1 {status} Error</d:status></d:response></d:multistatus>");
            assert_eq!(verified_delete_target(direct.as_bytes(),&url,r#""v1""#),Err(status));
            assert_eq!(verified_delete_target(fixture(href,props,&format!("{status} Error")).as_bytes(),&url,r#""v1""#),Err(status));
        }
        assert!(allowed_method(Route::ManagedBook,Scope::Canonical,"DELETE").is_ok());
        assert!(allowed_method(Route::SourceBook,Scope::Canonical,"DELETE").is_ok());
        for kind in [Route::Collection,Route::SourceList,Route::DeviceRecord]{assert!(allowed_method(kind,Scope::Canonical,"DELETE").is_err())}
        assert!(allowed_method(Route::ManagedBook,Scope::LegacyEntry,"DELETE").is_err());
        assert!(allowed_method(Route::ManagedBook,Scope::LegacySource,"DELETE").is_err());
        assert!(check_conditions("DELETE",Some(r#""v1""#),false).is_ok());
        assert!(check_conditions("DELETE",Some(r#"W/"v1""#),false).is_err());
        assert!(check_conditions("DELETE",None,false).is_err());
        assert!(check_conditions("DELETE",None,true).is_err());
        tauri::async_runtime::block_on(async {
            let hash="0".repeat(64);let book=format!("books/{hash}.bin");
            for (p,tag,confirm,folder,scope,expected) in [
                (book.as_str(),Some(r#""v1""#),None,None,None,"подтверждения"),
                ("source/A.pdf",Some(r#""v1""#),Some(false),Some("Books"),None,"подтверждения"),
                ("source/A.pdf",Some(r#""v1""#),Some(true),None,None,"папку"),
                (book.as_str(),None,Some(true),None,None,"ETag"),
                (book.as_str(),Some(r#"W/"v1""#),Some(true),None,None,"версия"),
                (book.as_str(),Some(r#""v1""#),Some(true),None,Some("legacy-entry"),"только для чтения"),
                ("books",Some(r#""v1""#),Some(true),None,None,"метод"),
                ("source-list",Some(r#""v1""#),Some(true),Some("Books"),None,"только для чтения"),
                ("source/%2e%2e%2Fsecret.pdf",Some(r#""v1""#),Some(true),Some("Books"),None,"формат"),
                ("source/A.pdf",Some(r#""v1""#),Some(true),Some("."),None,"корень аккаунта"),
            ] {
                // Invalid requests must return from Rust guards, never reach HTTPS.
                let e=reader_dav("https://fixture.invalid/remote.php/dav/files/fixture/".into(),"fixture".into(),"synthetic".into(),p.into(),"DELETE".into(),None,tag.map(str::to_owned),None,folder.map(str::to_owned),scope.map(str::to_owned),None,confirm).await.unwrap_err();
                assert!(e.contains(expected),"{e:?}");
            }
        });
    }

    #[test] fn bounded_canonical_position_channel(){
        let id="ab".repeat(32);
        let path=format!("positions/{id}.json");
        let entry="https://fixture.invalid/nc/remote.php/dav/files/tim/Books/";
        assert_eq!(target_scoped(entry,"positions",Some("."),Scope::Canonical).unwrap().as_str(),"https://fixture.invalid/nc/remote.php/dav/files/tim/Books/Mango%20Reader/positions/");
        assert_eq!(target_scoped(entry,&path,Some("."),Scope::Canonical).unwrap().as_str(),format!("https://fixture.invalid/nc/remote.php/dav/files/tim/Books/Mango%20Reader/{path}"));
        assert_eq!(route(&path).unwrap().0,Route::PositionRecord);
        assert!(target_scoped(entry,"positions",Some("."),Scope::LegacyEntry).is_err());
        assert!(target_scoped(entry,&path,Some("."),Scope::LegacySource).is_err());
        for path in ["positions/../secret.json","positions/%2e%2e.json","positions/short.json","positions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bin","positions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json/","positions/sub/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json","positions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json?x","positions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json#x"]{
            assert!(route(path).is_err(),"{path}");
        }
        for method in ["PROPFIND","MKCOL"]{assert!(allowed_method(Route::PositionCollection,Scope::Canonical,method).is_ok())}
        for method in ["GET","PUT"]{assert!(allowed_method(Route::PositionRecord,Scope::Canonical,method).is_ok())}
        for method in ["HEAD","DELETE","MKCOL","PROPFIND","POST","MOVE","COPY"]{assert!(allowed_method(Route::PositionRecord,Scope::Canonical,method).is_err())}
        for method in ["HEAD","DELETE","GET","PUT","MOVE"]{assert!(allowed_method(Route::PositionCollection,Scope::Canonical,method).is_err())}
        assert!(allowed_method(Route::PositionRecord,Scope::LegacyEntry,"GET").is_err());
        assert!(allowed_method(Route::PositionCollection,Scope::LegacySource,"PROPFIND").is_err());
        assert!(check_conditions("PUT",None,false).is_err());
        assert!(check_conditions("PUT",Some(r#""v1""#),false).is_ok());
        assert!(check_conditions("PUT",None,true).is_ok());
        assert!(check_conditions("PUT",Some(r#"W/"v1""#),false).is_err());
        assert_eq!(route_cap(Route::PositionRecord,None,Some(usize::MAX)),512*1024);
        assert_eq!(route_cap(Route::PositionCollection,None,None),512*1024);
        assert_eq!(route_cap(Route::PositionRecord,None,Some(100)),100);
        assert_eq!(POSITION_TIMEOUT,Duration::from_secs(8));
        assert_eq!(CONNECTION_IDLE,Duration::from_secs(120));
        assert!(position_fast_request(Route::PositionRecord,&path,"GET",None));
        assert!(position_fast_request(Route::PositionCollection,"positions","MKCOL",None));
        assert!(position_fast_request(Route::Collection,"","MKCOL",Some(MAX_POSITION)));
        assert!(!position_fast_request(Route::Collection,"","MKCOL",None));
        assert!(!position_fast_request(Route::Collection,"books","MKCOL",Some(MAX_POSITION)));
        assert!(!position_fast_request(Route::Collection,"","PROPFIND",Some(MAX_POSITION)));
        assert!(!position_fast_request(Route::ManagedBook,"books/synthetic.bin","GET",Some(MAX_POSITION)));

        assert!(check_object_hash(&path,Route::PositionRecord,br#"{"version":1}"#).is_ok());
        tauri::async_runtime::block_on(async {
            let hash="0".repeat(64);let position=format!("positions/{hash}.json");
            for (method,scope,tag,immutable,confirmation,expected) in [
                ("PUT",None,None,None,None,"ETag"),
                ("PUT",None,Some(r#"W/"v1""#),None,None,"версия"),
                ("GET",Some("legacy-entry"),None,None,None,"основной области"),
                ("DELETE",None,Some(r#""v1""#),None,Some(true),"метод"),
            ]{
                let e=reader_dav(entry.into(),"fixture".into(),"synthetic".into(),position.clone(),method.into(),None,tag.map(str::to_owned),immutable,Some(".".into()),scope.map(str::to_owned),None,confirmation).await.unwrap_err();
                assert!(e.contains(expected),"{e:?}");
            }
            // Oversized body is rejected before sending a request even with a
            // valid creation precondition. The synthetic host is never contacted.
            let payload=STANDARD.encode(vec![b'x';MAX_POSITION+1]);
            let e=reader_dav(entry.into(),"fixture".into(),"synthetic".into(),position,"PUT".into(),Some(payload),None,Some(true),Some(".".into()),None,None,None).await.unwrap_err();
            assert!(e.contains("слишком большой"),"{e:?}");
        });
    }

    #[test] fn moved_v18_folder_aliases_and_nested_scope(){
        let root="https://example.test/remote.php/dav/files/alice/";
        let f=Some("Книги 2027/Личное");let base=target_with_source(root,"source-list",f).unwrap();
        for (alias,encoded) in [("MangoReader","MangoReader"),("Mango Reader","Mango%20Reader")] {
            let from_root=target_named(root,"devices",f,Scope::Canonical,alias).unwrap();
            let from_direct=target_named(base.as_str(),"devices",Some("."),Scope::Canonical,alias).unwrap();
            assert_eq!(from_root,from_direct);
            assert_eq!(from_root.as_str(),format!("{}{encoded}/devices/",base));
        }
        assert!(target_named(root,"devices",f,Scope::Canonical,"..").is_err());
    }
    #[test] fn exact_source_folder_identity_and_no_cross_path(){
        let root="https://fixture.invalid/nc/remote.php/dav/files/tim/";
        let direct="https://fixture.invalid/nc/remote.php/dav/files/tim/Books/";
        let no_slash="https://fixture.invalid/nc/remote.php/dav/files/tim/Books";
        let a=target_with_source(root,"source-list",Some("Books")).unwrap();
        let b=target_with_source(direct,"source-list",Some(".")).unwrap();
        let c=target_with_source(no_slash,"source-list",Some(".")).unwrap();
        assert_eq!(a.as_str(),b.as_str());
        assert_eq!(a.as_str(),c.as_str());
        assert_eq!(a.as_str(),direct);
        assert_eq!(a,target_with_source("https://fixture.invalid/nc/remote.php/dav/files/tim/Books///","source-list",Some(".")).unwrap());
        for endpoint in [
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books/../Other/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books/%2e%2e/Other/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books/.%2E/Other/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books/./",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books//Nested/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books%2fOther/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books%5cOther/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books%00Other/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books%ZZ/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books\\Other/",
            "https://fixture.invalid/nc/remote.php/dav/files/tim/Books\tOther/",
        ] {
            assert!(validate_raw_endpoint(endpoint).is_err(),"{endpoint:?}");
            assert!(target_with_source(endpoint,"source-list",Some(".")).is_err(),"{endpoint:?}");
        }

        let nested="https://fixture.invalid/nc/remote.php/dav/files/tim/Books/%D0%9A%D0%BD%D0%B8%D0%B3%D0%B8%202027/%D0%A4%D0%B0%D0%BD%D1%82%D0%B0%D1%81%D1%82%D0%B8%D0%BA%D0%B0/";
        let folder="Books/Книги 2027/Фантастика";
        let n1=target_with_source(root,"source-list",Some(folder)).unwrap();
        let n2=target_with_source(nested,"source-list",Some(".")).unwrap();
        assert_eq!(n1.as_str(),n2.as_str());
        let file_path="source/%D0%90%20%26%20%D0%91%20%23100%25.epub";
        let f1=target_with_source(root,file_path,Some(folder)).unwrap();
        let f2=target_with_source(nested,file_path,Some(".")).unwrap();
        assert_eq!(f1.as_str(),f2.as_str());
        assert_eq!(path_segments(&f1).unwrap().last().unwrap(),"А & Б #100%.epub");
        assert_eq!(path_segments(&f1).unwrap()[..path_segments(&f1).unwrap().len()-1],path_segments(&n1).unwrap());
        // URL percent escapes are decoded once. In contrast, folder text is
        // a literal relative filesystem path; percent characters in names must
        // survive rather than be silently interpreted as URL escape sequences.
        let literal=target_with_source(root,"source-list",Some("Books%20Name")).unwrap();
        let encoded=target_with_source("https://fixture.invalid/nc/remote.php/dav/files/tim/Books%2520Name/","source-list",Some(".")).unwrap();
        let space=target_with_source(root,"source-list",Some("Books Name")).unwrap();
        assert_eq!(path_segments(&literal).unwrap(),path_segments(&encoded).unwrap());
        assert_ne!(path_segments(&literal).unwrap(),path_segments(&space).unwrap());
        let escaped=target_with_source("https://fixture.invalid/nc/remote.php/dav/files/tim/%42ooks/","source-list",Some(".")).unwrap();
        assert_eq!(path_segments(&escaped).unwrap(),path_segments(&a).unwrap());
        for folder in ["Books/","Books//Nested","Books/..","Books/./Nested","../Other","/Books","Books\\Other","Books:Other"]{
            assert!(target_with_source(root,"source-list",Some(folder)).is_err(),"{folder:?}");
        }
        // Same location via direct/relative URLs; unlike .18 A and B have independent progress.
        let id="ab".repeat(32);let position=format!("positions/{id}.json");
        assert_eq!(target_with_source(root,&position,Some("Books")).unwrap(),target_with_source(direct,&position,Some(".")).unwrap());
        assert_ne!(target_with_source(root,&position,Some("Other")).unwrap(),target_with_source(root,&position,Some("Books")).unwrap());
        assert!(target_scoped(root,file_path,Some(folder),Scope::LegacySource).is_err());
        assert!(target_scoped(root,file_path,Some(folder),Scope::LegacyEntry).is_err());
        assert!(target_with_source(root,"source/%2e%2e%2Fsecret.epub",Some(folder)).is_err());
        assert!(target_with_source(root,"source/file%5Csecret.epub",Some(folder)).is_err());
        assert_eq!(target_with_source(root,"source-list",Some(".")).unwrap().as_str(),root);
        // A DELETE preflight must not accept another folder even when name
        // and validator match; percent escape aliases of this exact path work.
        let escaped_href=f1.path().replace('&',"&amp;");
        let xml=format!("<d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{escaped_href}</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>&quot;v1&quot;</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>");
        assert_eq!(verified_delete_target(xml.as_bytes(),&f1,r#""v1""#),Ok(()));
        assert_eq!(verified_delete_target(xml.replace("/Books/","/Other/").as_bytes(),&f1,r#""v1""#),Err(412));
    }

}
