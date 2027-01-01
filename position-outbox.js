// Tiny causal position channel has its own queue and flights. Large source
// syncs cannot delay a chapter handoff. The local IDB record is the payload;
// the persistent outbox contains only IDs, never a stale copy of an anchor.
const HEX=/^[a-f0-9]{64}$/,MAX_PENDING=20000;
const idOk=id=>typeof id==='string'&&HEX.test(id);
export function createPositionOutbox({push,readPending=()=>[],writePending=()=>{},onQueue=()=>{},onEvent=()=>{},delay=0,retryBase=2000,retryMax=60000,maxBackground=2}){
 let current=null,serial=0;
 function announce(s,id,state,detail={}){if(current===s)onEvent({id,state,visible:s.visible.has(id),...detail})}
 function errorState(e){const msg=String(e?.message||e||'Нет соединения');return globalThis.navigator?.onLine===false||/offline|нет соединения|не удалось подключиться|соединение.*прервалось|сервер не ответил|network|DNS|timeout|timed out/i.test(msg)?'offline':'error'}
 function stopTimer(s){if(s){clearTimeout(s.timer);s.timer=null}}
 function persist(s){
  if(current!==s)return;
  try{writePending(s.binding,[...s.pending.keys()]);s.storageError=false}catch{s.storageError=true}
  onQueue(s.pending.size,{error:s.storageError?'Место чтения сохранено локально; не удалось сохранить очередь обмена.':s.error||'',busy:s.flights.size>0,ids:[...s.pending.keys()]})
 }
 function adopt(binding){
  if(current)stopTimer(current);
  if(!binding){current=null;onQueue(0,{});return}
  let ids=[];try{ids=readPending(binding)||[]}catch{}
  const pending=new Map((Array.isArray(ids)?ids:[]).filter(idOk).slice(0,MAX_PENDING).map(id=>[id,++serial]));
  current={binding,pending,flights:new Map(),retry:new Map(),visible:new Set(),timer:null,error:'',storageError:false};
  persist(current);for(let id of pending.keys()){current.visible.add(id);announce(current,id,'pending',{restored:true})}schedule(current,0)
 }
 function add(s,id){
  if(!idOk(id)||!s||current!==s)return false;
  if(s.pending.size>=MAX_PENDING&&!s.pending.has(id)){s.error='Очередь места чтения слишком велика; изменения сохранены локально.';persist(s);return false}
  s.pending.set(id,++serial);persist(s);return true
 }
 function schedule(s,ms=delay){
  if(!s||current!==s||!s.pending.size)return;
  stopTimer(s);s.timer=setTimeout(()=>{s.timer=null;dispatch(s)},Math.max(0,ms))
 }
 function dispatch(s){
  if(current!==s)return;
  let active=s.flights.size,now=Date.now(),earliest=Infinity;
  for(let id of s.pending.keys()){
   if(s.flights.has(id))continue;
   const due=s.retry.get(id)?.due||0;
   if(due>now){earliest=Math.min(earliest,due);continue}
   if(active>=maxBackground)break;
   active++;launch(s,id)
  }
  if(active<maxBackground&&earliest<Infinity)schedule(s,earliest-Date.now())
 }
 function launch(s,id){
  if(current!==s||!s.pending.has(id))return Promise.resolve(true);
  if(s.flights.has(id))return s.flights.get(id);
  const token=s.pending.get(id),guard=()=>current===s;
  const job=Promise.resolve().then(async()=>{
   try{
    const r=await push(s.binding,id,guard);
    if(!guard())return false;
    if(r?.ok!==true&&r!==true)throw Error(r?.reason==='lifecycle'?'Книга изменена на другом устройстве; ожидается сверка библиотеки.':'Место чтения ещё не передано.');
    // Revision was read from IDB by push(). Newer save while it was in flight
    // must keep its own token and trigger a second request.
    if(s.pending.get(id)===token){
     s.pending.delete(id);
     const state=r?.skipped?'idle':r?.selected==='cloud'?'newer':'saved';
     announce(s,id,state,{ack:r,detail:r?.selected==='cloud'?'В облаке другое место чтения. Откройте книгу заново.':''});
     s.visible.delete(id)
    }
    s.retry.delete(id);s.error='';persist(s);return true
   }catch(e){
    if(guard()){
     const count=(s.retry.get(id)?.count||0)+1;
     const wait=Math.max(e?.retryMs||0,Math.min(retryMax,retryBase*2**Math.min(count-1,8)));
     s.retry.set(id,{count,due:Date.now()+wait});
     s.error=String(e?.message||e||'Нет соединения').slice(0,260);announce(s,id,errorState(e),{detail:s.error});persist(s)
    }return false
   }finally{
    s.flights.delete(id);
    if(guard()){persist(s);schedule(s,0)}
   }
  });
  s.flights.set(id,job);announce(s,id,'pushing');persist(s);return job
 }
 function changed(id){const s=current;if(add(s,id)){
  // Start immediately while the WebView is active. The in-flight token
  // coalesces rapid page turns; don't depend on a timer surviving Android pause.
  if(delay<=0)dispatch(s);else schedule(s)
 }}
 function resume(){const s=current;if(!s)return;for(let r of s.retry.values())r.due=0;schedule(s,0)}
 async function flush(id,{waitMs=3500,visible=true}={}){
  const s=current;if(!s||!idOk(id))return true;
  if(!add(s,id))return false;
  if(visible){s.visible.add(id);announce(s,id,'pushing')}
  // Explicit close goes directly to this book even when another book or the
  // full library has a stalled request. Existing same-book flight is joined,
  // then any newer token is sent immediately.
  if(s.retry.has(id))s.retry.get(id).due=0;
  const deadline=Date.now()+Math.max(0,waitMs);let timer;
  try{
   while(current===s&&s.pending.has(id)){
    const p=launch(s,id); // starts even if waitMs=0
    const left=deadline-Date.now();if(left<=0){if(s.pending.has(id))announce(s,id,'pending');return false}
    const timeout=Symbol();
    let r=await Promise.race([p,new Promise(resolve=>{timer=setTimeout(()=>resolve(timeout),left)})]);clearTimeout(timer);
    if(r===timeout){if(s.pending.has(id))announce(s,id,'pending');return false}
    if(!r)return false
   }
   return current===s&&!s.pending.has(id)
  }finally{clearTimeout(timer)}
 }
 return {adopt,changed,resume,flush,pending:()=>current?.pending.size||0,pendingIds:()=>[...(current?.pending.keys()||[])],hasPending:id=>!!current?.pending.has(id)}
}
