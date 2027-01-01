// Explicit destructive work is limited to the currently selected source folder.
// A verified, user-confirmed plan is persisted before DELETE. Shared managed
// blobs, catalog tombstones and notes are NOT part of a source-folder deletion.
const HEX=/^[a-f0-9]{64}$/,DEVICE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEL_KEY='readerDavDeletes:v1:',BOOK_EXT=/\.(epub|fb2|fb2\.zip|pdf|txt|cbz|html|htm)$/i;
// A strong opaque HTTP ETag, never a weak validator or a reconstructed value.
export const strongDeleteTag=t=>typeof t==='string'&&t.length<=512&&/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(t);
export const validSourceName=n=>typeof n==='string'&&n.length>0&&n.length<=255&&BOOK_EXT.test(n)&&!n.startsWith('.')&&!/[\\/\x00-\x1f\x7f]/.test(n);
const deleteKey=c=>DEL_KEY+c.accountKey;
function validPlan(p,c){
 if(!p||![1,2].includes(p.version)||typeof p.nonce!=='string'||!DEVICE.test(p.nonce)||typeof p.id!=='string'||!HEX.test(p.id)||p.accountKey!==c.accountKey||typeof p.scopeKey!=='string'||!HEX.test(p.scopeKey)||!Array.isArray(p.links)||p.links.length>2500||p.links.length!==new Set(p.links.map(l=>l?.name)).size||!p.links.every(l=>l&&validSourceName(l.name)&&strongDeleteTag(l.etag)&&['pending','done'].includes(l.state))||!['cloud','managed'].includes(p.kind)||!Number.isFinite(p.confirmedAt))return false;
 if(p.version===1)return (!p.managedEtag||strongDeleteTag(p.managedEtag))&&['source','tombstone','cleanup','blocked'].includes(p.stage);
 // A migrated managed-only plan can only be blocked for explicit review.
 if(p.kind==='managed')return p.stage==='blocked';
 if(p.links.length===0)return p.stage==='blocked';
 return ['source','presence','blocked'].includes(p.stage)&&(!p.managedEtag)&&(p.stage!=='presence'||p.links.every(l=>l.state==='done'));
}
export function readDeletes(c){
 if(!c||!HEX.test(c.accountKey||''))return [];
 try{let x=JSON.parse(localStorage.getItem(deleteKey(c))||'[]');if(!Array.isArray(x))return [];return x.filter(p=>validPlan(p,c))}catch{return []}
}
function saveDeletes(c,items){
 if(!c||!HEX.test(c.accountKey||''))throw Error('Не настроен аккаунт удаления');
 let data=JSON.stringify(items);if(data.length>1_000_000)throw Error('Слишком много ожидающих операций удаления');
 // If the queue is not durably saved, no destructive network action may start.
 localStorage.setItem(deleteKey(c),data);if(localStorage.getItem(deleteKey(c))!==data)throw Error('Не удалось сохранить подтверждение удаления')
}
export const activeDeletionPlans=new Set();
export function enqueueDelete(c,p){
 if(!c||!p||p.accountKey!==c.accountKey||p.scopeKey!==c.sourceScopeKey||!p.canDelete)throw Error('Подтверждение устарело');
 if(p.kind!=='cloud')throw Error('В выбранной папке нет подтверждённых исходных файлов. Управляемая копия не удаляется.');
 const list=readDeletes(c);if(list.some(x=>x.id===p.id&&x.scopeKey===p.scopeKey))return false;
 if(list.some(x=>x.nonce===p.nonce))throw Error('Подтверждение уже использовано');
 p=structuredClone(p);p.version=2;p.confirmedAt=Date.now();delete p.managedEtag;
 if(!validPlan(p,c)||!p.links.length||p.stage!=='source'||p.links.some(l=>l.state!=='pending'))throw Error('Непроверенный план удаления');
 list.push(p);saveDeletes(c,list);return true
}
export function updateDelete(c,plan,remove=false){
 let list=readDeletes(c),i=list.findIndex(p=>p.nonce===plan.nonce);if(i<0)return false;
 if(remove)list.splice(i,1);
 else{if(!validPlan(plan,c))throw Error('Непроверенный план удаления');list[i]=structuredClone(plan)}
 saveDeletes(c,list);return true
}
export const asDeleteMessage=e=>String(e?.message||e||'Ошибка связи').slice(0,200);
const missingResult=(plan,note)=>({state:'conflict',message:note,plan});
function scopeGuard(config,plan,guard){return guard()&&config.accountKey===plan.accountKey&&config.sourceScopeKey===plan.scopeKey}
function persist(config,p){if(!updateDelete(config,p))throw Error('Удаление отменено')}
function requireActivePlan(config,p,l,guard){
 if(!scopeGuard(config,p,guard))throw Error('Папка источников изменилась');
 const saved=readDeletes(config).find(x=>x.nonce===p.nonce);
 if(!saved||saved.version!==2||saved.id!==p.id||saved.scopeKey!==p.scopeKey||saved.stage!=='source'||!saved.links.some(x=>x.name===l.name&&x.etag===l.etag&&x.state==='pending'))throw Error('Удаление отменено')
}
// Earlier releases stored v1 cloud plans that would tombstone the hash and
// remove its managed blob after deleting source files. A v2 persisted plan is
// deliberately unreadable by the old worker. Never replay that global cleanup.
function migrate(config,p){
 if(p.version!==1)return p;
 const oldStage=p.stage;p={...p,version:2,legacyStage:oldStage};delete p.managedEtag;
 if(p.kind==='managed'){
  p.stage='blocked';p.error='Старый план удаления управляемой копии заблокирован. В этом режиме удаляются только подтверждённые файлы выбранной папки.';
 }else if(!p.links.length||['tombstone','cleanup'].includes(oldStage)&&p.links.some(l=>l.state!=='done')){
  p.stage='blocked';p.error='Старый план не подтверждает завершение удаления всех исходных файлов. Проверьте папку и подтвердите удаление заново.';
 }else if(oldStage==='tombstone'||oldStage==='cleanup'){
  p.stage='presence';p.error='';
 }
 persist(config,p);return p
}
async function localBook(store,id){return store.get?await store.get(id):(await store.all()).find(b=>b.id===id)}
export async function processConfirmedDeletes({request,store,config,guard=()=>true,phase='source',onChange=()=>{},onDone=()=>{}}){
 // A compatibility caller may still invoke cleanup after catalog publication.
 // No network or local destructive action belongs to that phase any more.
 if(phase!=='source')return {errors:[],pending:0};
 let errors=[],pending=0;
 for(let p of readDeletes(config)){
  if(!guard())break;
  if(p.scopeKey!==config.sourceScopeKey){pending++;continue}
  if(activeDeletionPlans.has(p.nonce))continue;
  activeDeletionPlans.add(p.nonce);
  try{
   if(!scopeGuard(config,p,guard))continue;
   const migrating=p.version===1;p=migrate(config,p);
   if(p.stage==='blocked'){pending++;if(migrating){onChange(p);onDone(p,missingResult(p,p.error||'Удаление требует повторного подтверждения.'))}continue}
   if(p.kind!=='cloud')throw Error('Непроверенный план удаления');
   if(p.stage==='source'){
    // Every exact source name and ETag originated from the selected folder's
    // verified inventory. A partial failure never hides the whole hash or
    // removes a different folder's identical content.
    for(let l of p.links){
     if(l.state==='done')continue;
     requireActivePlan(config,p,l,guard);
     const r=await request('DELETE','source/'+encodeURIComponent(l.name),undefined,{etag:l.etag,confirmDelete:true});
     if(!scopeGuard(config,p,guard))throw Error('Папка источников изменилась');
     if([200,204,404].includes(r.status)){l.state='done';p.error='';persist(config,p);continue}
     if([412,403,409,423].includes(r.status)){
      p.stage='blocked';p.error=r.status===412?'Файл изменился или его версию нельзя безопасно подтвердить: '+l.name:'Удаление не выполнено (HTTP '+r.status+'): '+l.name;
      persist(config,p);onChange(p);onDone(p,missingResult(p,p.error+'; синхронизируйте и подтвердите заново.'));break
     }
     throw Error('Удаление ожидает связи (HTTP '+r.status+'): '+l.name)
    }
    if(p.stage==='blocked'){pending++;continue}
    if(p.links.some(l=>l.state!=='done')){pending++;continue}
    p.stage='presence';p.error='';persist(config,p);onChange(p);
   }
   if(p.stage==='presence'){
    if(!scopeGuard(config,p,guard))throw Error('Папка источников изменилась');
    const saved=readDeletes(config).find(x=>x.nonce===p.nonce);
    if(!saved||saved.version!==2||saved.scopeKey!==p.scopeKey||saved.stage!=='presence'||saved.links.some(l=>l.state!=='done'))throw Error('Удаление отменено');
    const m=await localBook(store,p.id);
    if(!scopeGuard(config,p,guard))throw Error('Папка источников изменилась');
    // A prior release may already have published a global tombstone. Do not
    // recreate any metadata from that tombstone; only acknowledge source files
    // confirmed absent. A live shared record stays live and fully intact.
    if(m&&!m.deletedAt){
     if(typeof store.setSourcePresence!=='function')throw Error('Локальное хранилище не поддерживает отметку принадлежности папке');
     await store.setSourcePresence(p.id,false,p.scopeKey);
    }
    if(!scopeGuard(config,p,guard))throw Error('Папка источников изменилась');
    if(!updateDelete(config,p,true))continue;
    onDone(p,{state:'deleted',message:m?.deletedAt?'Подтверждённые исходные файлы удалены из выбранной папки. Прежняя общая отметка удаления не изменена; восстановление и удаление управляемой копии не выполнялись.':'Подтверждённые исходные файлы удалены из выбранной папки Nextcloud. Копии в других папках, заметки и место чтения не удалены.'});
   }
  }catch(e){if(scopeGuard(config,p,guard)){p.error=asDeleteMessage(e);updateDelete(config,p);errors.push('Удаление «'+(p.title||'Книга').slice(0,80)+'»: '+p.error);pending++;onChange(p)}}
  finally{activeDeletionPlans.delete(p.nonce)}
 }
 return {errors,pending}
}
