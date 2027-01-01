// Narrow canonical WebDAV channel for the current book's reading position.
// No device-list traversal, catalog/annotation mutation, or user book download.
import {positionProjection,cleanPositionProjection,mergePositionProjections,projectPositionIntoBook,positionToken,projectionToken,describePositionSelection} from './sync-merge.js';
export {positionToken};
const MAX=512*1024,HEX=/^[a-f0-9]{64}$/,TRIES=4,encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const strong=t=>typeof t==='string'&&t.length<=512&&/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(t);
const permittedId=id=>{if(typeof id!=='string'||!HEX.test(id))throw Error('Повреждён идентификатор книги');return id};
function checkGuard(guard){if(!guard())throw Error('Синхронизация отменена')}
function responseError(r,step){throw Error('WebDAV HTTP '+r.status+' ('+step+').')}
function exactBody(body){
 if(!(body instanceof Uint8Array)||body.byteLength===0||body.byteLength>MAX)throw Error('Недопустимый размер снимка места чтения');
 return body;
}
function decodePosition(body,id){
 try{return cleanPositionProjection(JSON.parse(decoder.decode(exactBody(body))),id)}
 catch(e){throw Error('Нельзя прочитать снимок места чтения: '+(e?.message||String(e)).slice(0,200))}
}
function encodePosition(p){
 const bytes=encoder.encode(JSON.stringify(cleanPositionProjection(p)));
 if(bytes.length>MAX)throw Error('Снимок места чтения слишком большой; локальное место сохранено.');
 return bytes;
}
async function requestGuarded(request,guard,method,path,body,opt={}){
 checkGuard(guard);
 const r=await request(method,path,body,{scope:'canonical',maxBytes:MAX,...opt});
 checkGuard(guard);
 if(!r||!Number.isInteger(r.status))throw Error('Некорректный ответ WebDAV');
 return r;
}
// Store instances are tied to the isolated local account DB. An optional
// opaque account discriminator additionally invalidates the bucket on rebinding.
// No passwords, file names or metadata are cached. Cache entries are only proof
// of one validated response/conditional write, NEVER a substitute for CAS.
const caches=new WeakMap(),MAX_CACHE_RECORDS=32,MAX_CACHE_BYTES=4*1024*1024,MAX_CACHE_AGE=10*60*1000;
function cacheBucket(store,scope){
 if(!store||typeof store!=='object'&&typeof store!=='function')return null;
 const key=scope??null;let bucket=caches.get(store);
 if(!bucket||bucket.scope!==key){bucket={store,scope:key,entries:new Map(),bytes:0,seq:0};caches.set(store,bucket)}
 return bucket;
}
function currentBucket(bucket){return !!bucket&&caches.get(bucket.store)===bucket}
function forget(bucket,id,expected=null){
 if(!currentBucket(bucket))return;
 const old=bucket.entries.get(id);if(!old||expected&&old!==expected)return;
 bucket.entries.delete(id);bucket.bytes-=old.bytes;
}
export function clearPositionCache(store,id=null){
 const bucket=caches.get(store);if(!bucket)return;
 if(id===null)caches.delete(store);else forget(bucket,id)
}
function forgetTicket(bucket,id,ticket){const old=currentBucket(bucket)?bucket.entries.get(id):null;if(old&&old.ticket<=ticket)forget(bucket,id,old)}
function remember(bucket,id,projection,etag,ticket){
 if(!currentBucket(bucket))return;
 const old=bucket.entries.get(id);
 if(old&&old.ticket>ticket)return; // Late request response cannot replace newer evidence.
 if(!strong(etag)){forget(bucket,id,old);return}
 let p,size;
 try{p=cleanPositionProjection(projection,id);size=encodePosition(p).length}catch{forget(bucket,id,old);return}
 if(old)forget(bucket,id,old);
 const entry={etag,projection:structuredClone(p),bytes:size,ticket,at:Date.now()};
 bucket.entries.set(id,entry);bucket.bytes+=size;
 while(bucket.entries.size>MAX_CACHE_RECORDS||bucket.bytes>MAX_CACHE_BYTES){const first=bucket.entries.keys().next().value;forget(bucket,first)}
}
function peek(bucket,id,local){
 if(!currentBucket(bucket))return null;
 const e=bucket.entries.get(id);if(!e)return null;
 // Lifecycles may change through a catalog sync while the position outbox is
 // running. Do not rely on cached compatibility across deletion/restoration.
 if(Date.now()-e.at>MAX_CACHE_AGE||Date.now()<e.at||local.deletedAt||e.projection.deletedAt||local.restoredAt!==e.projection.restoredAt||JSON.stringify(local.lifeRev)!==JSON.stringify(e.projection.lifeRev)){
  forget(bucket,id,e);return null;
 }
 return e;
}
const nextTicket=bucket=>bucket?++bucket.seq:0;
async function fetchPosition(request,id,guard,bucket){
 const path='positions/'+id+'.json',ticket=nextTicket(bucket);
 try{
  const r=await requestGuarded(request,guard,'GET',path);
  if(r.status===404){forgetTicket(bucket,id,ticket);return {found:false,path}}
  if(r.status!==200)responseError(r,'место чтения');
  const projection=decodePosition(r.body,id);
  remember(bucket,id,projection,r.etag,ticket);
  return {found:true,path,etag:r.etag,projection};
 }catch(e){forgetTicket(bucket,id,ticket);throw e}
}
async function existingRecord(store,id){
 if(typeof store?.get!=='function')throw Error('Локальное хранилище места чтения недоступно');
 const m=await store.get(id);
 if(m&&m.id!==id)throw Error('Недопустимая локальная запись места чтения');
 return m||null;
}
function ack(ok,rev,reason,extra={}){return {ok,rev,positionRev:rev,...(reason?{reason}:{}),...extra}}
function confirmed(local,server,rev,written){
 const p=cleanPositionProjection(server,local.id),selection=describePositionSelection(local,p);
 return ack(true,rev,null,{written,represented:true,projection:structuredClone(p),...selection})
}
export async function applyPositionProjection({store,id,projection,guard=()=>true,canMerge=()=>true,baselineToken=undefined}){
 permittedId(id);checkGuard(guard);
 const remote=cleanPositionProjection(projection,id),current=await existingRecord(store,id);
 if(!current||current.deletedAt)return {found:false,merged:false,reason:'missing'};
 checkGuard(guard);
 if(baselineToken!==undefined&&positionToken(current)!==baselineToken)return {found:true,merged:false,reason:'changed'};
 const test=projectPositionIntoBook(current,remote);
 if(!test.compatible)return {found:false,merged:false,reason:'lifecycle'};
 if(!canMerge(id))return {found:true,merged:false,reason:'active'};
 if(!test.changed)return {found:true,merged:false,record:current};
 if(typeof store.patch!=='function')throw Error('Локальное хранилище не поддерживает атомарное обновление места чтения');
 let merged=false,compatible=true,active=false,changed=false;
 const record=await store.patch(id,actual=>{
  // The actual IDB transaction must still belong to this session/account and
  // be free of any reading intent. Caller guard/canMerge can change at any time.
  if(!guard()||!canMerge(id)){active=true;return}
  if(!actual||actual.deletedAt){compatible=false;return}
  if(baselineToken!==undefined&&positionToken(actual)!==baselineToken){changed=true;return}
  const result=projectPositionIntoBook(actual,remote);
  compatible=result.compatible;
  if(!result.changed)return;
  merged=true;return result.book;
 });
 checkGuard(guard);
 let latest=record;
 if(!merged&&!active&&!changed&&compatible){
  latest=await existingRecord(store,id);checkGuard(guard);
  if(!latest||latest.deletedAt)compatible=false;
  else if(baselineToken!==undefined&&positionToken(latest)!==baselineToken)changed=true;
  else compatible=projectPositionIntoBook(latest,remote).compatible;
 }
 return {found:compatible,merged,...(compatible&&latest&&!changed?{record:latest}:{}),...(!compatible?{reason:'lifecycle'}:changed?{reason:'changed'}:active?{reason:'active'}:{})};
}
export async function pullPosition({request,store,id,guard=()=>true,canMerge=()=>true,deferApply=false,cacheScope=null}){
 permittedId(id);checkGuard(guard);
 const bucket=cacheBucket(store,cacheScope),first=await existingRecord(store,id);
 if(!first||first.deletedAt){forget(bucket,id);return {found:false,merged:false,reason:'missing'}}
 // Always perform a direct fresh GET on open; cached ETags are only an
 // optimization for outgoing conditional writes, not a reading source.
 const remote=await fetchPosition(request,id,guard,bucket);
 if(!remote.found)return {found:false,merged:false};
 checkGuard(guard);
 const current=await existingRecord(store,id);checkGuard(guard);
 if(!current||current.deletedAt){forget(bucket,id);return {found:false,merged:false,reason:'missing'}}
 const test=projectPositionIntoBook(current,remote.projection);
 if(!test.compatible){forget(bucket,id);return {found:false,merged:false,reason:'lifecycle'}}
 if(deferApply)return {found:true,merged:false,projection:structuredClone(remote.projection),changed:test.changed,...(!canMerge(id)?{reason:'active'}:{})};
 const applied=await applyPositionProjection({store,id,projection:remote.projection,guard,canMerge});
 // Preserve the established pull-result shape for existing callers.
 return {found:applied.found,merged:applied.merged,...(applied.reason?{reason:applied.reason}:{})};
}
export function readPosition(options){return pullPosition({...options,deferApply:true})}
async function ensureCollection(request,guard,path,allowMissingParent=false){
 const r=await requestGuarded(request,guard,'MKCOL',path);
 if(allowMissingParent&&r.status===409)return false;
 if(![200,201,204,405].includes(r.status))responseError(r,'папка места чтения');
 return true;
}
function candidateFor(projection,remote){
 if(!remote.found)return {candidate:projection,remoteSame:false,compatible:true};
 const merged=mergePositionProjections(projection,remote.projection);
 return {candidate:merged.projection,remoteSame:projectionToken(merged.projection)===projectionToken(remote.projection),compatible:merged.leftCurrent};
}
export async function pushPosition({request,store,id,guard=()=>true,cacheScope=null}){
 permittedId(id);const bucket=cacheBucket(store,cacheScope);
 let ensured=false,last=null,forceFresh=false;
 try{
  for(let attempt=0;attempt<TRIES;attempt++){
   checkGuard(guard);
   const local=await existingRecord(store,id);checkGuard(guard);
   if(!local){forget(bucket,id);return ack(false,null,'missing')}
   const projection=positionProjection(local),rev=positionToken(local);last=rev;
   const hit=forceFresh?null:peek(bucket,id,projection);
   let remote=hit?{found:true,path:'positions/'+id+'.json',etag:hit.etag,projection:hit.projection}:await fetchPosition(request,id,guard,bucket);
   let choice=candidateFor(projection,remote);
   // A cached no-op or incompatible lifecycle is not a fresh acknowledgement.
   // Confirm with GET before returning either kind of result.
   if(hit&&(choice.remoteSame||!choice.compatible)){
    remote=await fetchPosition(request,id,guard,bucket);
    choice=candidateFor(projection,remote);
   }
   if(!choice.compatible){forget(bucket,id);return ack(false,rev,'lifecycle',{projection:structuredClone(remote.projection),selected:'cloud',localSelected:false,represented:false})}
   checkGuard(guard);
   if(!remote.found&&!ensured){
    if(!await ensureCollection(request,guard,'positions',true)){
     await ensureCollection(request,guard,'');await ensureCollection(request,guard,'positions')
    }
    ensured=true;
   }
   const latest=await existingRecord(store,id);checkGuard(guard);
   if(!latest){forget(bucket,id);return ack(false,null,'missing')}
   if(positionToken(latest)!==rev)continue;
   if(choice.remoteSame)return confirmed(projection,remote.projection,rev,false);
   if(remote.found&&!strong(remote.etag))throw Error('WebDAV не предоставил сильный ETag для места чтения; изменения сохранены локально.');
   const bytes=encodePosition(choice.candidate),ticket=nextTicket(bucket),prior=currentBucket(bucket)?bucket.entries.get(id):null;
   const sent=await requestGuarded(request,guard,'PUT',remote.path,bytes,remote.found?{etag:remote.etag}:{immutable:true});
   if([200,201,204].includes(sent.status)){
    // A successful conditional PUT is itself validated evidence. The server
    // must supply a strong response tag to optimize the next outgoing write.
    remember(bucket,id,choice.candidate,sent.etag,ticket);
    return confirmed(projection,choice.candidate,rev,true);
   }
   if(sent.status===412||sent.status===409||sent.status===404){
    if(prior)forget(bucket,id,prior);forceFresh=true;if(sent.status!==412)ensured=false;continue
   }
   responseError(sent,'запись места чтения');
  }
  return ack(false,last,'changed');
 }catch(e){forget(bucket,id);throw e}
}
