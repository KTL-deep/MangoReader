import {scanDirectBooks,emptySourceSummary,sourceInventory} from './dav-sources.js';
import {pullPosition,pushPosition,applyPositionProjection,positionToken,clearPositionCache} from './position-channel.js';
import {positionProjection} from './sync-merge.js';
import {attachPositionStatus} from './position-status.js';
import {createPositionOutbox} from './position-outbox.js';
import {readDeletes,enqueueDelete,updateDelete,activeDeletionPlans,processConfirmedDeletes,strongDeleteTag,validSourceName,asDeleteMessage} from './cloud-delete.js';
import {cleanBook as clean,mergeBook,reviseQuote} from './sync-merge.js';
export {mergeBook,reviseQuote};
// v2 manifests are committed through one conditional index per device. Immutable shards
// coexist with v1 snapshots in devices/; old clients ignore v2 filenames.
const MAX_FILE=128_000_000, MAX_META=8_000_000, SHARD_BYTES=4_000_000, SHARD_ROWS=500, MAX_DEVICE_META=64_000_000, MAX_ROWS=20_000, HEX=/^[a-f0-9]{64}$/, DEVICE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const str=(v,max=1000)=>{if(typeof v!=='string')return '';if(v.length>max)throw Error('Поле синхронизации превышает допустимый размер');return v};
const digest=async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
const strongTag=t=>typeof t==='string'&&/^"[^"\r\n]*"$/.test(t)&&t.length<=512;
const fileLimit=m=>String(m.ext).toLowerCase()==='pdf'||/\.pdf$/i.test(m.fileName||'')?MAX_FILE:64_000_000;
const stringify=v=>JSON.stringify(v);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const proofs=new WeakMap(),manifests=new WeakMap();
function metadataCache(store){let m=manifests.get(store);if(!m){m=new Map();manifests.set(store,m)}return m}
function proofFor(store){let p=proofs.get(store);if(!p){p=new Map();proofs.set(store,p)}return p}
function bytesTo64(x){let s='';for(let i=0;i<x.length;i+=0x8000)s+=String.fromCharCode(...x.subarray(i,i+0x8000));return btoa(s)}
function base64ToBytes(x){return Uint8Array.from(atob(x),c=>c.charCodeAt(0))}
function check(r,allowed,step){if(!allowed.includes(r.status)){
 const hint={401:'Проверьте пароль приложения.',403:'Нет прав на папку или файл.',409:'Проверьте родительскую папку и путь.',412:'Снимок обновлён другим устройством. Повторите синхронизацию.',423:'Файл временно заблокирован.',429:'Сервер ограничил частоту запросов.',507:'На сервере недостаточно места.'};
 const e=Error('WebDAV HTTP '+r.status+' ('+step+'). '+(hint[r.status]||(r.status>=300&&r.status<400?'Укажите окончательный HTTPS-адрес без перенаправления.':'')));
 if(/^\d+$/.test(r.retryAfter||''))e.retryMs=Math.min(300000,Number(r.retryAfter)*1000);throw e
 }return r}
function parseJson(bytes){if(bytes.length>MAX_META)throw Error('Снимок слишком большой');return JSON.parse(dec.decode(bytes))}
function parseV1(bytes){let s=parseJson(bytes);if(s.version!==1||!Array.isArray(s.books)||s.books.length>2500)throw Error('Неподдерживаемый снимок v1');return s.books.map(m=>clean(m))}
function parseIndex(bytes,device){let s=parseJson(bytes);if(s.version!==2||s.device!==device||!Array.isArray(s.shards)||s.shards.length>200||!Number.isInteger(s.count)||s.count<0||s.count>MAX_ROWS)throw Error('Повреждён индекс синхронизации');const seen=new Set();for(let x of s.shards){if(!HEX.test(x.hash)||seen.has(x.hash)||!Number.isInteger(x.count)||x.count<1||x.count>SHARD_ROWS)throw Error('Повреждён сегмент индекса');seen.add(x.hash)}if(s.shards.reduce((a,x)=>a+x.count,0)!==s.count)throw Error('Не совпало число записей индекса');return s}
function parseShard(bytes,device,count){let s=parseJson(bytes);if(s.version!==2||s.device!==device||!Array.isArray(s.books)||s.books.length!==count)throw Error('Повреждён сегмент синхронизации');return s.books.map(m=>clean(m))}
function leaves(r){
 let xml=dec.decode(r.body);if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Недопустимый XML WebDAV');
 let d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))throw Error('Повреждён XML WebDAV');
 let out=new Map();for(let row of d.getElementsByTagNameNS('DAV:','response')){
  let href=row.getElementsByTagNameNS('DAV:','href')[0]?.textContent.trim(),leaf=href?.split('/').pop();if(!leaf)continue;
  const props=[...row.getElementsByTagNameNS('DAV:','propstat')].filter(p=>/\s200(?:\s|$)/.test(p.getElementsByTagNameNS('DAV:','status')[0]?.textContent||''));
  let etag=props.map(p=>p.getElementsByTagNameNS('DAV:','getetag')[0]?.textContent.trim()).find(strongTag)||null;
  // Older compatible DAV fixtures may omit props; strictly validate filenames, never follow hrefs.
  if(props.some(p=>p.getElementsByTagNameNS('DAV:','collection').length))continue;
  out.set(leaf,etag)
 }return out
}
function deviceIds(list){let ids=new Set();for(let name of list.keys()){let id=name.endsWith('.v2.json')?name.slice(0,-8):name.endsWith('.json')?name.slice(0,-5):'';if(DEVICE.test(id))ids.add(id)}return [...ids].sort()}
function bookNames(r){return new Map([...leaves(r)].filter(([leaf])=>leaf.endsWith('.bin')&&HEX.test(leaf.slice(0,-4))))}
async function ensure(request,path){let found=await request('PROPFIND',path);if(found.status===207)return found;if(found.status!==404)check(found,[207],'папка');let made=await request('MKCOL',path);check(made,[201,200,204,405],'создание папки');return check(await request('PROPFIND',path),[207],'папка')}
const locate=(device,version)=>'devices/'+device+(version===2?'.v2.json':'.json'),shardPath=(device,h)=>'devices/'+device+'.'+h+'.json';
function scoped(request,scope){return (method,path,data,opt={})=>request(method,path,data,{...opt,scope})}
async function readDevice({request,device,list,own=false,errors,scope,cache}){
 let records=[],ownV1=null,ownV2=null,validV1=true,validV2=true;
 const get=async(version)=>{
  const name=locate(device,version),leaf=name.slice(8);
  if(!own&&!list.has(leaf))return null;
  let r,cacheKey=(scope||'canonical')+':'+name,listingTag=list.get(leaf),cached=cache?.get(cacheKey);
  if(strongTag(listingTag)&&cached?.tag===listingTag&&cached.dependencies.every(([name,tag])=>strongTag(tag)&&list.get(name)===tag)){
   records.push(...cached.records);return cached.response
  }
  try{
   r=await request('GET',name);
   if(r.status===404){if(list.has(leaf))errors.push('Снимок устройства временно недоступен.');return r}
   check(r,[200],'снимок');
   let parsed=[],dependencies=[];
   if(version===1)parsed=parseV1(r.body);
   else{
    let idx=parseIndex(r.body,device),batch=[],totalBytes=0;
    for(const shard of idx.shards){
     let got=check(await request('GET',shardPath(device,shard.hash)),[200],'сегмент снимка');
     totalBytes+=got.body.length;if(totalBytes>MAX_DEVICE_META)throw Error('Снимок устройства превышает допустимый объём');
     if(await digest(got.body)!==shard.hash)throw Error('Контрольная сумма сегмента не совпала');
     batch.push(...parseShard(got.body,device,shard.count));dependencies.push([shardPath(device,shard.hash).slice(8),got.etag])
    }
    parsed=batch
   }
   records.push(...parsed);if(strongTag(r.etag)&&cache){
    let size=r.body.length+enc.encode(stringify(parsed)).length;if(size<=8_000_000){cache.set(cacheKey,{tag:r.etag,dependencies,records:parsed,response:r,size});
    let sum=[...cache.values()].reduce((a,v)=>a+v.size,0);while(sum>16_000_000||cache.size>48){let k=cache.keys().next().value;sum-=cache.get(k).size;cache.delete(k)}}
   }
  }catch(e){if(version===1)validV1=false;else validV2=false;errors.push('Снимок '+device.slice(0,8)+' ('+(scope||'основной')+'): '+(e.message||String(e)).slice(0,120))}
  return r
 };
 ownV2=await get(2);ownV1=await get(1);
 return {records,ownV1,ownV2,validV1,validV2}
}
async function readCatalog({request,device,listing,errors,scope='canonical',own=false,cache}){
 let list=leaves(listing),ids=deviceIds(list);if(own&&!ids.includes(device))ids.push(device);
 // Bound concurrent DAV requests, but never silently overwrite a missing device.
 if(ids.length>100)throw Error('Более 100 устройств, проверьте историю синхронизации');
 let incoming=[],ownState;
 for(let i=0;i<ids.length;i+=4){
  const batch=await Promise.all(ids.slice(i,i+4).map(id=>readDevice({request,device:id,list,own:own&&id===device,errors,scope,cache})));
  for(let j=0;j<batch.length;j++){let v=batch[j],id=ids[i+j];if(own&&id===device)ownState=v;incoming.push(...v.records.map(m=>({record:m,scope})))}
 }
 return {incoming,ownState,list}
}
async function publishCatalog({request,device,records,ownState,list,errors,warnings=[],guard}){
 let sorted=[...records].sort((a,b)=>a.id.localeCompare(b.id));if(sorted.length>MAX_ROWS)throw Error('Слишком много записей; локальные изменения сохранены');
 let segments=[],batch=[],byteCount=0;
 const flush=async()=>{if(!batch.length)return;let bytes=enc.encode(JSON.stringify({version:2,device,books:batch}));if(bytes.length>MAX_META)throw Error('Сегмент синхронизации слишком большой');let hash=await digest(bytes);segments.push({hash,count:batch.length,bytes});batch=[];byteCount=0};
 for(let m of sorted){
  const len=enc.encode(stringify(m)).length+1;
  if(len>SHARD_BYTES)throw Error('Слишком большая метаинформация одной книги; локальная копия сохранена');
  if(batch.length>=SHARD_ROWS||byteCount+len>SHARD_BYTES-200)await flush();
  batch.push(m);byteCount+=len
 }
 await flush();
 if(segments.length>200||segments.reduce((n,x)=>n+x.bytes.length,0)>MAX_DEVICE_META)throw Error('Слишком большой объём снимков; локальные изменения сохранены');
 const idx=enc.encode(stringify({version:2,device,count:sorted.length,shards:segments.map(({hash,count})=>({hash,count}))}));
 const conditional=async(path,bytes,old)=>{
  if(old?.status===200&&dec.decode(old.body)===dec.decode(bytes))return;
  if(old?.status===200&&!strongTag(old.etag))throw Error('Сервер не предоставил сильный ETag. Безопасное обновление невозможно');
  if(!guard())throw Error('Синхронизация отменена');
  check(await request('PUT',path,bytes,old?.status===200?{etag:old.etag}:{immutable:true}),[201,200,204],'обновление снимка')
 };
 if(ownState?.validV2!==false){
  // If index bytes are equal, its immutable segments were verified on read; no retransmission.
  if(!(ownState?.ownV2?.status===200&&dec.decode(ownState.ownV2.body)===dec.decode(idx))){
   for(let v of segments){
    if(!guard())throw Error('Синхронизация отменена');
    const path=shardPath(device,v.hash),leaf=path.slice(8);
    let known=list.has(leaf),ok=false;if(known){let got=await request('GET',path);ok=got.status===200&&await digest(got.body)===v.hash;if(!ok&&got.status===200&&strongTag(got.etag)){check(await request('PUT',path,v.bytes,{etag:got.etag}),[201,200,204],'восстановление сегмента');ok=true}}
    if(!ok){let r=await request('PUT',path,v.bytes,{immutable:true});if(r.status===412){let q=check(await request('GET',path),[200],'сверка сегмента');if(await digest(q.body)!==v.hash)throw Error('Повреждён сегмент облака')}else check(r,[201,200,204],'загрузка сегмента')}
   }
   await conditional(locate(device,2),idx,ownState?.ownV2)
  }
 }else errors.push('Собственный индекс v2 повреждён; не перезаписываем его.');
 // Full compatible v1 snapshot when representable. It is not authoritative, and
 // must never be truncated to a diminished set for a stale client.
 if(ownState?.validV1!==false){
  let bytes=enc.encode(stringify({version:1,device,books:sorted}));
  if(bytes.length>MAX_META){let compact=sorted.map(m=>m.deletedAt?m:{...m,cover:null});bytes=enc.encode(stringify({version:1,device,books:compact}))}
  if(sorted.length<=2500&&bytes.length<=MAX_META&&!sorted.some(m=>m.tags?.length>60))await conditional(locate(device,1),bytes,ownState?.ownV1);
  else warnings.push('Библиотека сохранена в новом формате. Обновите старые версии Mango Reader; их снимки не перезаписаны.')
 }else errors.push('Собственный снимок v1 повреждён; не перезаписываем его.')
}
function syncMessage(r){
 if(!r||!r.sources)return 'Синхронизировано';
 const s=r.sources,parts=['Книг в библиотеке: '+r.localCount+'.','Получено: '+(r.downloaded+s.imported+s.repaired)+'; отправлено: '+r.uploaded+'.','Файлы в папке «'+(r.sourceFolder==='.'?'указанный адрес':r.sourceFolder||'MangoReader')+'»: '+s.found+'.'];
 if(r.repaired)parts.push('Восстановлено копий: '+r.repaired+'.');if(s.restored)parts.push('Возвращено существующих книг: '+s.restored+'.');if(s.hidden)parts.push('Удалённых из папки: '+s.hidden+'.');if(s.complete===false)parts.push('Список папки получен неполностью; книги не скрываются.');if(s.absencePending)parts.push('Проверяется отсутствие файлов: '+s.absencePending+'.');if(r.legacyFound)parts.push('Проверена история из прежней папки.');if(s.existing)parts.push('Уже есть '+s.existing+'.');if(s.deleted)parts.push('Удалённых ранее: '+s.deleted+'.');if(s.pending)parts.push('Осталось получить '+s.pending+'.');if(s.oversized)parts.push('Слишком больших: '+s.oversized+'.');if(s.invalid)parts.push('Не читаются: '+s.invalid+'.');
 if(!r.localCount&&!s.found&&!r.errors.length)parts.push('Нет книг или снимков. Поместите книги прямо в выбранную папку, без вложенных каталогов.');
 const details=[...r.errors,...(r.warnings||[]),...s.warnings].slice(0,2);if(details.length)parts.push(details.join(' ').slice(0,320));
 return parts.join(' ')
}
export async function syncLibrary({request,store,device,onStatus=()=>{},canMerge=()=>true,guard=()=>true,importSource,sourceFolder='MangoReader',sourceScope,legacyScopes=[],forceSources=false}){
 if(!guard())throw Error('Синхронизация отменена');if(!DEVICE.test(device))throw Error('Неверный ID устройства');
 const strictScope=typeof sourceScope==='string'&&!!sourceScope,scopeKey=strictScope?await digest(enc.encode(sourceScope)):null;
 const inScope=m=>!m?.deletedAt&&(!strictScope||m?.sourcePresence?.[scopeKey]===true);
 const hasSourceHistory=m=>!!m?.sourcePresence&&Object.values(m.sourcePresence).some(v=>typeof v==='boolean');
 let errors=[],diagnostics=[],warnings=[],conflicts=0,uploaded=0,downloaded=0,repaired=0,sources=emptySourceSummary();
 onStatus('Проверка соединения…');let root=await ensure(request,''),booksListing=await ensure(request,'books'),devicesListing=await ensure(request,'devices');
 let canonical=await readCatalog({request,device,listing:devicesListing,errors:diagnostics,own:true,cache:metadataCache(store)});
 let remote=[...canonical.incoming],legacyFound=0;
 for(const scope of legacyScopes){
  const rq=scoped(request,scope);try{
   let listed=await rq('PROPFIND','devices');if(listed.status===404)continue;
   check(listed,[207],'прежняя папка');let history=await readCatalog({request:rq,device,listing:listed,errors:diagnostics,scope,cache:metadataCache(store)});remote.push(...history.incoming);legacyFound+=history.incoming.length
  }catch(e){diagnostics.push('Не удалось проверить прежнюю папку: '+(e.message||String(e)).slice(0,130))}
 }
 const proof=proofFor(store),cloud=bookNames(booksListing),incoming=new Map(),origins=new Map();
 for(const {record:r,scope} of remote){
  let o=origins.get(r.id)||new Set();o.add(scope);origins.set(r.id,o);
  let prev=incoming.get(r.id);if(!prev)incoming.set(r.id,r);else{let merged=await mergeBook(prev,r);incoming.set(r.id,merged.book);conflicts+=merged.conflicts}
 }
 let catalog=new Map((await store.all()).map(m=>[m.id,m]));
 const exact=async id=>store.get?store.get(id):catalog.get(id);
 const readBlob=async(id,preferred=[],limit=MAX_FILE)=>{
  let seen=new Set(),last='Книга отсутствует в облаке';for(const scope of ['canonical',...preferred]){
   if(seen.has(scope))continue;seen.add(scope);
   try{let rq=scope==='canonical'?request:scoped(request,scope),r=check(await rq('GET','books/'+id+'.bin',undefined,{maxBytes:limit}),[200],'книга');
    if(r.body.length>limit||await digest(r.body)!==id){last='Контрольная сумма книги не совпала';continue}
    if(scope==='canonical'&&strongTag(r.etag))proof.set(id,r.etag);
    return {r,scope}
   }catch(e){last=e.message||String(e)}
  }throw Error(last)
 };
 const validFile=async(f,id,limit)=>!!f&&f.size<=limit&&await digest(await f.arrayBuffer())===id;
 const makeFile=(m,bytes)=>{let filename=(m.fileName||m.title||'Книга').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,240);if(!/\.(epub|fb2|fb2\.zip|pdf|txt|cbz|html|htm)$/i.test(filename)){let ext=String(m.ext||'').toLowerCase();if(!/^(epub|fb2|fb2\.zip|pdf|txt|cbz|html|htm)$/.test(ext))throw Error('Неподдерживаемый файл');filename+='.'+ext}return new File([bytes],filename,{type:'application/octet-stream'})};
 for(const r of incoming.values()){
  onStatus('Получение книг и цитат…');if(!guard())throw Error('Синхронизация отменена');if(!canMerge(r.id))continue;
  let old=await exact(r.id),m=old?(await mergeBook(old,r)).book:r;
  if(!guard()||!canMerge(r.id))continue;
  if(m.deletedAt){await store.put(m);catalog.set(m.id,m);continue}
  // The account catalog shares metadata, not visible folder membership.
  // Keep remote positions/quotes without downloading unrelated managed
  // binaries. A verified file in the selected source attaches to this same
  // hash when scanned; existing proven local members can still repair.
  if(strictScope&&!inScope(old)){
   await store.put(m);catalog.set(m.id,m);continue
  }
  try{
   let local=old&&!old.deletedAt?await store.file(r.id):null;
   if(local&&await validFile(local,r.id,fileLimit(m))){if(guard()&&canMerge(r.id)){await store.put(m);catalog.set(m.id,m)}continue}
   let {r:got}=await readBlob(r.id,origins.get(r.id)||[],fileLimit(m));
   if(!guard()||!canMerge(r.id))continue;let f=makeFile(m,got.body);await store.add({...m,fileName:f.name},f);catalog.set(m.id,m);downloaded++;if(local)repaired++;
  }catch(e){errors.push('Книга «'+String(r.title||r.id.slice(0,8)).slice(0,70)+'»: '+(e.message||String(e)).slice(0,100))}
 }
 if(importSource){
  let listing=root;if(strictScope||sourceFolder!=='MangoReader'||legacyScopes.length){try{listing=check(await request('PROPFIND','source-list'),[207],'папка книг')}catch(e){sources.errors.push('Папка книг «'+sourceFolder+'» недоступна: '+(e.message||String(e)).slice(0,160));listing=null}}
  if(listing){
   sources=await scanDirectBooks({listing,request,store,device,sourceFolder,sourceScope,importSource,guard,canMerge,onStatus,force:forceSources});
   if(sourceScope&&!sources.complete)sources.errors.push('Не удалось подтвердить полный список исходной папки; существующие записи не удаляются.');
   if(sources.invalid&&!sources.errors.length)sources.errors.push('Не удалось прочитать книг: '+sources.invalid+'. '+(sources.warnings[0]||'Проверьте формат или повторите синхронизацию.'))
  }
 }
 // Prior valid own records are kept for books not transferred in this pass.
 const preserved=new Map();
 for(let m of canonical.ownState?.records||[]){const old=preserved.get(m.id);preserved.set(m.id,old?(await mergeBook(old,m)).book:m)}
 const records=new Map(preserved),all=await store.all();
 for(let m of all){
  if(!guard())throw Error('Синхронизация отменена');onStatus('Сохранение книг в облако…');
  if(strictScope&&!inScope(m)){
   // Never silently upload a local/manual book into an unrelated selected
   // folder or transfer a hidden prior-folder binary. Its shared reading
   // metadata can still be mirrored if it has verified source history or
   // already belonged to the account catalog/managed data.
   if(hasSourceHistory(m)||preserved.has(m.id)||incoming.has(m.id)||cloud.has(m.id+'.bin'))records.set(m.id,clean(m));
   continue
  }
  if(m.deletedAt){records.set(m.id,clean(m));continue}
  const limit=fileLimit(m);let file=await store.file(m.id);
  if(!file||file.size>limit){errors.push('Пропущен файл '+m.title+' (лимит или отсутствует)');continue}
  try{
   if(!await validFile(file,m.id,limit)){
    if(!canMerge(m.id))throw Error('Локальная копия повреждена; закройте книгу для восстановления');
    let {r:got}=await readBlob(m.id,origins.get(m.id)||[],limit);file=makeFile(m,got.body);await store.add(m,file);repaired++
   }
   const path='books/'+m.id+'.bin';let bytes=null,etag=cloud.get(m.id+'.bin');
   const localBytes=async()=>bytes||(bytes=new Uint8Array(await file.arrayBuffer()));
   if(!cloud.has(m.id+'.bin')){
    let put=await request('PUT',path,await localBytes(),{immutable:true});
    if(put.status!==412){check(put,[201,200,204],'загрузка книги');uploaded++;if(strongTag(put.etag))proof.set(m.id,put.etag);cloud.set(m.id+'.bin',put.etag||null)}
    else etag=null
   }
   if(!proof.has(m.id)||!strongTag(etag)||proof.get(m.id)!==etag){
    let got=await request('GET',path,undefined,{maxBytes:limit});
    if(got.status===404){let put=await request('PUT',path,await localBytes(),{immutable:true});if(put.status!==412){check(put,[201,200,204],'восстановление книги');repaired++}got=check(await request('GET',path,undefined,{maxBytes:limit}),[200],'проверка книги')}
    check(got,[200],'проверка книги');
    if(await digest(got.body)!==m.id){
     if(!strongTag(got.etag))throw Error('Облачная копия повреждена, сервер не предоставил ETag');
     check(await request('PUT',path,await localBytes(),{etag:got.etag}),[201,200,204],'восстановление книги');repaired++;
     got=check(await request('GET',path,undefined,{maxBytes:limit}),[200],'проверка восстановления');if(await digest(got.body)!==m.id)throw Error('Не совпала контрольная сумма восстановленной книги')
    }
    if(strongTag(got.etag))proof.set(m.id,got.etag)
   }
   records.set(m.id,{...clean(m),fileName:file.name||m.fileName||m.title+'.'+m.ext})
  }catch(e){errors.push('Книга «'+String(m.title||m.id.slice(0,8)).slice(0,70)+'»: '+(e.message||String(e)).slice(0,100))}
 }
 // Commit the valid subset plus every recoverable prior own record; never publish
 // an empty/diminished snapshot solely because another item failed in this pass.
 await publishCatalog({request,device,records:[...records.values()],ownState:canonical.ownState,list:canonical.list,errors:diagnostics,warnings,guard});
 const result={uploaded,downloaded,repaired,conflicts,sourceFolder,managedErrors:errors,errors:[...errors,...diagnostics,...sources.errors],sources,warnings,localCount:(await store.all()).filter(inScope).length,pending:(sources.readyPending??sources.pending)>0||sources.absencePending>0,legacyFound,committed:canonical.ownState?.validV2!==false,catalogErrors:diagnostics};
 return result
}

// Bounded pre-open pull; canonical and known legacy metadata are read only.
export async function pullLatest({request,store,id,guard=()=>true,canMerge=()=>true,legacyScopes=[],deferApply=false}){
 if(!HEX.test(id)||!guard()||!canMerge(id))return false;
 let local=store.get?await store.get(id):(await store.all()).find(m=>m.id===id);if(!local)return false;
 let records=[],errors=[];
 for(const scope of ['canonical',...legacyScopes]){
  let rq=scope==='canonical'?request:scoped(request,scope);if(!guard())return false;
  let listed=await rq('PROPFIND','devices');if(listed.status===404)continue;
  let list=leaves(check(listed,[207],'список устройств')),ids=deviceIds(list);
  for(let i=0;i<ids.length&&guard();i+=4){let row=await Promise.all(ids.slice(i,i+4).map(device=>readDevice({request:rq,device,list,errors,scope,cache:metadataCache(store)})));if(!guard())return false;for(let v of row)records.push(...v.records.filter(m=>m.id===id))}
 }
 let merged=local;for(let r of records)merged=(await mergeBook(merged,r)).book;
 if(!guard()||!canMerge(id))return false;if(deferApply)return {found:records.length>0,record:merged,errors};if(records.length){await store.put(merged);return true}return false
}

export function createSyncController({run,pull,flushLocal=async()=>{},onState=()=>{},onPending=()=>{},delay=1200,retryBase=2000,retryMax=60000}){
 let binding=null,generation=0,flight=null,pending=false,timer=null,attempt=0,paused=false,forceNext=false,retryHint=0,interactive=false,fullEpoch=0,flightForce=false;
 function stopTimer(){clearTimeout(timer);timer=null}
 function dirty(value=true){pending=value;if(binding)onPending(binding,value)}
 function adopt(next,{immediate=true}={}){
  // Superseded folder request retains its captured URL and guard, but cannot
  // block the next folder's sync while a native transport request winds down.
  generation++;binding=next;flight=null;flightForce=false;attempt=0;paused=false;forceNext=false;retryHint=0;stopTimer();
  if(immediate)dirty(!!next);else pending=false;if(pending)schedule(0)
 }
 function schedule(ms=delay){if(!binding||paused||interactive)return;stopTimer();timer=setTimeout(()=>{timer=null;if(flight){dirty();return}if(pending)launch('full')},ms)}
 function changed(){if(!binding)return;dirty();if(!flight&&!paused&&!interactive)schedule()}
 function resume(){if(!binding)return;dirty();if(paused||interactive)return;if(!flight)schedule(0)}
 function setInteractive(value){
  value=!!value;if(interactive===value)return;interactive=value;
  if(value){
   stopTimer();fullEpoch++;
   if(binding&&flight){forceNext||=flightForce;dirty()}
   if(binding&&pending)onState('idle','Обмен книгами продолжится после выхода из чтения.')
  }else if(binding&&pending&&!paused&&!flight)schedule(0)
 }
 function launch(kind,id,deadline=Infinity){
  if(!binding)return Promise.resolve(false);if(kind==='full'&&interactive){dirty();return Promise.resolve(false)}if(flight)return flight;
  const g=generation,b=binding,epoch=fullEpoch,guard=()=>generation===g&&binding===b&&Date.now()<deadline&&(kind!=='full'||(!interactive&&epoch===fullEpoch)),force=forceNext;
  if(kind==='full'){pending=false;forceNext=false;flightForce=force;onPending(b,true)}
  const job=Promise.resolve().then(async()=>{
   try{
    if(!guard())return false;if(kind==='full')onState('busy','Синхронизация…');
    let result=kind==='full'?await run(b,guard,{forceSources:force}):await pull(b,id,guard);
    if(!guard()&&kind==='full')return false;
    if(kind==='full'){
     if(result?.errors?.length){dirty();attempt++;if((result.managedErrors||[]).some(e=>/HTTP 401\b/.test(e)))paused=true;onState('error',result.sources?syncMessage(result)+' Повторим позже.':'Часть книг не синхронизирована. Повторим позже.');return false}
     attempt=0;if(result?.pending)dirty();
     if(!pending)onPending(b,false);
     onState('success',syncMessage(result)+(pending?' Остались изменения для отправки.':''))
    }
    return kind==='pull'?!!result:true
   }catch(e){if(!guard())return false;
    let message=typeof e==='string'?e:e.message||'Нет соединения';retryHint=e?.retryMs||0;if(kind==='full'){
     dirty();attempt++;if(/HTTP (401|403)\b/.test(message)||/Аккаунт синхронизации изменён|доступ к локальной сети|ОС запретила сетевое соединение/i.test(message))paused=true;
     let detail=/HTTP 401\b/.test(message)?'Проверьте пароль приложения Nextcloud.':/HTTP 403\b/.test(message)?'Nextcloud отказал в доступе. Проверьте права на папку.':message;
     onState('error',detail.slice(0,320)+(paused?' После исправления нажмите «Синхронизировать сейчас».':' Повторим позже.'))
    }
    return false
   }finally{
    if(flight===job){
     flight=null;flightForce=false;
     if(binding&&pending&&!paused&&!interactive)schedule(attempt?Math.max(retryHint,Math.min(retryMax,retryBase*Math.pow(2,Math.min(attempt-1,8)))):delay)
    }
   }
  });flight=job;return job
 }
 async function beforeOpen(id,timeoutMs=1800){
  if(!binding||paused)return false;
  // The metadata/position pull is deliberately independent of the full
  // library flight. A large EPUB upload or source scan must not delay opening.
  const g=generation,b=binding,deadline=Date.now()+Math.max(0,Math.min(2500,timeoutMs));
  const guard=()=>generation===g&&binding===b&&Date.now()<deadline;let alarm;
  const p=Promise.resolve().then(()=>pull(b,id,guard)).then(r=>guard()&&!!r,()=>false);
  try{return await Promise.race([p,new Promise(resolve=>{alarm=setTimeout(()=>resolve(false),Math.max(0,deadline-Date.now()))})])}finally{clearTimeout(alarm)}
 }
 async function flush({waitMs=1800}={}){
  // Persist the dirty marker synchronously, then the current local reading position.
  // A killed process may never send the final HTTP request; startup resumes the outbox.
  if(binding)dirty();
  try{await flushLocal()}catch{return false}
  if(!binding)return true;if(paused||interactive)return false;
  stopTimer();let deadline=Date.now()+Math.max(0,waitMs),p=flight||launch('full'),alarm;
  try{
   const first=await Promise.race([p,new Promise(r=>{alarm=setTimeout(()=>r(false),Math.max(0,deadline-Date.now()))})]);clearTimeout(alarm);
   if(first&&pending&&!flight&&Date.now()<deadline){stopTimer();let next=launch('full');return !!await Promise.race([next,new Promise(r=>{alarm=setTimeout(()=>r(false),Math.max(0,deadline-Date.now()))})])&&!pending}
   return !!first&&!pending
  }finally{clearTimeout(alarm)}
 }
 return {adopt,changed,resume,beforeOpen,flush,setInteractive,isRunning:()=>!!flight,configured:()=>!!binding,
  stop:()=>adopt(null),syncNow:async({forceSources=false}={})=>{
   if(!binding)return false;paused=false;stopTimer();if(interactive){dirty();return false}
   if(flight&&(!forceSources||flightForce))return flight;
   const epoch=generation;if(flight){await flight;if(generation!==epoch||!binding||interactive||paused)return false;stopTimer()}
   forceNext||=forceSources;return launch('full')
  }}
}
function normalizeEndpoint(endpoint){
 // WHATWG URL normalizes dot segments, backslashes and some control
 // characters. Validate the raw path first so a malformed address can't
 // silently select another folder. Native WebDAV applies the same guard.
 if(typeof endpoint!=='string'||endpoint.trim()!==endpoint||/[\\\p{Cc}?#]/u.test(endpoint))throw Error('Некорректный HTTPS-адрес WebDAV');
 const raw=/^https:\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(endpoint);
 if(!raw)throw Error('Требуется HTTPS-адрес');
 const path=(raw[2]||'').replace(/\/+$/,'');
 if(path){
  let parts;try{parts=path.slice(1).split('/').map(decodeURIComponent)}catch{throw Error('Некорректная кодировка пути WebDAV')}
  if(parts.some(p=>!p||p==='.'||p==='..'||/[\/\\\p{Cc}]/u.test(p)))throw Error('Некорректный путь WebDAV')
 }
 let u=new URL(endpoint);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Требуется HTTPS-адрес');
 u.pathname=u.pathname.replace(/\/+$/,'')+'/';return u.href
}
function decodedPath(endpoint){return new URL(endpoint).pathname.split('/').filter(Boolean).map(x=>decodeURIComponent(x))}
function nextcloudSubfolder(endpoint){
 let p=decodedPath(endpoint),i=p.indexOf('remote.php');
 if(i<0)return false;
 return p[i+1]==='dav'&&p[i+2]==='files'?p.length>i+4:p[i+1]==='webdav'&&p.length>i+2
}
function defaultFolder(){return '.'}
function normalizeFolder(value,endpoint){
 let folder=value.trim()||defaultFolder();if(folder==='MangoReader'||folder==='.')return folder;
 folder=folder.replace(/\/+$/,'');
 let parts=folder.split('/');if(enc.encode(folder).length>512||parts.length>8||parts.some(p=>!p||p==='.'||p==='..'||/[\\:\p{Cc}]/u.test(p)||enc.encode(p).length>255))throw Error('Укажите относительный путь к папке книг, например «Книги/Чтение».');
 return folder
}
function storedFolder(c){try{return normalizeFolder(localStorage.getItem('readerDavFolder:'+c.device)||'',c.endpoint)}catch{return defaultFolder(c.endpoint)}}
function rememberFolder(c){const key='readerDavFolder:'+c.device;localStorage.setItem(key,c.sourceFolder);if(localStorage.getItem(key)!==c.sourceFolder)throw Error('Не удалось сохранить выбранную папку.')}
function folderLocation(endpoint,folder){
 try{let u=new URL(endpoint),p=decodedPath(endpoint);if(folder==='MangoReader'&&(p.at(-1)!=='MangoReader'||p.includes('remote.php')&&!nextcloudSubfolder(endpoint)))p.push('MangoReader');else if(folder!=='.'&&folder!=='MangoReader')p.push(...folder.split('/'));return u.origin+'/'+p.map(encodeURIComponent).join('/')+'/'}catch{return ''}
}
function canonicalEndpoint(endpoint){
 let u=new URL(endpoint),p=decodedPath(endpoint),i=p.indexOf('remote.php');
 if(i>=0&&p[i+1]==='dav'&&p[i+2]==='files'&&p[i+3])return u.origin+'/'+p.slice(0,i+4).map(encodeURIComponent).join('/')+'/';
 if(i>=0&&p[i+1]==='webdav')return u.origin+'/'+p.slice(0,i+2).map(encodeURIComponent).join('/')+'/';
 // Generic WebDAV endpoint: keep the exact user-provided location.
 return normalizeEndpoint(endpoint)
}
function canonicalLocation(endpoint){return folderLocation(canonicalEndpoint(endpoint),'MangoReader')}
async function accountIdentity(endpoint,user){return digest(enc.encode(canonicalLocation(endpoint)+'\0'+user))}
async function accountDevice(endpoint,user){let key='readerDavDevice:'+await accountIdentity(endpoint,user),legacy='readerDavDevice:'+await digest(enc.encode(normalizeEndpoint(endpoint)+'\0'+user)),d=localStorage.getItem(key)||localStorage.getItem(legacy);if(!DEVICE.test(d||''))d=crypto.randomUUID();localStorage.setItem(key,d);return d}
export function attachAutoSync({store,profile=async()=>store,refresh=async()=>{},flushLocal=async()=>{},isActive=()=>false,importSource,scopeForStore=()=>null}){
 const host=document.querySelector('.syncnote');if(!host)return {start:async()=>{},resume:()=>{},changed:()=>{},flush:async()=>{},beforeOpen:async()=>({state:'unconfigured'}),bookClosed:async()=>true,setReading:()=>{},deferPosition:()=>{},disconnect:async()=>{}};
 host.replaceChildren();let title=document.createElement('b');title.textContent='Синхронизация';let btn=document.createElement('button');btn.textContent='Nextcloud / WebDAV';host.append(title,btn);
 const dialog=document.createElement('dialog');dialog.id='syncpanel';dialog.innerHTML='<h2>Синхронизация</h2><div class="dav-body"><p class="dav-intro">Книги, закладки, цитаты и место чтения.</p><label>Адрес WebDAV <input id="davurl" type="url" autocomplete="off" placeholder="https://…/remote.php/dav/files/…/"></label><label>Пользователь <input id="davuser" autocomplete="off"></label><label>Пароль приложения <span id="davpassrow"><input id="davpass" type="password" autocomplete="off"></span></label><label>Папка книг <input id="davfolder" autocomplete="off" placeholder="Текущая папка или Книги/Чтение"></label><details class="dav-paths"><summary>Пути на сервере</summary><p id="davlocation"></p></details><p class="sync-disclosure" id="davdisclosure"></p><div id="davdeletions" hidden></div></div><p id="davstatus" role="status" aria-live="polite"></p><p id="davpositionstatus" class="dav-position-status" hidden></p><div class="row dav-footer"><button id="davstart">Подключить</button><button id="davcheck">Проверить адрес</button><button id="davdisconnect" hidden>Отключить</button><button id="davclose">Закрыть</button></div>';
 // Field wrapper retains its entire label when credentials are already stored.
 const passSpan=dialog.querySelector('#davpassrow'),passLabel=passSpan.parentElement;passSpan.removeAttribute('id');passLabel.id='davpassrow';
 document.body.append(dialog);const $=id=>dialog.querySelector('#'+id),status=$('davstatus');let config=null,secure=true,sessionSecret='',configuring=false,started=false,starting=false,lastScopeKey=localStorage.getItem('readerLastSourceScope')||null,preparingScopeKey=null,initialViewName=null;const preparedDeletes=new Map(),finishedDeletes=new Map(),viewScopes=new Map();
 const scopeStorageKey=name=>'readerScopedView:'+name;
 function activeViewName(){return scopeForStore()||'default'}
 function saveViewScope(scope,name=activeViewName()){
  viewScopes.set(name,scope||null);
  try{localStorage.setItem(scopeStorageKey(name),scope||'local')}catch{/* current session stays scoped even if storage is unavailable */}
 }
 function sourceScopeKey(){
  if(preparingScopeKey)return preparingScopeKey;
  const name=activeViewName();
  if(!initialViewName&&scopeForStore())initialViewName=name;
  if(config?.viewName===name)return config.sourceScopeKey;
  if(viewScopes.has(name))return viewScopes.get(name);
  let stored;try{stored=localStorage.getItem(scopeStorageKey(name))}catch{}
  if(stored==='local'){viewScopes.set(name,null);return null}
  if(HEX.test(stored||'')){viewScopes.set(name,stored);return stored}
  // Migrate only the initially active DB's old global scope marker. Never
  // attach it to a new account during profile creation or expose its books.
  if((name===initialViewName||!scopeForStore())&&HEX.test(lastScopeKey||'')){saveViewScope(lastScopeKey,name);return lastScopeKey}
  return null
 }
 const setStatus=(state,text)=>{status.dataset.state=state;status.setAttribute('aria-busy',String(state==='busy'));status.textContent=text};
 setStatus('idle','');
 const native=()=>!!window.__TAURI_INTERNALS__;
 async function invoke(cmd,data){let {invoke}=await import('@tauri-apps/api/core');return invoke(cmd,data)}
 const canMerge=id=>!isActive(id);
 function paint(fill=true){
  $('davurl').disabled=!!config||configuring;$('davuser').disabled=!!config||configuring;$('davpass').disabled=configuring;
  $('davpassrow').hidden=!!config;$('davdisconnect').hidden=!config&&!sourceScopeKey();$('davdisconnect').disabled=configuring;$('davdisconnect').textContent=config?'Отключить':'Локальная библиотека';$('davstart').disabled=configuring;$('davcheck').disabled=configuring;
  $('davstart').textContent=config?'Синхронизировать сейчас':'Подключить';
  $('davdisclosure').textContent=config?(config.stored?'Пароль хранится в защищённом системном хранилище. Показываются только книги из выбранной папки. Смена папки не удаляет книги и историю чтения.':'Пароль хранится только до закрытия приложения. Для автоматической синхронизации при следующем запуске потребуется вход.'):'Показываются только книги из выбранной папки Nextcloud. При смене папки прежние книги и история чтения сохраняются. Вложенные папки не сканируются. Локальный импорт доступен без выбранной папки. Исходные файлы удаляются только после вашего подтверждения.';
  $('davfolder').disabled=configuring;
  if(config&&fill){$('davurl').value=config.endpoint;$('davuser').value=config.user;$('davfolder').value=config.sourceFolder}
  showLocation();paintDeletes()
 }
 function showLocation(){
  try{const endpoint=config?.endpoint||normalizeEndpoint($('davurl').value.trim()),folder=normalizeFolder($('davfolder').value,endpoint);$('davlocation').textContent='Книги: '+folderLocation(endpoint,folder)+' (только файлы непосредственно в папке). Данные чтения: '+folderLocation(endpoint,folder)+encodeURIComponent(config?.sourceFolder===folder&&config?.managedJoined?'MangoReader':'Mango Reader')+'/'}
  catch{$('davlocation').textContent='Папка книг относительно адреса WebDAV. Оставьте поле пустым или укажите «.», чтобы использовать текущую папку. Данные чтения хранятся внутри неё. Вложенные папки не сканируются.'}
 }
 $('davfolder').addEventListener('input',showLocation);$('davurl').addEventListener('input',showLocation);
 function requestFor(c,guard){
  const send=async(method,path,bytes,opt,transportScope)=>{
   if(!guard())throw Error('Синхронизация отменена');
   let payload=bytes?bytesTo64(bytes):null,r;
   if(c.stored){r=await invoke('reader_dav_stored',{expectedEndpoint:c.endpoint,expectedUser:c.user,path,method,payload,etag:opt.etag??null,immutable:!!opt.immutable,sourceFolder:c.sourceFolder,scope:transportScope,maxBytes:opt.maxBytes??null,confirmDelete:opt.confirmDelete===true})}
   else{let password=c.secret||sessionSecret;if(!password)throw Error('Синхронизация не настроена');r=await invoke('reader_dav',{endpoint:c.endpoint,user:c.user,password,path,method,payload,etag:opt.etag??null,immutable:!!opt.immutable,sourceFolder:c.sourceFolder,scope:transportScope,maxBytes:opt.maxBytes??null,confirmDelete:opt.confirmDelete===true})}
   if(!guard())throw Error('Синхронизация отменена');
   return {...r,body:base64ToBytes(r.body)}

  };
  return async(method,path,bytes,opt={})=>{
   if(!guard())throw Error('Синхронизация отменена');
   if(opt.scope&&opt.scope!=='canonical')throw Error('Внешняя область отключена.');
   if(path==='source-list'||path.startsWith('source/'))return send(method,path,bytes,opt,null);
   // Probe only these two exact children. Never form a URL from a response
   // href, fall back on 403/timeout, or create a sibling on a failed probe.
   if(c.managedJoined===undefined){
    const pending=c.managedProbe??=(async()=>{
     const preferred=await send('PROPFIND','',null,{},null);
     if(preferred.status===207)return false;
     check(preferred,[404],'проверка папки Mango Reader');
     const older=await send('PROPFIND','',null,{},'selected-joined');
     check(older,[207,404],'проверка папки MangoReader');
     return older.status===207;
    })();
    try{const joined=await pending;if(!guard())throw Error('Синхронизация отменена');c.managedJoined=joined}
    finally{if(c.managedProbe===pending)delete c.managedProbe}
   }
   return send(method,path,bytes,opt,c.managedJoined?'selected-joined':null)
  }
 }
 function deletionFinished(p,result){finishedDeletes.set(p.nonce,result);while(finishedDeletes.size>50)finishedDeletes.delete(finishedDeletes.keys().next().value);paintDeletes();void Promise.resolve(refresh()).catch(()=>{})}
 async function run(c,guard,{forceSources=false}={}){
  const rq=requestFor(c,guard),opts={request:rq,store:c.store||store,config:c,guard,onChange:paintDeletes,onDone:deletionFinished};
  let before=await processConfirmedDeletes({...opts,phase:'source'});
  const result=await syncLibrary({request:rq,store:c.store||store,device:c.device,canMerge,guard,importSource,sourceFolder:c.sourceFolder,sourceScope:c.sourceScope,legacyScopes:[],forceSources,onStatus:message=>setStatus('busy',message)});
  const outstanding=readDeletes(c);result.errors.push(...before.errors);
  if(outstanding.length){const blocked=outstanding.filter(p=>p.stage==='blocked').length;result.warnings.push('Ожидающих удалений: '+outstanding.length+(blocked?' (требуют проверки: '+blocked+')':'')+'.');if(outstanding.some(p=>p.stage!=='blocked'&&p.scopeKey===c.sourceScopeKey)&&result.sources.resolved!==false)result.pending=true}
  if(guard()){await refresh();paintDeletes()}return result
 }
 async function pull(c,id,guard){return pullLatest({request:requestFor(c,guard),store:c.store||store,id,guard,canMerge,legacyScopes:[]})}
 // Per-book status is separate from the catalog status and uses explicit ACKs.
 let reading=false,focusBook=null,pullEpoch=0,pullActive=null,positionState='idle',positionKind='idle',retryPosition=null,positionEventSeq=0;const positionEvents=new Map();
 const positionNotice=attachPositionStatus({retry:()=>retryPosition?.()});
 const networkState=e=>globalThis.navigator?.onLine===false||/offline|нет соединения|не удалось подключиться|соединение.*прервалось|сервер не ответил|network|DNS|timeout|timed out/i.test(String(e?.message||e||''))?'offline':'error';
 const sameFocus=id=>!focusBook||id===focusBook;
 function showPosition(id,state,{quiet=false,detail='',persistent=false,retry=null,retryable=!!retry,kind='pull'}={}){
  if(id&&!sameFocus(id))return;
  if(id)focusBook=id;
  const wasPersistent=['pending','offline','error'].includes(positionState);
  // Match the view's quiet rules. A hidden background "pushing" must never
  // silently erase the visible failed-pull Retry action.
  if(quiet&&(['pulling','pushing'].includes(state)||(state==='pending'&&!persistent&&!wasPersistent)))return;
  if(quiet&&['saved','updated','current','checked'].includes(state)){
   if(wasPersistent&&positionKind===kind){positionNotice.clear();positionState='idle';positionKind='idle';retryPosition=null}
   return
  }
  if(quiet&&wasPersistent&&positionKind==='pull'&&kind==='push')return;
  positionState=state;positionKind=kind;retryPosition=retryable?retry:null;
  // Do not leak address/credential/URL strings into the toast. Native errors
  // are already sanitized, but a generic status is sufficient.
  detail=String(detail||'').replace(/https?:\/\/\S+/gi,'сервер Nextcloud').slice(0,200);
  positionNotice.set(state,{quiet,detail,persistent,retryable})
 }
 function cancelPull(){
  pullEpoch++;
  if(pullActive){clearTimeout(pullActive.timer);pullActive=null}
 }
 function deferPosition(id){
  if(sameFocus(id))showPosition(id,'newer',{detail:'Есть другое место чтения. Откройте книгу заново, чтобы сверить его.'})
 }
 async function beforeOpen(id,opts={}){
  if(typeof opts==='number')opts={waitMs:opts};
  const c=config;if(!c||!HEX.test(id||''))return {state:'unconfigured'};
  cancelPull();focusBook=id;
  const epoch=pullEpoch,startedAt=Date.now(),wait=Math.max(0,Math.min(12000,Number(opts.waitMs??2500))),late=Math.max(wait,Math.min(12000,Number(opts.lateMs??8000))),initialDeadline=startedAt+wait,deadline=startedAt+late;
  const same=()=>config===c&&pullEpoch===epoch&&(!opts.guard||opts.guard());
  const guard=()=>same()&&Date.now()<deadline;
  const retry=()=>{if(config!==c||focusBook!==id)return;if(isActive(id)&&typeof opts.onRetry==='function')return opts.onRetry();return beforeOpen(id,{...opts,waitMs:0})};
  showPosition(id,'pulling');
  // Visible reader may open from durable local data after the short budget.
  // Keep the original GET alive for a longer bounded late application.
  pullActive={id,epoch,timer:setTimeout(()=>{
   if(same()){showPosition(id,networkState('timeout'),{detail:'Сервер не ответил вовремя. Место чтения сохранено на устройстве.',persistent:true,retry});cancelPull()}
  },Math.max(0,deadline-Date.now()))};
  const st=c.store||store,rq=requestFor(c,guard),base={request:rq,store:st,id,guard,cacheScope:c.accountKey};
  const outcome=(state,extra={})=>({state,...extra});
  function reportApplied(r){
   if(!same())return outcome('deferred');
   const state=!r?.found||['changed','active','lifecycle','missing','cancelled'].includes(r.reason)?'deferred':r.merged?'updated':'current';
   if(state==='deferred')deferPosition(id);else showPosition(id,state);
   return outcome(state,{record:r?.record})
  }
  async function applyCandidate(projection){
   if(!guard())return outcome('pending');
   if(Date.now()<initialDeadline&&canMerge(id)){
    const r=await applyPositionProjection({store:st,id,projection,guard,canMerge});
    return reportApplied(r)
   }
   if(typeof opts.onLate!=='function'){deferPosition(id);return outcome('deferred')}
   // The app decides if the exact opening/session and visible reading
   // baseline remain unchanged. The transaction repeats this guard and
   // position-token comparison, preventing a late jump after user input.
   let applied=false,result;
   const apply=async({guard:localGuard=()=>true,baselineToken}={})=>{
    if(!guard()||!localGuard())return outcome('deferred');
    const r=await applyPositionProjection({store:st,id,projection,guard:()=>guard()&&localGuard(),canMerge:()=>guard()&&localGuard(),baselineToken});
    if(!guard()||!localGuard())return outcome('deferred');
    applied=!!r?.found&&!['changed','active','lifecycle','missing','cancelled'].includes(r.reason);
    result=outcome(applied?(r.merged?'updated':'current'):'deferred',{record:r?.record});return result
   };
   await opts.onLate({projection,apply});
   if((!applied||positionState==='newer')&&same()){deferPosition(id);return outcome('deferred')}
   if(result&&same())showPosition(id,result.state);
   return result||outcome('deferred')
  }
  const job=Promise.resolve().then(async()=>{
   try{
    // One uncached GET for the known position. A cache is for CAS writes only.
    const r=await pullPosition({...base,deferApply:true});
    if(!guard())return outcome('pending');
    if(r?.found&&r.projection)return await applyCandidate(r.projection);
    // Compatibility for devices written before the dedicated channel.
    // The full library lane stays paused; read metadata only, never blobs.
    const legacy=await pullLatest({request:rq,store:st,id,guard,canMerge:()=>true,legacyScopes:[],deferApply:true});
    if(!guard())return outcome('pending');
    if(legacy?.errors?.length&&!legacy?.found)throw Error('Не удалось проверить прежние снимки места чтения.');
    if(!legacy?.found){showPosition(id,'checked');return outcome('checked')}
    const record=legacy.record;
    if(Date.now()<initialDeadline&&canMerge(id)){
     const prior=await st.get(id);if(!guard()||!canMerge(id))return outcome('deferred');
     const saved=await st.put(record);if(!guard())return outcome('pending');
     const now=saved||await st.get(id),changed=positionToken(prior)!==positionToken(now);
     showPosition(id,legacy.errors?.length?'error':changed?'updated':'current',legacy.errors?.length?{detail:'Не все прежние снимки удалось проверить.',persistent:true,retry}:{});
     return outcome(changed?'updated':'current',{record:now})
    }
    if(record?.deletedAt){deferPosition(id);return outcome('deferred')}
    return await applyCandidate(positionProjection(record))
   }catch(e){
    if(same()){
     const state=networkState(e);showPosition(id,state,{detail:String(e?.message||e||'Не удалось проверить место чтения.'),persistent:true,retry});return outcome(state)
    }
    return outcome('pending')
   }finally{
    if(pullActive?.epoch===epoch){clearTimeout(pullActive.timer);pullActive=null}
   }
  });
  let alarm;
  try{
   if(wait===0){void job;return outcome('pending')}
   const first=await Promise.race([job,new Promise(resolve=>{alarm=setTimeout(()=>resolve(outcome('pending')),Math.max(0,initialDeadline-Date.now()))})]);
   return first
  }finally{clearTimeout(alarm)}
 }
 const positionKey=c=>'readerPositionPending:'+c.accountKey+':'+c.device;
 const positionOutbox=createPositionOutbox({
  push:async(c,id,guard)=>{
   const st=c.store||store,m=await st.get(id);
   if(!guard())return {ok:false};
   // Missing records have no server acknowledgement to display.
   if(!m)return {ok:true,skipped:true};
   const r=await pushPosition({request:requestFor(c,guard),store:st,id,guard,cacheScope:c.accountKey});
   if(!guard())return {ok:false};
   if(r?.ok&&r.rev!==positionToken(await st.get(id))&&guard())positionOutbox.changed(id);
   if(r?.reason==='lifecycle'&&guard())controller.resume();
   return r
  },
  readPending:c=>JSON.parse(localStorage.getItem(positionKey(c))||'[]'),
  writePending:(c,ids)=>{const key=positionKey(c);if(ids.length)localStorage.setItem(key,JSON.stringify(ids));else localStorage.removeItem(key)},
  onQueue:(count,{error='',busy=false}={})=>{
   const el=$('davpositionstatus');el.hidden=!count&&!error;
   el.textContent=error?'Место чтения сохранено на устройстве. '+error:count?(busy?'Передача места чтения…':'Ожидает передачи место чтения: '+count+'.'):'';
  },
  onEvent:({id,state,visible,detail='',restored=false})=>{
   const c=config;if(!c)return;
   const seq=++positionEventSeq;positionEvents.set(id,seq);
   // Progress records are still shared account-wide for the same hash,
   // but status of a hidden previous-folder book must not appear on this shelf.
   void Promise.resolve((c.store||store).get(id)).then(m=>{
   if(config!==c||positionEvents.get(id)!==seq||!m||m.deletedAt||m.sourcePresence?.[c.sourceScopeKey]!==true)return;
   if(!sameFocus(id)){
    if(reading||positionOutbox.hasPending(focusBook))return;
    if(state==='saved'||state==='idle')return;
    focusBook=id
   }
   // While the opening pull is unresolved, an unrelated/quiet background
   // push cannot replace its indicator or falsely say the remote position
   // has arrived.
   if(pullActive?.id===id)return;
   if(state==='idle'){if(visible){positionNotice.clear();positionState='idle';positionKind='idle';retryPosition=null}return}
   const persistent=visible||restored||state==='error'||state==='offline';
   const retry=['pending','error','offline'].includes(state)?()=>positionOutbox.flush(id,{waitMs:3500,visible:true}):null;
   showPosition(id,state,{quiet:!visible,persistent,detail,retry,kind:'push'})
   }).catch(()=>{})
  }
 });
 function setReading(value){
  value=!!value;if(reading===value)return;reading=value;controller.setInteractive(value);
  if(!value){
   cancelPull();
   if(positionState==='pulling'){positionNotice.clear();positionState='idle';positionKind='idle';retryPosition=null}
   // A previous book may be waiting in the account outbox while the
   // library is visible. Make that wait actionable without popping a toast.
   const ids=positionOutbox.pendingIds(),c=config;
   if(c&&ids.length&&(positionState==='idle'||!positionOutbox.hasPending(focusBook))){
    void (async()=>{for(const id of ids){
     const m=await (c.store||store).get(id);
     if(config!==c||reading)return;
     if(!m||m.deletedAt||m.sourcePresence?.[c.sourceScopeKey]!==true||!positionOutbox.hasPending(id))continue;
     focusBook=id;showPosition(id,'pending',{persistent:true,kind:'push',retry:()=>positionOutbox.flush(id,{waitMs:3500,visible:true})});break
    }})().catch(()=>{})
   }
  }
 }
 function changed(id){positionOutbox.changed(id);controller.changed()}
 function resume(){positionOutbox.resume();controller.resume()}
 function bookClosed(id,{waitMs=3500}={}){
  cancelPull();focusBook=id;controller.changed();
  return positionOutbox.flush(id,{waitMs,visible:true})
 }
 async function flush({waitMs=3500,bookId}={}){
  controller.changed();
  try{await flushLocal()}catch{return false}
  // Visibility/OS exit should transmit only an unsent local revision.
  // A no-op hide/resume must not invent a write or replace the fresh pull
  // with an unrelated push Retry action.
  const quick=bookId&&positionOutbox.hasPending(bookId)?positionOutbox.flush(bookId,{waitMs,visible:false}):null;
  const full=controller.flush({waitMs});
  return quick?await quick:bookId?true:await full
 }

 async function applySourceScope(c,{persist=true}={}){
  c.sourceScope=folderLocation(c.endpoint,c.sourceFolder);if(!c.sourceScope)throw Error('Некорректная папка книг.');
  c.sourceScopeKey=await digest(enc.encode(c.sourceScope));
  if(persist){c.viewName=activeViewName();saveViewScope(c.sourceScopeKey,c.viewName);lastScopeKey=c.sourceScopeKey;try{localStorage.setItem('readerLastSourceScope',lastScopeKey)}catch{}}
  return c
 }
 function pendingDeletion(id){let p=config?readDeletes(config).find(p=>p.id===id&&p.scopeKey===config.sourceScopeKey):null;return p?{...p,state:p.stage==='blocked'?'conflict':'pending',message:p.error||''}:null}
 async function prepareDeletion(id){
  if(config?.sourceFolder==='.'&&canonicalEndpoint(config.endpoint)===normalizeEndpoint(config.endpoint)&&!nextcloudSubfolder(config.endpoint)&&(decodedPath(config.endpoint).includes('remote.php')||!decodedPath(config.endpoint).length))return {id,canDelete:false,note:'Для безопасного удаления выберите отдельную папку книг, а не корень аккаунта.'};
  if(!HEX.test(id||''))return {canDelete:false,note:'Некорректная книга'};
  if(starting||configuring)return {id,canDelete:false,note:'Дождитесь подключения к Nextcloud.'};
  if(!config){if(lastScopeKey)return {id,canDelete:false,note:'Подключите прежний аккаунт Nextcloud, чтобы удалить книгу также из облака.'};return {id,kind:'local',canDelete:true,links:[],note:'Удалить только локальную книгу.'}}
  let c=config,already=pendingDeletion(id);if(already)return {id,canDelete:false,kind:already.kind,links:already.links,note:already.error||'Удаление уже ожидает завершения. Его можно отменить.'};
  let inventory=await sourceInventory({device:c.device,sourceScope:c.sourceScope,id});
  if(config!==c)return {id,canDelete:false,note:'Аккаунт изменился.'};
  let links=inventory.links||[];const unique=new Map();for(let link of links){let old=unique.get(link.name);if(old&&old.etag!==link.etag)return {id,canDelete:false,note:'Версии копий изменились; повторите синхронизацию.'};unique.set(link.name,link)}links=[...unique.values()];
  if(!inventory.complete||!inventory.resolved)return {id,canDelete:false,note:'Сначала выполните полную синхронизацию папки книг, чтобы безопасно определить все её копии.'};
  if(links.some(l=>!validSourceName(l.name)||!strongDeleteTag(l.etag)))return {id,canDelete:false,note:'Сервер не предоставил безопасную версию файла. Повторите синхронизацию.'};
  let m=c.store.get?await c.store.get(id):(await c.store.all()).find(x=>x.id===id);
  if(!m||m.deletedAt||m.sourcePresence?.[c.sourceScopeKey]!==true||!links.length)return {id,canDelete:false,note:'Книга не подтверждена в выбранной папке. Обновите список файлов.'};
  let plan={version:2,nonce:crypto.randomUUID(),id,accountKey:c.accountKey,scopeKey:c.sourceScopeKey,kind:'cloud',folder:c.sourceScope,links:links.map(l=>({name:l.name,etag:l.etag,size:l.size,state:'pending'})),managedEtag:null,title:m.title||'Книга',canDelete:true,note:'Будут удалены только перечисленные файлы из выбранной папки Nextcloud. Копии и история чтения в других папках сохранятся. При отсутствии сети удаление будет ожидать подключения; его можно отменить до выполнения.',stage:'source'};
  preparedDeletes.set(plan.nonce,structuredClone(plan));while(preparedDeletes.size>20)preparedDeletes.delete(preparedDeletes.keys().next().value);return plan
 }
 async function confirmDeletion(plan){
  const saved=preparedDeletes.get(plan?.nonce),c=config;preparedDeletes.delete(plan?.nonce);
  if(!c||!saved||saved.accountKey!==c.accountKey||saved.scopeKey!==c.sourceScopeKey||saved.id!==plan.id||!saved.canDelete)return {state:'error',message:'Подтверждение устарело. Откройте диалог удаления ещё раз.'};
  try{if(!enqueueDelete(c,saved))return {state:'pending',message:'Удаление уже ожидает завершения.'};paintDeletes();
   await Promise.race([controller.syncNow(),pause(3500)]);
   const done=finishedDeletes.get(saved.nonce);if(done)return done;
   const pending=readDeletes(c).find(p=>p.nonce===saved.nonce);if(!pending)return {state:'deleted',message:'Файлы удалены из выбранной папки Nextcloud. Копии в других папках и история сохранены.'};
   if(pending.stage==='blocked')return {state:'conflict',message:pending.error||'Не удалось безопасно удалить файл.'};
   return {state:'pending',message:pending.stage==='presence'?'Исходники удалены; обновление выбранной папки ещё выполняется.':'Удаление подтверждено и ожидает подключения. Его можно отменить.'}
  }catch(e){return {state:'error',message:'Не удалось сохранить подтверждение удаления: '+asDeleteMessage(e)}}
 }
 async function cancelDeletion(id,nonce=null){
  const c=config,p=c&&(nonce?readDeletes(c).find(p=>p.nonce===nonce&&p.id===id):pendingDeletion(id));if(!p)return {ok:false,state:'error',message:'Ожидающее удаление не найдено.'};
  if(activeDeletionPlans.has(p.nonce))return {ok:false,state:'error',message:'Сейчас выполняется запрос удаления. Дождитесь ответа и отмените оставшиеся действия.'};
  try{updateDelete(c,p,true);paintDeletes();await refresh();return {ok:true,state:'cancelled',message:p.links.some(l=>l.state==='done')||['cleanup','presence'].includes(p.stage)?'Оставшиеся действия отменены. Уже удалённые файлы не восстановлены.':'Ожидающее удаление отменено.'}}
  catch(e){return {ok:false,state:'error',message:asDeleteMessage(e)}}
 }
 function paintDeletes(){
  const host=$('davdeletions');if(!host)return;host.replaceChildren();let list=config?readDeletes(config):[];host.hidden=list.length===0;
  if(!list.length)return;const title=document.createElement('b');title.textContent='Ожидающие удаления';host.append(title);
  for(let p of list){let row=document.createElement('p'),label=document.createElement('span'),cancel=document.createElement('button');label.textContent=(p.title||'Книга')+' — '+(p.scopeKey!==config.sourceScopeKey?'другая папка, выполнение приостановлено':p.error||'ожидает завершения');cancel.textContent='Отменить';cancel.onclick=async()=>{let r=await cancelDeletion(p.id,p.nonce);setStatus(r.ok?'idle':'error',r.message)};row.append(label,cancel);host.append(row)}
 }
  const controller=createSyncController({run,pull,onState:(state,message)=>{if(state==='success'&&config){try{localStorage.setItem('readerDavLastSuccess:'+config.device,String(Date.now()))}catch{}}setStatus(state,message)},onPending:(c,pending)=>{try{localStorage.setItem('readerDavPending:'+c.device,pending?'1':'0')}catch{}}});
 async function prepare(c){
  const credentialAccount=await accountIdentity(c.endpoint,c.user);const legacyKey=await digest(enc.encode(normalizeEndpoint(c.endpoint)+'\0'+c.user));
  const knownDevice=localStorage.getItem('readerDavDevice:'+credentialAccount)||localStorage.getItem('readerDavDevice:'+legacyKey);
  c.sourceFolder??=DEVICE.test(knownDevice||'')?storedFolder({...c,device:knownDevice}):defaultFolder(c.endpoint);
  await applySourceScope(c,{persist:false});preparingScopeKey=c.sourceScopeKey;
  try{
   // Use intended selected scope even during account-profile repaint. Avoid
   // transient exposure of any old or managed-only library records.
   c.accountKey=await digest(enc.encode('folder-store-v1\0'+c.user+'\0'+c.sourceScope));
   c.store=await profile(c.accountKey,{folderScoped:true})||store;
   c.device=await accountDevice(c.endpoint,c.user);await applySourceScope(c);await refresh();
   return c
  }finally{preparingScopeKey=null}
 }
 function activate(c,immediate=true){if(config&&config!==c)clearPositionCache(config.store||store);cancelPull();positionEvents.clear();focusBook=null;positionNotice.clear();positionState='idle';positionKind='idle';retryPosition=null;config=c;controller.adopt(c,{immediate});positionOutbox.adopt(c);paint();void Promise.resolve(refresh()).catch(()=>{})}
 async function start(){
  if(started)return;started=true;starting=true;if(!native()){starting=false;paint();return}
  try{const info=await invoke('reader_vault_status');secure=!!info.available;
   if(info.configured&&info.endpoint&&info.user){let c={endpoint:normalizeEndpoint(info.endpoint),user:info.user,stored:true};await prepare(c);activate(c)}
   else if(!secure){setStatus('error','Защищённое хранилище недоступно. Возможна синхронизация только в текущем сеансе.')}
   else{
    // A verified absence of saved credentials (not an offline/failed read)
    // is an explicit local mode, including migrations from a disconnected v0.1.16.
    saveViewScope(null);void Promise.resolve(refresh()).catch(()=>{})
   }
  }catch{secure=false;setStatus('error','Защищённое хранилище недоступно. Возможна синхронизация только в текущем сеансе.')}
  starting=false;paint()
 }
 function fitDialog(){const v=window.visualViewport;dialog.style.setProperty('--dav-vh',Math.round(v?.height||innerHeight)+'px');dialog.style.setProperty('--dav-top',Math.round(v?.offsetTop||0)+'px')}
 window.visualViewport?.addEventListener('resize',()=>{if(dialog.open)fitDialog()});window.visualViewport?.addEventListener('scroll',()=>{if(dialog.open)fitDialog()});window.addEventListener('resize',()=>{if(dialog.open)fitDialog()});
 btn.onclick=()=>{let m=document.querySelector('.headmore');if(m)m.open=false;paint();fitDialog();dialog.showModal();dialog.querySelector('.dav-body').scrollTop=0};$('davclose').onclick=()=>{if(!configuring){$('davpass').value='';dialog.close()}};
 dialog.addEventListener('cancel',e=>{if(configuring)e.preventDefault();else $('davpass').value=''});
 async function probeAddress(endpoint){
  // On Android this explicitly checks the same Rust HTTPS path and, only if DNS points
  // to a local network, can request the Android 17 LAN permission through the system.
  let r=await invoke('reader_dav_probe',{endpoint,askLocal:true});
  if(!r?.ok)throw Error(r?.message||'Проверка соединения не завершена.');
  return r
 }
 $('davcheck').onclick=async()=>{
  if(configuring)return;if(!native()){setStatus('error','Проверка доступна только в установленном приложении.');return}
  let endpoint;try{endpoint=normalizeEndpoint(config?.endpoint||$('davurl').value.trim())}catch{setStatus('error','Укажите HTTPS-адрес WebDAV.');return}
  configuring=true;paint(false);setStatus('busy','Проверяем HTTPS-адрес…');
  try{const r=await probeAddress(endpoint);setStatus('success',r.message+(r.status===401?' Сервер ожидает пароль приложения.':''))}
  catch(e){setStatus('error',e?.message||String(e))}
  finally{configuring=false;paint(false)}
 };
 $('davstart').onclick=async()=>{
  if(configuring)return;
  if(!native()){setStatus('error','Синхронизация доступна только в установленном приложении.');return}
  if(config){
   configuring=true;paint(false);
   let switched=false;
   try{
    const folder=normalizeFolder($('davfolder').value,config.endpoint);
    // Clear the previous folder's success/error immediately before the
    // asynchronous scope hash and repaint, not after them.
    setStatus('busy',folder!==config.sourceFolder?'Выбираем папку…':'Проверяем HTTPS-адрес…');
    if(folder!==config.sourceFolder){
     const c={...config,sourceFolder:folder,managedProbe:undefined,managedJoined:undefined};
     controller.stop();cancelPull();positionOutbox.adopt(null);const old=config;
     try{await prepare(c)}catch(e){activate(old);throw e}
     // Adopting invalidates every old-scope guard before refreshing. The
     // selected folder is persisted and visible immediately, even offline.
     rememberFolder(c);activate(c,false);switched=true;
     await refresh();
    }
    if(switched){
     // The authenticated endpoint did not change. Don't lock the new shelf
     // behind an anonymous TLS probe (offline / cold mobile TLS can stall).
     setStatus('busy','Папка выбрана. Синхронизация…');positionOutbox.resume();
     void controller.syncNow({forceSources:true});
    }else{
     setStatus('busy','Проверяем HTTPS-адрес…');await probeAddress(config.endpoint);positionOutbox.resume();
     void controller.syncNow({forceSources:true});
    }
   }catch(e){if(switched)controller.changed();setStatus('error',(switched?'Выбрана новая папка. ':'')+(e.message||String(e)))}
   finally{configuring=false;paint(false)}
   return
  }
  let endpoint,user=$('davuser').value.trim(),password=$('davpass').value;
  try{endpoint=normalizeEndpoint($('davurl').value.trim());if(!user||!password)throw Error()}catch{setStatus('error','Укажите HTTPS-адрес, пользователя и пароль приложения.');return}
  configuring=true;setStatus('busy','Проверяем HTTPS-адрес…');paint(false);
  try{
   let folder=normalizeFolder($('davfolder').value,endpoint);await probeAddress(endpoint);setStatus('busy','Подключение…');
   let c={endpoint,user,stored:false,secret:password,sourceFolder:folder};
   // Check authentication before switching away from the offline library.
   check(await requestFor(c,()=>configuring&&!config)('PROPFIND',''),[207,404],'проверка доступа');
   await prepare(c);let result=await run(c,()=>configuring&&!config,{forceSources:true});;
   let stored=false;
   try{await invoke('reader_vault_save',{endpoint,user,password});stored=true;secure=true}catch{secure=false}
   if(stored){delete c.secret;c.stored=true;sessionSecret=''}else{sessionSecret=password;delete c.secret}
   rememberFolder(c);if(!result.errors.length)try{localStorage.setItem('readerDavPending:'+c.device,'0')}catch{};activate(c,!!(result.pending||result.errors.length));setStatus(stored&&!result.errors.length?'success':'error',syncMessage(result)+(stored?'':' Пароль доступен только в текущем сеансе.'));
  }catch(e){setStatus('error','Подключение не завершено: '+(typeof e==='string'?e:e.message||'нет соединения'))}
  finally{password='';$('davpass').value='';configuring=false;paint()}
 };
 async function disconnect(){
   if(configuring)return;
   let old=config;if(!old&&!secure)return;
   controller.stop();if(old)clearPositionCache(old.store||store);cancelPull();positionEvents.clear();positionOutbox.adopt(null);positionNotice.clear();focusBook=null;positionState='idle';positionKind='idle';retryPosition=null;
   try{
    if(old?.stored||!old)await invoke('reader_vault_clear');
    config=null;await profile(null,{localOnly:true});saveViewScope(null);sessionSecret='';$('davurl').value='';$('davuser').value='';$('davpass').value='';$('davfolder').value='';
    setStatus('idle','Синхронизация отключена. Книги не удалены.');void Promise.resolve(refresh()).catch(()=>{});
   }catch{if(old)activate(old,false);setStatus('error','Не удалось удалить данные входа. Попробуйте ещё раз.')}
   paint()
 }
 $('davdisconnect').onclick=disconnect;paint();
 let poll=setInterval(()=>{if(!document.hidden&&controller.configured())resume()},60000);window.addEventListener('pagehide',()=>{clearInterval(poll)},{once:true});
 function showOpenFallback(id,retry){focusBook=id;showPosition(id,navigator.onLine===false?'offline':'error',{detail:'Открыто сохранённое на устройстве место. Проверьте сеть и повторите синхронизацию.',persistent:true,retry})}
 return {start,resume,changed,refreshShelfNow:()=>config&&!configuring&&!document.hidden ? controller.syncNow({forceSources:true}):Promise.resolve(false),flush,bookClosed,beforeOpen,setReading,deferPosition,showOpenFallback,disconnect,configured:controller.configured,sourceScopeKey,pendingDeletion,prepareDeletion,confirmDeletion,cancelDeletion};
}
