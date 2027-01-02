// Explicit '+' only. This durable queue never runs as part of the automatic
// catalog/reading-data synchronization, and never overwrites a remote source.
import {inspectUploadListing,exactUploadPath,sourceUploadLimit,uploadKnownHash,rememberUploadHash,invalidateUploadProofs,rememberUploadProof} from './dav-sources.js';
import {strongDeleteTag} from './cloud-delete.js';
const HEX=/^[a-f0-9]{64}$/,EXT=/\.(epub|fb2|fb2\.zip|pdf|txt|cbz|html|htm)$/i,enc=new TextEncoder(),MAX_JOBS=64,MAX_DEDUP_BYTES=256_000_000;
const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
const keyFor=(c,id)=>c.accountKey+':'+c.sourceScopeKey+':'+id;
const matches=(j,c)=>j&&c&&j.accountKey===c.accountKey&&j.scopeKey===c.sourceScopeKey&&HEX.test(j.id)&&j.key===keyFor(c,j.id);
let dbPromise;
function db(){return dbPromise??=new Promise((resolve,reject)=>{const r=indexedDB.open('mango-reader-source-uploads-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('jobs',{keyPath:'key'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>{dbPromise=null;reject(r.error)};r.onblocked=()=>{dbPromise=null;reject(Error('Очередь книг занята другим окном'))}})}
async function op(write,fn){const d=await db();return new Promise((ok,no)=>{const t=d.transaction('jobs',write?'readwrite':'readonly'),s=t.objectStore('jobs');let r;try{r=fn(s)}catch(e){t.abort();no(e);return}t.oncomplete=()=>ok(r?.result);t.onabort=t.onerror=()=>no(t.error||Error('Не удалось сохранить очередь добавления книг'))})}
export async function uploadJobs(c){if(!c)return [];return (await op(false,s=>s.getAll())).filter(j=>matches(j,c)).sort((a,b)=>a.createdAt-b.createdAt||a.key.localeCompare(b.key))}
export const getUpload=key=>op(false,s=>s.get(key));
export const putUpload=job=>op(true,s=>s.put(job));
export const removeUpload=key=>op(true,s=>s.delete(key));
export async function updateUpload(job){const d=await db();return new Promise((ok,no)=>{const t=d.transaction('jobs','readwrite'),s=t.objectStore('jobs'),r=s.get(job.key);let written=false;r.onsuccess=()=>{if(r.result&&r.result.id===job.id&&r.result.createdAt===job.createdAt){s.put(job);written=true}};t.oncomplete=()=>ok(written);t.onabort=t.onerror=()=>no(t.error||Error('Не удалось обновить очередь книг'))})}
function trimBytes(s,max){let n=0,r='';for(const ch of s){const b=enc.encode(ch).length;if(n+b>max)break;n+=b;r+=ch}return r}
export function sourceUploadName(original,extension,id,suffix=0){
 const canonical='.'+String(extension||'').toLowerCase(),selected=String(original||'').match(EXT)?.[0],ext=selected?.toLowerCase()===canonical?selected:canonical;if(!EXT.test(ext))throw Error('Этот формат нельзя добавить в папку Nextcloud.');
 let stem=String(original||'Книга').normalize('NFC').replace(EXT,'').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').replace(/^[.\s]+|[.\s]+$/g,'')||'Книга';
 // A deterministic hash suffix for collisions means retry cannot overwrite or
 // silently rename an existing different book. Preserve the chosen name first.
 const tag=suffix>0?' ('+id.slice(0,12)+(suffix>1?'-'+suffix:'')+')':'';
 stem=trimBytes(stem,255-enc.encode(tag+ext).length).replace(/[.\s]+$/g,'')||'Книга';return stem+tag+ext
}
export async function enqueueManualUpload(c,file,inspect,{guard=()=>true}={}){
 if(!HEX.test(c?.accountKey||'')||!HEX.test(c?.sourceScopeKey||'')||!guard())throw Error('Подключите папку Nextcloud.');
 if(!file?.size||file.size>128_000_000)throw Error('Нужен непустой файл книги до 128 МБ.');
 // Reject unsupported filenames (except real PDF content detected by reader).
 // Parsing is completed before anything reaches the network or durable queue.
 const id=await sha(await file.arrayBuffer());if(!guard())throw Error('Выбранная папка изменилась. Выберите книгу повторно.');
 const key=keyFor(c,id),old=await getUpload(key);if(old&&matches(old,c))return old;
 const meta=await inspect(file,id);if(!guard())throw Error('Выбранная папка изменилась. Выберите книгу повторно.');
 const ext=String(meta.ext||'').toLowerCase(),name=sourceUploadName(file.name,ext,id);if(file.size>sourceUploadLimit(name))throw Error('Файл превышает лимит формата.');
 if((await uploadJobs(c)).length>=MAX_JOBS)throw Error('Очередь заполнена. Завершите или отмените предыдущие добавления.');
 const job={key,accountKey:c.accountKey,scopeKey:c.sourceScopeKey,id,file:new File([file],name,{type:file.type||'application/octet-stream'}),meta:{...meta,id,fileName:name},name,ext,size:file.size,createdAt:Date.now(),retryAt:0,attempt:0,error:'',checked:[]};
 if(!guard())throw Error('Выбранная папка изменилась. Выберите книгу повторно.');await putUpload(job);return job
}
function verifyResponse(r,c,file){
 if(r.status!==200)throw Error(r.status===404||r.status===412?'Файл изменился во время проверки. Повторите добавление.':'WebDAV HTTP '+r.status+' при сверке книги.');
 if(!exactUploadPath(r,c.sourceScope,file.name)||!r.body||r.body.length!==file.size||!strongDeleteTag(r.etag)||file.etag&&r.etag!==file.etag)throw Error('Не удалось подтвердить версию или путь книги на сервере.');return r
}
const candidateKey=f=>JSON.stringify([f.name,f.etag,f.size]);
export async function transferManualUpload(c,job,{request,guard=()=>true,onPhase=()=>{},allow=()=>true}={}){
 const alive=()=>matches(job,c)&&guard()&&allow();const check=()=>{if(!alive())throw Error('Добавление приостановлено: выбрана другая папка.');};
 const staged=()=>getUpload(job.key);check();if(!await staged())throw Error('Добавление отменено.');
 if(job.file?.size!==job.size||job.size<=0||job.size>sourceUploadLimit(job.name))throw Error('Исходный файл в очереди повреждён.');
 const readListing=async()=>{onPhase('check');check();const r=await request('PROPFIND','source-list');check();const listing=inspectUploadListing(r,c.sourceScope);await invalidateUploadProofs({...c,listing,guard:alive});check();return listing};
 async function verify(file){check();const r=verifyResponse(await request('GET','source/'+encodeURIComponent(file.name),null,{etag:file.etag||undefined,maxBytes:file.size}),c,file);const id=await sha(r.body);check();return {id,file:{...file,etag:r.etag}}}
 async function finish(file,listing,already,proofLinks=[]){
  check();const j=await staged();if(!j||!alive())throw Error('Добавление отменено.');
  // Only fully verified original bytes are authorized as source presence.
  const result=await c.store.addSource({...job.meta,fileName:file.name},new File([job.file],file.name,{type:job.file.type}),c.sourceScopeKey);
  if(result==='deleted')throw Error('Книга была удалена параллельно. Повторите добавление.');
  await rememberUploadHash({...c,file,id:job.id,confirmed:true,listing,guard:alive});if(proofLinks.length)await rememberUploadProof({...c,id:job.id,size:job.size,listing,links:proofLinks,guard:alive});
  if(!alive())throw Error('Выбранная папка изменилась.');await removeUpload(job.key);return {already,name:file.name,id:job.id}
 }
 // Resume checks exact ETags/sizes, whether a prior PUT timed out or a second
 // device already uploaded identical contents. Never hash arbitrary folders.
 let checked=new Map((job.checked||[]).filter(x=>Array.isArray(x)&&x.length===2&&HEX.test(x[1]))),transferred=0;
 for(let race=0;race<4;race++){
  const listing=await readListing(),sameSize=listing.books.filter(x=>x.size===job.size),matches=[];
  for(const candidate of sameSize){
   check();const ck=candidateKey(candidate);let id=checked.get(ck)||await uploadKnownHash({...c,file:candidate});
   if(!id){if(transferred+job.size>MAX_DEDUP_BYTES&&transferred){job.checked=[...checked].slice(-2500);await updateUpload(job);throw Error('Осталась сверка копий. Продолжим автоматически.');}
    const v=await verify(candidate);id=v.id;transferred+=job.size;checked.set(ck,id);job.checked=[...checked].slice(-2500);if(!await updateUpload(job))throw Error('Добавление отменено.');await rememberUploadHash({...c,file:v.file,id,guard:alive});
   }
   if(id===job.id){const head=await request('HEAD','source/'+encodeURIComponent(candidate.name),null,{etag:candidate.etag,maxBytes:candidate.size});check();if(head.status!==200||!exactUploadPath(head,c.sourceScope,candidate.name)||head.etag!==candidate.etag||head.contentLength!=null&&head.contentLength!==candidate.size)throw Error('Совпадающая книга изменилась на сервере. Повторите проверку.');matches.push(candidate)}
  }
  if(matches.length)return finish(matches[0],listing,true,matches);
  const occupied=new Set([...listing.directNames].map(n=>n.normalize('NFC').toLocaleLowerCase('en-US')));let name;
  for(let n=0;n<100;n++){const proposed=sourceUploadName(job.name,job.ext,job.id,n);if(!occupied.has(proposed.toLocaleLowerCase('en-US'))){name=proposed;break}}
  if(!name)throw Error('Не удалось подобрать свободное имя книги.');
  check();let bytes=new Uint8Array(await job.file.arrayBuffer());if(await sha(bytes)!==job.id)throw Error('Контрольная сумма файла в очереди не совпадает.');check();if(!await staged()||!alive())throw Error('Добавление отменено.');
  onPhase('put');const r=await request('PUT','source/'+encodeURIComponent(name),bytes,{scope:'source-upload',immutable:true,maxBytes:job.size});bytes=null;check();
  if(r.status===412||r.status===409)continue; // a simultaneous create; list again, never overwrite
  if(![200,201,204].includes(r.status))throw Error('WebDAV HTTP '+r.status+' при добавлении книги.');
  onPhase('verify');const f={name,size:job.size,etag:strongDeleteTag(r.etag)?r.etag:undefined},v=await verify(f);if(v.id!==job.id)throw Error('Контрольная сумма книги на сервере не совпадает. Повторите проверку.');
  const updated=await readListing(),actual=updated.books.find(x=>x.name===name&&x.size===job.size&&x.etag===v.file.etag);if(!actual)throw Error('Версия загруженной книги изменилась. Повторите проверку.');
  const expected=new Set([...sameSize,actual].map(candidateKey)),current=updated.books.filter(x=>x.size===job.size);const proof=current.length===expected.size&&current.every(x=>expected.has(candidateKey(x)))?[actual]:[];return finish(actual,updated,false,proof)
 }
 throw Error('Имя книги меняется одновременно на другом устройстве. Повторите добавление.');
}
export function uploadRetryAt(attempt,now=Date.now()){return now+Math.min(300_000,10_000*2**Math.min(5,Math.max(0,attempt-1)))}
