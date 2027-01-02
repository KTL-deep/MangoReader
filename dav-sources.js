// Read-only ingestion directly inside the managed or explicitly selected books folder.
// Never follow DAV hrefs as network destinations or traverse subfolders.
const DAV='DAV:',MAX_FILE=64_000_000,MAX_PDF=128_000_000,MAX_PER_RUN=16,MAX_BYTES_RUN=128_000_000,MAX_FILES=2500;
// Bump on material reader/parser changes. Temporary parse failures also retry with backoff.
const PARSER_VERSION='reader-0.1.14-1',CACHE_VERSION=3,MAX_RETRY=30*60_000,MAX_HISTORY=5000,MAX_HEADS=16;
const maxFor=name=>/\.pdf$/i.test(name)?MAX_PDF:MAX_FILE;
const EXT=/\.(epub|fb2|fb2\.zip|pdf|txt|cbz|html|htm)$/i;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
const children=(e,n)=>[...e.getElementsByTagNameNS(DAV,n)];
const first=(e,n)=>children(e,n)[0];
const nameOK=n=>typeof n==='string'&&n&&!n.startsWith('.')&&!/[\\/\x00-\x1f\x7f]/.test(n)&&enc.encode(n).length<=255&&EXT.test(n);
function partsOf(href){
 try{
  if(!href||href.startsWith('//')||(!href.startsWith('/')&&!/^https?:\/\//i.test(href)))return null;
  // URL itself normalizes dot segments; reject them in the wire path first.
  const wire=href.replace(/^https?:\/\/[^/?#]+/i,''),raw=wire.split('/');
  if(raw.slice(1,-1).some(p=>!p))return null;
  const decoded=raw.filter(Boolean).map(p=>decodeURIComponent(p));
  if(decoded.some(p=>p==='.'||p==='..'||/[\\/\x00-\x1f\x7f]/.test(p)))return null;
  let u=new URL(href,'https://reader.invalid/');if(u.search||u.hash||u.username||u.password)return null;
  let parts=u.pathname.split('/').filter(Boolean).map(p=>decodeURIComponent(p));
  if(parts.some(p=>!p||p==='.'||p==='..'||/[\\/\x00-\x1f\x7f]/.test(p)))return null;
  return parts
 }catch{return null}
}
function samePrefix(path,base){return path.length===base.length+1&&base.every((part,i)=>path[i]===part)}
const equalParts=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const statusOK=s=>/^HTTP\/\S+\s+2\d\d(?:\s|$)/i.test(s||'');
const direct=(node,name)=>Array.from(node?.children||[]).find(e=>e.namespaceURI===DAV&&e.localName===name);
function inspectListing(response,sourceScope){
 const xml=dec.decode(response.body);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Недопустимый XML WebDAV');
 const d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))throw Error('Повреждён XML WebDAV');
 const rows=children(d,'response').map(r=>{
  const href=direct(r,'href')?.textContent.trim(),parts=partsOf(href);
  const props=Array.from(r.children).filter(x=>x.namespaceURI===DAV&&x.localName==='propstat');
  const ok=props.filter(p=>statusOK(direct(p,'status')?.textContent)).map(p=>direct(p,'prop')).filter(Boolean);
  const get=tag=>ok.map(p=>direct(p,tag)).find(Boolean);
  const kind=get('resourcetype'),sizeText=get('getcontentlength')?.textContent.trim(),rawSize=sizeText&&/^\d+$/.test(sizeText)?Number(sizeText):undefined;
  const rawTag=get('getetag')?.textContent.trim(),etag=rawTag&&rawTag.length<=512&&!/[\r\n]/.test(rawTag)?rawTag:'';
  const rowStatus=direct(r,'status')?.textContent;
  let sameOrigin=true;
  if(/^https?:\/\//i.test(href||'')&&/^https?:\/\//i.test(sourceScope||'')){
   try{sameOrigin=new URL(href).origin===new URL(sourceScope).origin}catch{sameOrigin=false}
  }
  return {parts,collection:!!kind&&children(kind,'collection').length>0,hasType:!!kind,size:Number.isSafeInteger(rawSize)?rawSize:undefined,etag,valid:!!parts&&sameOrigin&&(!rowStatus||statusOK(rowStatus))&&!!kind}
 });
 // Old transports without response.path may import but cannot assert absence.
 const requested=partsOf(response.path||'');
 if(/^https?:\/\//i.test(sourceScope||'')&&requested&&!equalParts(requested,partsOf(sourceScope)))throw Error('Путь ответа WebDAV не совпадает с выбранной папкой книг');
 const base=requested?requested:rows.find(r=>r.collection&&r.parts?.at(-1)==='MangoReader')?.parts;
 if(!base)return {books:[],complete:false,scopeVerified:false,base:null,unsupported:[],directNames:new Set()};
 let complete=response.status===207&&!!requested&&d.documentElement?.localName==='multistatus'&&d.documentElement?.namespaceURI===DAV,own=0;
 const byName=new Map(),directNames=new Set(),unsupported=[];
 for(const r of rows){
  if(equalParts(r.parts,base)){own++;if(!r.valid||!r.collection)complete=false;continue}
  if(!r.parts||!samePrefix(r.parts,base)){complete=false;continue}
  const name=r.parts.at(-1);
  if(directNames.has(name))complete=false;
  directNames.add(name);
  if(!r.valid){complete=false;continue}
  if(r.collection)continue;
  if(!nameOK(name)){unsupported.push({name,etag:r.etag,size:r.size});continue}
  if(!strong(r.etag)||r.size===undefined)complete=false;
  byName.set(name,{name,size:r.size,etag:r.etag})
 }
 if(own!==1)complete=false;
 return {books:[...byName.values()].sort((a,b)=>a.name.localeCompare(b.name)),complete,scopeVerified:response.status===207&&!!requested&&requested.length>0,base,unsupported,directNames}
}
export function directBooks(response){return inspectListing(response).books}
export function inspectUploadListing(response,sourceScope){
 if(response.status!==207)throw Error(response.status===503||response.status===502||response.status===504?'Сервер временно недоступен.':response.status===401?'Требуется подключение к Nextcloud.':'WebDAV HTTP '+response.status+'.');
 if(/^https?:\/\//i.test(response.path||'')&&new URL(response.path).origin!==new URL(sourceScope).origin)throw Error('Путь ответа не совпадает с выбранной папкой.');
 const x=inspectListing(response,sourceScope);if(!x.scopeVerified||!x.complete||x.books.length>MAX_FILES)throw Error('Не удалось подтвердить содержимое выбранной папки. Повторите добавление.');return x
}
export function exactUploadPath(response,sourceScope,name){const base=partsOf(sourceScope);if(!response.path||!base)return false;try{if(/^https?:\/\//i.test(response.path)&&new URL(response.path).origin!==new URL(sourceScope).origin)return false}catch{return false}return equalParts(partsOf(response.path),[...base,name])}
export const sourceUploadLimit=maxFor;
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validSize=s=>Number.isSafeInteger(s)&&s>=0;
function normalizeSourceScope(value){
 const s=String(value||'');
 if(!/^https?:\/\//i.test(s))return s;
 const u=new URL(s),parts=partsOf(s);
 if(!parts||u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Некорректная папка книг WebDAV');
 return u.origin+'/'+parts.map(encodeURIComponent).join('/')+'/'
}
const scopeHash=async s=>validHash(s)?s:sha(enc.encode(normalizeSourceScope(s)));
function sourceCache(device,scopeKey){
 const key='readerDavInventory:'+device+':'+scopeKey;
 let map=new Map(),history=new Map(),state={cursor:'',headCursor:'',historyTruncated:false,token:'',complete:false,resolved:false,scanAt:0,unresolved:0,ambiguous:0};
 try{
  const saved=JSON.parse(localStorage.getItem(key)||'null');
  if(saved?.version===CACHE_VERSION&&Array.isArray(saved.entries)&&Array.isArray(saved.history)){
   map=new Map(saved.entries.slice(-MAX_FILES).filter(x=>Array.isArray(x)&&validHash(x[0])&&x[1]&&typeof x[1].etag==='string'&&x[1].etag.length<=512&&(['fetch','parse'].includes(x[1].failure)||validHash(x[1].id))));
   history=new Map(saved.history.slice(-MAX_HISTORY).filter(x=>Array.isArray(x)&&typeof x[0]==='string'&&x[1]&&validHash(x[1].id)&&nameOK(x[1].name)&&typeof x[1].etag==='string'&&x[1].etag.length<=512));
   if(saved.state&&typeof saved.state==='object')state={...state,...saved.state};
   if(!validHash(state.cursor))state.cursor=''
  }
 }catch{}
 return {map,history,state,save(){
  // Retain prior verified exact names. Prefer dropping already-confirmed
  // absences if a very large history must be capped; dropped history never
  // becomes new evidence for a deletion.
  if(history.size>MAX_HISTORY){
   const ordered=[...history].sort((a,b)=>(Number(!!b[1].absentConfirmed)-Number(!!a[1].absentConfirmed))||((a[1].lastPresentAt||0)-(b[1].lastPresentAt||0)));
   for(const [k,link] of ordered.slice(0,history.size-MAX_HISTORY)){
    if(!link.absentConfirmed)state.historyTruncated=true;
    history.delete(k)
   }
  }
  try{localStorage.setItem(key,JSON.stringify({version:CACHE_VERSION,state,entries:[...map].slice(-MAX_FILES),history:[...history]}));return true}
  catch{
   // Don't leave a previous 'complete' snapshot usable for deletion if the
   // latest scan could not be persisted.
   try{localStorage.removeItem(key)}catch{}return false
  }
 }}
}
export async function sourceInventory({device,sourceScope,id}){
 if(!sourceScope||!validHash(id))return {links:[],complete:false,resolved:false,scanAt:0};
 const scopeKey=await scopeHash(sourceScope),{history,state}=sourceCache(device,scopeKey);
 const proof=state.manualVerified?.[id];if(!(state.complete===true&&state.resolved===true)&&proof&&Array.isArray(proof.links)&&proof.links.length&&proof.links.every(x=>nameOK(x.name)&&strong(x.etag)&&validSize(x.size)&&x.size===proof.size))return {scopeKey,links:proof.links,complete:true,resolved:true,scanAt:proof.at||0,unresolved:0,ambiguous:0};
 const links=[...history.values()].filter(x=>x.id===id&&x.token===state.token&&strong(x.etag)&&validSize(x.size)).map(({name,etag,size})=>({name,etag,size}));
 links.sort((a,b)=>a.name.localeCompare(b.name));
 return {scopeKey,links,complete:state.complete===true,resolved:state.resolved===true,scanAt:state.scanAt||0,unresolved:state.unresolved||0,ambiguous:state.ambiguous||0}
}
const uploadGroupSignature=(listing,size)=>sha(enc.encode(JSON.stringify(listing.books.filter(f=>f.size===size).map(f=>[f.name,f.etag,f.size]).sort((a,b)=>a[0].localeCompare(b[0])))));
export async function invalidateUploadProofs({device,sourceScope,listing,guard=()=>true}){
 const scope=await scopeHash(sourceScope),cache=sourceCache(device,scope),proofs=cache.state.manualVerified;if(!proofs||!guard())return;
 let changed=false;const signatures=new Map();for(const [id,p] of Object.entries(proofs)){if(!guard())return;if(!p||!validSize(p.size)){delete proofs[id];changed=true;continue}if(!signatures.has(p.size))signatures.set(p.size,await uploadGroupSignature(listing,p.size));if(p.signature!==signatures.get(p.size)){delete proofs[id];changed=true}}if(changed&&guard())cache.save()
}
export async function rememberUploadProof({device,sourceScope,id,size,listing,links,guard=()=>true}){
 if(!validHash(id)||!validSize(size)||!listing?.complete||!Array.isArray(links)||!links.length||!links.every(f=>nameOK(f.name)&&strong(f.etag)&&f.size===size&&listing.books.some(x=>x.name===f.name&&x.etag===f.etag&&x.size===size)))return;
 const scope=await scopeHash(sourceScope),signature=await uploadGroupSignature(listing,size),cache=sourceCache(device,scope);if(!guard())return;
 const list=cache.state.manualVerified&&typeof cache.state.manualVerified==='object'?cache.state.manualVerified:{};
 list[id]={size,signature,links:links.map(({name,etag,size})=>({name,etag,size})),at:Date.now()};
 let total=0;cache.state.manualVerified=Object.fromEntries(Object.entries(list).sort((a,b)=>b[1].at-a[1].at).slice(0,64).filter(([,p])=>{if(!Array.isArray(p?.links)||total+p.links.length>2500)return false;total+=p.links.length;return true}));cache.save()
}
export async function uploadKnownHash({device,sourceScope,file}){
 const key=await sha(enc.encode(file.name)),cache=sourceCache(device,await scopeHash(sourceScope)),prior=cache.map.get(key);
 if(!prior?.id||!sameVersion(file,prior)||!strong(file.etag)||!validSize(file.size))return null;
 const link=cache.history.get(prior.id+':'+key);return link?.name===file.name&&link.etag===file.etag&&link.size===file.size?prior.id:null
}
export async function rememberUploadHash({device,sourceScope,file,id,confirmed=false,listing=null,guard=()=>true}){
 if(!validHash(id)||!nameOK(file.name)||!strong(file.etag)||!validSize(file.size)||!guard())return false;
 const key=await sha(enc.encode(file.name)),scope=await scopeHash(sourceScope),cache=sourceCache(device,scope),{map,history,state}=cache;
 if(!guard())return false;
 const same=history.get(id+':'+key);if(same?.name===file.name&&same.etag===file.etag&&same.size===file.size&&map.get(key)?.id===id&&!confirmed)return true;
 if(!confirmed){state.complete=false;state.resolved=false}
 // A targeted read-back is positive evidence only. Keep an existing deletion
 // inventory valid solely when every other listing version is still known.
 if(confirmed){
  const old=map.get(key),prior=new Map([...history.values()].filter(h=>h.token===state.token&&!h.absentConfirmed).map(h=>[h.name,h])),current=new Map((listing?.books||[]).map(x=>[x.name,x])),same=(x,y)=>x&&y&&x.etag===y.etag&&x.size===y.size,canKeep=!!listing&&state.complete===true&&state.resolved===true&&listing.complete&&listing.books.every(x=>x.name===file.name||same(x,prior.get(x.name)))&&[...prior.values()].every(h=>h.name===file.name||same(h,current.get(h.name)));
  if(!canKeep){state.complete=false;state.resolved=false}
  if(old?.id&&old.id!==id){state.complete=false;state.resolved=false}
 }
 map.set(key,{etag:file.etag,size:file.size,id});history.set(id+':'+key,{id,name:file.name,etag:file.etag,size:file.size,lastPresentAt:Date.now(),token:confirmed?state.token:'manual-verify',foreign:'',foreignCertain:false,absentConfirmed:false});
 return cache.save()
}
const freshSummary=()=>({found:0,imported:0,existing:0,deleted:0,repaired:0,restored:0,hidden:0,reconciled:0,absencePending:0,absenceDeferred:0,absenceChecked:0,complete:false,resolved:false,scopeKey:'',oversized:0,invalid:0,pending:0,readyPending:0,failed:0,deferred:0,retryAt:0,attempted:0,bytesTransferred:0,errors:[],warnings:[]});
const shortName=s=>s.replace(/[\x00-\x1f\x7f]/g,'').slice(0,100);
const strong=tag=>/^"[^"\r\n]*"$/.test(tag);
function safeName(name){const extension=name.match(EXT)?.[0]||'',value=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_');return value.length>240?value.slice(0,240-extension.length)+extension:value}
const describe=e=>(e?.message||String(e)).slice(0,160);
function sameVersion(file,previous){
 return !!previous&&previous.etag===file.etag&&(previous.size===undefined||file.size===undefined||previous.size===file.size)
}
function retryDelay(kind,status,attempt){
 const base=kind==='parse'?60_000:(status===401||status===403)?300_000:status===412?2_000:10_000;
 return Math.min(MAX_RETRY,base*2**Math.min(Math.max(0,attempt-1),10))
}
function backoffActive(previous,now){
 return Number.isFinite(previous?.retryAt)&&previous.retryAt>now&&previous.retryAt-now<=MAX_RETRY
}
export async function scanDirectBooks({listing,request,store,device,sourceFolder='MangoReader',sourceScope,importSource,guard=()=>true,canMerge=()=>true,onStatus=()=>{},force=false,now=()=>Date.now(),parserVersion=PARSER_VERSION}){
 const result=freshSummary();if(!importSource||!listing)return result;
 const scopeKey=await scopeHash(sourceScope||listing.path||sourceFolder),cache=sourceCache(device,scopeKey),{map,history,state}=cache;
 result.scopeKey=scopeKey;
 // Invalidate any previous inventory before parsing or touching entries;
 // an incomplete/cancelled scan cannot authorize an explicit deletion.
 const token=crypto.randomUUID();Object.assign(state,{token,complete:false,resolved:false,scanAt:now(),unresolved:0,ambiguous:0,manualVerified:{}});cache.save();
 const parsed=inspectListing(listing,sourceScope),listed=parsed.books;result.found=listed.length;
 // An explicit selected source requires the native exact response path,
 // even for adding positive membership. Older directBooks callers without
 // sourceScope can still ingest fixtures but cannot assert any scoped link.
 if(sourceScope&&!parsed.scopeVerified){result.warnings.push('Не подтверждён точный путь источника. Повторите синхронизацию папки книг.');return result}
 const verifiedScope=sourceScope&&parsed.scopeVerified?scopeKey:undefined;
 const exactFilePath=(response,name)=>!response.path||equalParts(partsOf(response.path),[...(parsed.base||[]),name]);
 if(listed.length>MAX_FILES){result.warnings.push('В папке более '+MAX_FILES+' книг. Разделите библиотеку.');return result}
 let remaining=MAX_BYTES_RUN,attempted=0,unresolved=0;
 const records=new Map((await store.all()).map(m=>[m.id,m]));
 const find=typeof store.get==='function'?id=>store.get(id):async id=>records.get(id);
 const queue=await Promise.all(listed.map(async file=>({file,key:await sha(enc.encode(file.name))})));
 const present=new Set(queue.map(x=>x.key));for(const key of map.keys())if(!present.has(key))map.delete(key);
 // Unsupported filenames might be a book renamed to an unrecognized suffix.
 // Compare their exact identity at the last known presence; unchanged unrelated
 // files don't prevent a confirmed absence, newly ambiguous ones do.
 const foreign=await sha(enc.encode(JSON.stringify(parsed.unsupported.map(({name,etag,size})=>[name,etag,size??null]).sort((a,b)=>a[0].localeCompare(b[0])))));
 const uncertainForeign=parsed.unsupported.some(x=>!strong(x.etag)||!validSize(x.size));
 const presentIds=new Set(),linkKey=(id,key)=>id+':'+key;
 function markIdentity(id,key,file,size){
  presentIds.add(id);
  history.set(linkKey(id,key),{id,name:file.name,etag:file.etag,size,lastPresentAt:now(),token,foreign,foreignCertain:!uncertainForeign,absentConfirmed:false})
 }
 async function markPresent(id,key,file,size){
  markIdentity(id,key,file,size);
  if(!guard())throw Error('Синхронизация отменена');
  if(verifiedScope&&store.setSourcePresence)await store.setSourcePresence(id,true,verifiedScope)
 }
 const last=queue.findIndex(x=>x.key===state.cursor),start=(last+1)%Math.max(1,queue.length);
 const pending=(ready,retryAt=0)=>{
  result.pending++;
  if(ready)result.readyPending++;
  else{
   result.deferred++;
   if(retryAt>0&&(!result.retryAt||retryAt<result.retryAt))result.retryAt=retryAt
  }
 };
 function failed(key,file,previous,kind,status,error,identity=null){
  const time=now(),attempt=sameVersion(file,previous)&&previous.failure===kind&&
   (kind!=='parse'||previous.parserVersion===parserVersion)&&Number.isSafeInteger(previous.attempt)?
   Math.min(20,Math.max(0,previous.attempt)+1):1;
  const retryAt=time+retryDelay(kind,status,attempt);
  const knownIdentity=identity&&validHash(identity.id)&&strong(file.etag)&&validSize(file.size)&&file.size===identity.size;
  if(knownIdentity)markIdentity(identity.id,key,file,identity.size);
  map.set(key,{etag:file.etag,size:file.size,failure:kind,attempt,retryAt,parserVersion,status,...(knownIdentity?{id:identity.id,verifiedSize:identity.size}:{})});
  pending(false,retryAt);if(!knownIdentity)unresolved++;
  if(kind==='parse'){
   result.invalid++;result.warnings.push('Не удалось прочитать «'+shortName(file.name)+'». Повторим позже.')
  }else{
   result.failed++;result.errors.push('«'+shortName(file.name)+'»: '+describe(error))
  }
 }
 for(let i=0;i<queue.length;i++){
  if(!guard())throw Error('Синхронизация отменена');
  const {file,key}=queue[(start+i)%queue.length],previous=map.get(key),same=sameVersion(file,previous),limit=maxFor(file.name);
  const priorLink=previous?.id?history.get(linkKey(previous.id,key)):null;
  const priorVerified=priorLink?.id===previous?.id&&priorLink?.name===file.name&&strong(file.etag)&&priorLink?.etag===file.etag&&validSize(priorLink?.size)&&(file.size===undefined||file.size===priorLink.size);
  if(file.size===0){result.invalid++;unresolved++;continue}
  if(file.size!==undefined&&file.size>limit){result.oversized++;unresolved++;continue}
  let fetched=false,fetchStatus=0;
  try{
   if(!force&&same&&previous.failure&&
    (previous.failure!=='parse'||previous.parserVersion===parserVersion)&&backoffActive(previous,now())&&
    !(previous.failure==='parse'&&previous.id&&!priorVerified)){
    if(previous.failure==='parse')result.invalid++;else result.failed++;
    pending(false,previous.retryAt);
    // A parser failure after authenticated exact byte/size/hash verification
    // does not make the file's identity unknown. It remains source-present
    // but no local metadata or restore is fabricated.
    if(previous.failure==='parse'&&priorVerified&&validHash(previous.id)&&validSize(file.size)&&previous.verifiedSize===file.size)markIdentity(previous.id,key,file,file.size);
    else unresolved++;
    continue
   }
   if(same&&priorVerified&&previous.id){
    const verifiedSize=file.size??priorLink.size;
    let known=await find(previous.id);
    // Historical tombstones must be rehydrated from the actual source, not
    // silently skipped even when their ETag hasn't changed.
    if(known&&!known.deletedAt&&validSize(verifiedSize)&&await store.file(known.id)){
     await markPresent(known.id,key,file,verifiedSize);result.existing++;continue
    }
   }
   const estimate=file.size??limit;
   if(attempted>=MAX_PER_RUN||estimate>remaining){pending(true);unresolved++;continue}
   state.cursor=key;cache.save();
   attempted++;result.attempted=attempted;fetched=true;
   onStatus('Получение файлов из папки книг: '+attempted+' из '+listed.length+'…');
   const path='source/'+encodeURIComponent(file.name);
   const maxBytes=Math.min(limit,remaining,file.size??limit);
   const r=await request('GET',path,undefined,{...(strong(file.etag)?{etag:file.etag}:{}),maxBytes});
   fetchStatus=r.status;
   const actual=r.body?.length??0;
   if(Number.isSafeInteger(actual)&&actual>=0){result.bytesTransferred+=actual;remaining=Math.max(0,remaining-actual)}
   if(r.status===412)throw Error('файл изменён, повторим загрузку');
   if(r.status!==200)throw Error('WebDAV HTTP '+r.status);
   if(!exactFilePath(r,file.name))throw Error('Путь файла не совпадает с выбранной папкой книг');
   if(!r.body||actual>maxBytes)throw Error('файл слишком большой или изменён во время загрузки');
   if((file.size!==undefined&&actual!==file.size)||(file.etag&&r.etag&&file.etag!==r.etag))throw Error('файл изменён во время загрузки');
   if(actual===0)throw Error('получен пустой файл');
   const id=await sha(r.body);if(!guard())throw Error('Синхронизация отменена');
   const known=await find(id);
   if(known&&!known.deletedAt&&await store.file(id)){
    await markPresent(id,key,file,actual);result.existing++;records.set(id,known);map.set(key,{etag:file.etag,size:file.size,id});continue
   }
   if(!canMerge(id)){pending(true);unresolved++;continue}
   const bookFile=new File([r.body],safeName(file.name),{type:'application/octet-stream'});let metadata=known;
   if(!metadata||metadata.deletedAt){
    try{metadata=await importSource(bookFile,id)}
    catch(e){if(!guard())throw Error('Синхронизация отменена');failed(key,file,previous,'parse',0,e,{id,size:actual});continue}
   }
   if(!guard())throw Error('Синхронизация отменена');
   if(!canMerge(id)){pending(true);unresolved++;continue}
   const accepted=await store.addSource(metadata,bookFile,verifiedScope);
   if(accepted==='deleted'){
    // A concurrent local change may prevent restore. Keep the verified
    // source identity but never claim that the book was rehydrated.
    result.deleted++;unresolved++;records.set(id,{id,deletedAt:Date.now()})
   }else if(accepted==='restored'||known?.deletedAt){result.restored++;records.set(id,metadata)}
   else if(accepted==='duplicate')result.existing++;
   else if(accepted==='repaired')result.repaired++;
   else result.imported++;
   if(accepted!=='deleted'){records.set(id,metadata);await markPresent(id,key,file,actual)}
   else{presentIds.add(id);history.set(linkKey(id,key),{id,name:file.name,etag:file.etag,size:actual,lastPresentAt:now(),token,foreign,foreignCertain:!uncertainForeign,absentConfirmed:false})}
   map.set(key,{etag:file.etag,size:file.size,id})
  }catch(e){
   if(!guard())throw e;
   if(!fetched){state.cursor=key;cache.save()}
   failed(key,file,previous,'fetch',fetchStatus,e)
  }finally{if(fetched||map.get(key)!==previous)cache.save()}
 }
 result.complete=!!sourceScope&&parsed.complete;
 result.resolved=result.complete&&unresolved===0&&queue.every(({file})=>strong(file.etag)&&validSize(file.size));
 state.unresolved=unresolved;
 // External removal is authoritative only after a complete listing, every
 // eligible identity is resolved, and every prior exact path either returns
 // HEAD 404 or contains a positively verified different SHA-256.
 if(result.resolved&&store.setSourcePresence){
  const groups=new Map(),currentByName=new Map();
  for(const link of history.values())if(link.token===token&&strong(link.etag)&&validSize(link.size))currentByName.set(link.name,link.id);
  for(const [k,link] of history){if(!groups.has(link.id))groups.set(link.id,[]);groups.get(link.id).push([k,link])}
  let headBudget=MAX_HEADS;
  const groupsInOrder=[...groups],headStart=(groupsInOrder.findIndex(([id])=>id===state.headCursor)+1)%Math.max(1,groupsInOrder.length);
  for(let n=0;n<groupsInOrder.length;n++){
   const [id,links]=groupsInOrder[(headStart+n)%groupsInOrder.length];
   if(!guard())throw Error('Синхронизация отменена');
   if(presentIds.has(id)){for(const [,l] of links)delete l.checkedAbsentAt;continue}
   if(links.every(([,l])=>l.absentConfirmed)){
    // Normally the local scoped flag already reflects the confirmation.
    // If a legacy positive flag resurfaced, recheck known exact names before
    // clearing membership, rather than trusting an old HEAD indefinitely.
    const current=await find(id);
    if(current?.sourcePresence?.[scopeKey]!==true)continue;
    for(const [,l] of links)l.absentConfirmed=false
   }
   if(links.some(([,l])=>!strong(l.etag)||!validSize(l.size))){result.absenceDeferred++;continue}
   const replaced=l=>currentByName.has(l.name)&&currentByName.get(l.name)!==id;
   if(!force&&links.some(([,l])=>!l.absentConfirmed&&!replaced(l)&&backoffActive({retryAt:l.headRetryAt},now()))){result.absenceDeferred++;continue}
   // An exact name containing a verified different hash is positive evidence
   // that the old content is absent there; never HEAD/delete the replacement.
   // Unverified/unsupported existing names remain ambiguous.
   if(links.some(([,l])=>parsed.directNames.has(l.name)&&!replaced(l))||
    (parsed.unsupported.length&&links.some(([,l])=>!l.foreignCertain||uncertainForeign||l.foreign!==foreign))){
    result.absenceDeferred++;continue
   }
   if(!canMerge(id)){result.absencePending++;continue}
   // Persist per-name HEAD evidence for batches exceeding the cap, but only
   // while the subsequent authoritative listing continues to omit that name.
   const todo=links.filter(([,l])=>!l.absentConfirmed&&!replaced(l)&&!(l.checkedAbsentAt>0&&now()-l.checkedAbsentAt>=0&&now()-l.checkedAbsentAt<300_000));
   let failedHead=false,headStatus=0;
   for(const [k,link] of todo){
    if(headBudget<=0)break;
    if(!guard())throw Error('Синхронизация отменена');
    headBudget--;result.absenceChecked++;state.headCursor=id;cache.save();
    try{
     const r=await request('HEAD','source/'+encodeURIComponent(link.name),undefined,{});
     if(!guard())throw Error('Синхронизация отменена');
     if(r.status!==404||!exactFilePath(r,link.name)){failedHead=true;headStatus=r.status;result.warnings.push('Не подтверждено исчезновение «'+shortName(link.name)+'»: HTTP '+r.status+'.');break}
     link.checkedAbsentAt=now()
    }catch(e){
     if(!guard())throw e;
     failedHead=true;result.warnings.push('Не удалось подтвердить исчезновение «'+shortName(link.name)+'».');break
    }
   }
   if(failedHead){
    // Avoid reusing a partial confirmation after a permission/network error.
    for(const [,l] of links){
     delete l.checkedAbsentAt;
     l.headAttempts=Math.min(20,(l.headAttempts||0)+1);
     l.headRetryAt=now()+retryDelay('fetch',headStatus,l.headAttempts)
    }
    result.absenceDeferred++;continue
   }
   if(!links.every(([,l])=>l.absentConfirmed||replaced(l)||(l.checkedAbsentAt>0&&now()-l.checkedAbsentAt>=0&&now()-l.checkedAbsentAt<300_000))){result.absencePending++;continue}
   if(!guard()||!canMerge(id)){result.absencePending++;continue}
   try{
    const hidden=await store.setSourcePresence(id,false,scopeKey);
    if(hidden!==false)result.hidden++;
    for(const [,l] of links){l.absentConfirmed=true;delete l.checkedAbsentAt;delete l.headRetryAt;delete l.headAttempts}
   }catch(e){if(!guard())throw e;result.absenceDeferred++;result.warnings.push('Не удалось сохранить состояние исходной книги.')}
  }
  // Old local builds could have a positive scoped flag but no retained
  // exact-name inventory (including quota eviction or history truncation).
  // A complete, fully resolved eligible hash set is positive membership
  // evidence. A hash outside that set loses ONLY this scope's visibility;
  // no tombstone, file deletion, remote mutation or invented HEAD path.
  for(const record of records.values()){
   if(record?.deletedAt||record?.sourcePresence?.[scopeKey]!==true||presentIds.has(record.id)||groups.has(record.id))continue;
   if(!guard())throw Error('Синхронизация отменена');
   if(!canMerge(record.id)){result.absencePending++;continue}
   try{
    const hidden=await store.setSourcePresence(record.id,false,scopeKey);
    if(hidden!==false){result.hidden++;result.reconciled++}
   }catch(e){if(!guard())throw e;result.absenceDeferred++;result.warnings.push('Не удалось обновить видимость книги в выбранной папке.')}
  }
 }else{
  // Discard partially collected HEAD evidence if the next listing is
  // unreliable or identities are unresolved, so no stale assertion survives.
  for(const link of history.values())delete link.checkedAbsentAt;
  if(state.historyTruncated)result.warnings.push('Опись исходников сокращена. Видимость обновится после полной проверки папки.')
 }
 // A visible old name invalidates any partially collected absence evidence
 // even when its current content hashes to another book.
 for(const link of history.values())if(parsed.directNames.has(link.name)&&link.token!==token)delete link.checkedAbsentAt;
 Object.assign(state,{complete:result.complete,resolved:result.resolved,scanAt:now(),unresolved,ambiguous:result.absenceDeferred});
 if(!cache.save()){result.complete=false;result.resolved=false;result.warnings.push('Не удалось сохранить проверенную опись источника.')}
 return result
}
export function emptySourceSummary(){return freshSummary()}
