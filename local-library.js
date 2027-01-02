// Account-isolated local library. Files and records are never copied between profiles.
import {mergeBook,restoreRecord} from './sync-merge.js';
import {cacheableGeometry,progressAnchorKey} from './reading-progress.js';
const BASE='mango-reader-v1',REGISTRY='mango-reader-profiles-v1',KEY=/^[a-f0-9]{64}$/;
export function libraryDb(name=BASE){
 if(name!==BASE&&!/^mango-reader-account-[a-f0-9]{64}$/.test(name))return Promise.reject(Error('Некорректный профиль библиотеки'));
 return new Promise((ok,no)=>{const r=indexedDB.open(name,2);r.onupgradeneeded=()=>{let d=r.result;if(!d.objectStoreNames.contains('books'))d.createObjectStore('books',{keyPath:'id'});if(!d.objectStoreNames.contains('files'))d.createObjectStore('files');if(!d.objectStoreNames.contains('fonts'))d.createObjectStore('fonts',{keyPath:'family'})};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('Библиотека открыта в другом окне'))})
}
let registryPromise;
function registry(){return registryPromise??=new Promise((ok,no)=>{const r=indexedDB.open(REGISTRY,1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
function txError(tx,no){tx.onerror=tx.onabort=()=>no(tx.error||Error('Не удалось записать библиотеку'))}
export async function activeLibraryName(){
 const d=await registry(),stored=await localOp(d,'state',s=>s.get('active'));return typeof stored==='string'&&(stored===BASE||/^mango-reader-account-[a-f0-9]{64}$/.test(stored))?stored:BASE
}
// The permanent owner marker is kept in an independent IDB registry, not merely
// localStorage: clearing browser preferences must not reassign the legacy library.
function historicalAccounts(){try{return Object.keys(localStorage).map(k=>/^readerDavDevice:([a-f0-9]{64})$/.exec(k)?.[1]).filter(Boolean)}catch{return []}}
export async function profileName(key,{legacyKey,existing=false,folderScoped=false,localOnly=false}={}){
 if(localOnly)return BASE;
 if(folderScoped&&KEY.test(key||''))return 'mango-reader-account-'+key;
 if(!KEY.test(key||''))throw Error('Некорректный ключ аккаунта');
 // Before the new device key is recorded, capture old account fingerprints.
 // When an old version was already disconnected, a new unrelated account must
 // not claim and upload the legacy database. Multiple historical owners without
 // a persisted binding are ambiguous: retain the old DB, isolate the new account.
 const observed=historicalAccounts(),d=await registry();
 return new Promise((ok,no)=>{const tx=d.transaction('state','readwrite'),s=tx.objectStore('state'),r=s.get('owner'),h=s.get('legacyCandidates');let name;
 h.onsuccess=()=>{let owner=r.result,history=h.result;
  if(!Array.isArray(history)){history=[...new Set(observed)];s.put(history,'legacyCandidates')}
  const matched=history.includes(key)||(KEY.test(legacyKey||'')&&history.includes(legacyKey));
  if(!owner&&(!history.length||(matched&&(history.length===1||existing)))){s.put(key,'owner');owner=key}
  name=owner===key?BASE:'mango-reader-account-'+key;
 };
 tx.oncomplete=()=>ok(name);txError(tx,no)})
}
// Mark active only after the actual database opened successfully.
export async function activateLibraryName(name){
 const d=await registry();await localOp(d,'state',s=>s.put(name,'active'),true);
 // Mirror is informational/testable; the IDB registry is authoritative.
 try{localStorage.setItem('readerActiveLibrary',name)}catch{}
}
export function localOp(db,s,fn,write=false){return new Promise((ok,no)=>{let tx=db.transaction(s,write?'readwrite':'readonly'),r=fn(tx.objectStore(s));tx.oncomplete=()=>ok(r.result);txError(tx,no)})}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Optimistic CAS: crypto-rich causal merge runs *outside* the IDB transaction;
// compare previous record inside a readwrite transaction before applying. This
// prevents a remote or other-window write from being lost during async merging.
function cas(db,id,expected,next,file){
 return new Promise((ok,no)=>{const tx=db.transaction(['books','files'],'readwrite'),bs=tx.objectStore('books'),fs=tx.objectStore('files'),r=bs.get(id);let changed=false;
 r.onsuccess=()=>{if(!equal(r.result,expected))return;
  if(next.deletedAt){bs.put(next);fs.delete(id);changed=true;return}
  if(!file){bs.put(next);changed=true;return}
  const priorFile=fs.get(id);priorFile.onsuccess=()=>{
   if(expected?.deletedAt||(!priorFile.result&&!next.addedAt))next.addedAt=Date.now();
   bs.put(next);fs.put(file,id);changed=true;
  };
 };
 tx.oncomplete=()=>ok(changed);txError(tx,no)})
}
function localFlags(next,previous,manual=false){
 // These fields are local interpretation of the selected source. Never accept
 // them from remote metadata or include them in synchronized cleanBook.
 delete next.sourcePresence;delete next.sourceOnly;delete next.addedAt;
 delete next.progressGeometry;delete next.progressMeasurement;
 if(!next.deletedAt){
  const geometry=cacheableGeometry(previous?.progressGeometry);
  if(geometry)next.progressGeometry=geometry;
  if(previous?.progressMeasurement?.key===progressAnchorKey(next))next.progressMeasurement=previous.progressMeasurement;
 }
 // A device-local import timestamp, never copied from remote manifests or inferred for old records.
 if(Number.isSafeInteger(previous?.addedAt)&&previous.addedAt>0)next.addedAt=previous.addedAt;
 if(previous?.sourcePresence&&typeof previous.sourcePresence==='object')next.sourcePresence=structuredClone(previous.sourcePresence);
 if(typeof previous?.sourceOnly==='boolean')next.sourceOnly=previous.sourceOnly;
 if(manual)next.sourceOnly=false;
 return next
}
async function mergePut(db,m,file,{manual=false,measurement=null}={}){
 m=structuredClone(m);
 for(let attempt=0;attempt<24;attempt++){
  const previous=await localOp(db,'books',s=>s.get(m.id));
  const next=localFlags(previous?(await mergeBook(previous,m)).book:m,previous,manual);
  if(!next.deletedAt&&measurement?.key===progressAnchorKey(next)&&Number.isFinite(measurement.value))next.progressMeasurement=measurement;
  if(await cas(db,m.id,previous,next,file))return next
 }
 throw Error('Библиотека одновременно изменена в другом окне. Повторите операцию.')
}
// Patch reads the actual latest record and performs a synchronous mutation inside
// the transaction. Async crypto merge is reserved for mergePut with CAS.
function patch(db,id,mutate){
 return new Promise((ok,no)=>{const tx=db.transaction(['books','files'],'readwrite'),bs=tx.objectStore('books'),fs=tx.objectStore('files'),r=bs.get(id);let next,fail;
 r.onsuccess=()=>{if(!r.result||r.result.deletedAt)return;
  try{next=mutate(r.result);if(!next)return;if(next!==r.result)next=localFlags(next,r.result);bs.put(next);if(next.deletedAt)fs.delete(id)}
  catch(e){fail=e;tx.abort()}};
 tx.oncomplete=()=>ok(next);tx.onabort=()=>no(fail||tx.error||Error('Не удалось записать библиотеку'));tx.onerror=()=>no(fail||tx.error)})
}
// A raw source is authoritative ONLY after the scanner verified the exact hash
// and selected scope. Managed snapshot merge and unscoped repair cannot revive a
// tombstone or alter source membership.
function setPresence(m,present,scopeKey){if(!KEY.test(scopeKey||''))return m;let was=m.sourcePresence&&typeof m.sourcePresence==='object'?m.sourcePresence:{};if(!present&&!Object.hasOwn(was,scopeKey))return m;m.sourcePresence={...was,[scopeKey]:!!present};if(present&&typeof m.sourceOnly!=='boolean')m.sourceOnly=true;return m}
function addSource(db,m,file,scopeKey){return new Promise((ok,no)=>{
 const verified=KEY.test(scopeKey||''),tx=db.transaction(['books','files'],'readwrite'),bs=tx.objectStore('books'),fs=tx.objectStore('files');let result='added',r=bs.get(m.id),fail;
 r.onsuccess=()=>{try{const old=r.result;
  if(old?.deletedAt){
   if(!verified){result='deleted';return}
   // Causally observe this tombstone before restoring. If it retained metadata,
   // preserve it; otherwise use the freshly parsed source record.
   let live=restoreRecord({...m,...old},old);live=localFlags(live,old);const g=cacheableGeometry(m.progressGeometry);if(g)live.progressGeometry=g;setPresence(live,true,scopeKey);live.addedAt=Date.now();bs.put(live);fs.put(file,m.id);result='restored';return
  }
  if(old){
   const geometry=cacheableGeometry(m.progressGeometry);
   if(verified){setPresence(old,true,scopeKey);if(geometry)old.progressGeometry=geometry;bs.put(old)}
   let q=fs.get(m.id);q.onsuccess=()=>{if(q.result){result='duplicate';return}if(!old.addedAt){old.addedAt=Date.now();bs.put(old)}fs.put(file,m.id);result='repaired'};return
  }
  const next=localFlags(structuredClone(m),null),geometry=cacheableGeometry(m.progressGeometry);if(geometry)next.progressGeometry=geometry;if(verified)setPresence(next,true,scopeKey);next.addedAt=Date.now();bs.put(next);fs.put(file,m.id)
 }catch(e){fail=e;tx.abort()}};
 tx.oncomplete=()=>ok(result);tx.onerror=tx.onabort=()=>no(fail||tx.error||Error('Не удалось записать библиотеку'))
})}
function sourcePresence(db,id,present,scopeKey){
 if(!KEY.test(scopeKey||''))return Promise.reject(Error('Некорректная папка источников'));
 return new Promise((ok,no)=>{const tx=db.transaction('books','readwrite'),bs=tx.objectStore('books'),r=bs.get(id);let changed=false;
 r.onsuccess=()=>{const m=r.result;if(!m)return;const old=JSON.stringify([m.sourcePresence||{},m.sourceOnly]),wasVisible=sourceVisible(m,scopeKey);setPresence(m,present,scopeKey);if(old!==JSON.stringify([m.sourcePresence||{},m.sourceOnly])){bs.put(m);changed=present?true:wasVisible&&!sourceVisible(m,scopeKey)}}
 tx.oncomplete=()=>ok(changed);txError(tx,no)})
}
export function sourceVisible(m,scopeKey){
 return !!m&&!m.deletedAt&&(!scopeKey||(KEY.test(scopeKey)&&m.sourcePresence?.[scopeKey]===true))
}
export function storeForDb(db){return {
 all:()=>localOp(db,'books',s=>s.getAll()),get:id=>localOp(db,'books',s=>s.get(id)),file:id=>localOp(db,'files',s=>s.get(id)),fileIds:()=>localOp(db,'files',s=>s.getAllKeys()),
 put:(m,file,options)=>mergePut(db,m,file,options),rememberProgressGeometry:(id,g)=>patch(db,id,m=>{if(cacheableGeometry(g))m.progressGeometry=g;return m}),add:(m,file)=>mergePut(db,m,file),addManual:(m,file)=>mergePut(db,m,file,{manual:true}),addSource:(m,file,scopeKey)=>addSource(db,m,file,scopeKey),setSourcePresence:(id,present,scopeKey)=>sourcePresence(db,id,present,scopeKey),patch:(id,f)=>patch(db,id,f)
}}
