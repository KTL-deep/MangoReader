import {cleanPdfRects} from './pdf-anchors.js';
// Versioned book merge. The visible v1 fields are projections of the durable v2 registers.
// Vector clocks determine causality; concurrent values have a deterministic tie-breaker.
// Physical device clocks are compatibility hints only, not a proof of causal order.
const HEX=/^[a-f0-9]{64}$/, ACT=/^[A-Za-z0-9_-]{1,80}$/, LEGACY='_legacy';
const MAX_ITEMS=10000,MAX_ACTORS=512,MAX_TIME=8_000_000_000_000_000;
const own=(o,k)=>Object.hasOwn(o,k);
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const canonical=value=>{
 if(value===null||typeof value!=='object')return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(v=>v===undefined?'null':canonical(v)).join(',')+']';
 return '{'+Object.keys(value).filter(k=>value[k]!==undefined).sort(cmp).map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
};
const text=(v,max=1000)=>{if(typeof v!=='string')return '';if(v.length>max)throw Error('Поле синхронизации превышает допустимый размер');return v};
const num=(v,max=100_000_000)=>Number.isFinite(v)?Math.max(0,Math.min(max,Math.floor(v))):undefined;
const decimal=(v,max=1)=>Number.isFinite(v)?Math.max(0,Math.min(max,v)):undefined;
const stamp=v=>num(v,MAX_TIME)||0;
const signed=v=>Number.isFinite(v)?Math.max(-1e8,Math.min(1e8,v)):0;
const bounded=(a,max=MAX_ITEMS)=>{if(a!==undefined&&!Array.isArray(a))return [];if(a?.length>max)throw Error('Снимок слишком большой; локальные изменения сохранены');return a||[]};
const bool=v=>v===true;
const maxIdx=(v,parts)=>parts>0?Math.min(num(v)||0,parts-1):num(v)||0;
const nextStamp=old=>Math.min(MAX_TIME,Math.max(Date.now(),stamp(old)+1));
let actorOverride='',sessionActor='';
export function setRevisionActor(actor){if(actor!==null&&actor!==undefined&&actor!==''&&(!ACT.test(actor)||actor===LEGACY))throw Error('Неверный ID устройства');actorOverride=actor||''}
function actorId(actor){
 if(actor){if(!ACT.test(actor)||actor===LEGACY)throw Error('Неверный ID устройства');return actor}
 if(actorOverride)return actorOverride;
 if(sessionActor)return sessionActor;
 try{const a=globalThis.localStorage?.getItem('readerMergeActor');if(ACT.test(a||'')&&a!==LEGACY)return sessionActor=a}catch{}
 sessionActor='d-'+crypto.randomUUID();
 try{globalThis.localStorage?.setItem('readerMergeActor',sessionActor)}catch{}
 return sessionActor;
}
function clock(raw){
 const v=new Map();
 if(!Array.isArray(raw))throw Error('Повреждён вектор синхронизации');
 if(raw.length>MAX_ACTORS)throw Error('Слишком много участников синхронизации');
 for(const item of raw){
  if(!Array.isArray(item)||item.length!==2||!ACT.test(item[0])||!Number.isSafeInteger(item[1])||item[1]<1||item[1]>MAX_TIME)throw Error('Повреждён вектор синхронизации');
  v.set(item[0],Math.max(v.get(item[0])||0,item[1]));
 }
 return v;
}
const ordered=v=>[...v].sort((a,b)=>cmp(a[0],b[0]));
function joinClock(a,b){const v=new Map(a);for(const [k,n] of b)v.set(k,Math.max(v.get(k)||0,n));if(v.size>MAX_ACTORS)throw Error('Слишком много участников синхронизации');return v}
const dotKey=e=>e.a+':'+e.n;
const compatibilityClock=r=>clock(r.v).get(LEGACY)||0;
function cleanReg(raw,sanitize){
 if(!raw||typeof raw!=='object'||!Array.isArray(raw.e)||!raw.e.length)throw Error('Повреждена ревизия синхронизации');
 const v=clock(raw.v),items=new Map();
 if(raw.e.length>MAX_ACTORS)throw Error('Слишком много одновременных изменений');
 for(const e of raw.e){
  if(!e||!ACT.test(e.a)||!Number.isSafeInteger(e.n)||e.n<1||e.n>(v.get(e.a)||0))throw Error('Повреждена ревизия синхронизации');
  const next={a:e.a,n:e.n,x:sanitize(e.x)},k=dotKey(next),old=items.get(k);
  if(!old||cmp(canonical(old.x),canonical(next.x))<0)items.set(k,next);
 }
 return {v:ordered(v),e:[...items.values()].sort((a,b)=>cmp(dotKey(a),dotKey(b)))};
}
function seed(value,at=0){const n=Math.max(1,stamp(at));return {v:[[LEGACY,n]],e:[{a:LEGACY,n,x:value}]}}
// Standard dotted multi-value register. A context that has already seen a dot
// and no longer retains its event has superseded that event.
function mergeReg(a,b){
 const av=clock(a.v),bv=clock(b.v),v=joinClock(av,bv),am=new Map(a.e.map(e=>[dotKey(e),e])),bm=new Map(b.e.map(e=>[dotKey(e),e])),out=new Map();
 for(const [k,e] of am){const f=bm.get(k);if(f){out.set(k,cmp(canonical(e.x),canonical(f.x))>=0?e:f)}else if((bv.get(e.a)||0)<e.n)out.set(k,e)}
 for(const [k,e] of bm)if(!am.has(k)&&(av.get(e.a)||0)<e.n)out.set(k,e);
 if(!out.size)throw Error('Несогласованный вектор синхронизации');
 return {v:ordered(v),e:[...out.values()].sort((a,b)=>cmp(dotKey(a),dotKey(b)))};
}
function updateReg(reg,value,actor,compatAt=0){
 const a=actorId(actor),v=clock(reg.v),n=(v.get(a)||0)+1;
 if(n>MAX_TIME)throw Error('Исчерпан счётчик ревизий');
 v.set(a,n);if(compatAt)v.set(LEGACY,Math.max(v.get(LEGACY)||0,stamp(compatAt)));
 if(v.size>MAX_ACTORS)throw Error('Слишком много участников синхронизации');
 return {v:ordered(v),e:[{a,n,x:value}]};
}
function choose(reg,removeWins=false){
 // All retained events are concurrent or equivalent. For sets/lifecycle a
 // concurrent deletion is stronger than an addition. Otherwise favor modern
 // events, then a stable writer/counter/value ordering (not wall clocks).
 return reg.e.reduce((best,e)=>{
  if(!best)return e;
  const rank=x=>[removeWins&&x.x?.deleted?1:0,x.a===LEGACY?0:1,x.a,x.n,canonical(x.x)];
  const p=rank(best),q=rank(e);for(let i=0;i<p.length;i++){const c=cmp(p[i],q[i]);if(c)return c<0?e:best}return best;
 },null)
}
function positionValue(m,parts){
 const l=m?.leaf;
 return {idx:maxIdx(m?.idx,parts),y:num(m?.y)||0,anchor:num(m?.anchor)??null,dy:signed(m?.dy),readPct:Math.floor(decimal(m?.readPct,100)||0),
 leaf:l&&typeof l==='object'?{p:num(l.p),c:num(l.c),chapter:Number.isFinite(l.chapter)?maxIdx(l.chapter,parts):undefined,
 r:decimal(l.r),spread:num(l.spread),layout:text(l.layout,500),dy:signed(l.dy)}:null,
 syncPositionAt:own(m||{},'syncPositionAt')?stamp(m.syncPositionAt):((m?.idx>0||m?.readPct>0||l)?stamp(m?.lastRead):0)}
}
function collectionValue(x){return {value:text(x?.value,100),at:stamp(x?.at)}}
function stateValue(x){return {value:['Читаю','Прочитано','Отложено'].includes(x?.value)?x.value:'Читаю',at:stamp(x?.at)}}
function lifeValue(x){const deleted=bool(x?.deleted),at=stamp(x?.at);return {deleted,at,generation:text(x?.generation,120)||'legacy:'+at}}
function lifeOf(m){
 const at=Math.max(stamp(m.deletedAt),stamp(m.restoredAt));
 return m.lifeRev?cleanReg(m.lifeRev,lifeValue):seed(lifeValue({deleted:!!stamp(m.deletedAt),at}),at);
}
function positionOf(m,parts){const x=positionValue(m,parts);return m.positionRev?cleanReg(m.positionRev,v=>positionValue(v,parts)):seed(x,x.syncPositionAt)}
function collectionOf(m){const x=collectionValue({value:m.collection,at:m.syncMetaAt});return m.collectionRev?cleanReg(m.collectionRev,collectionValue):seed(x,x.at)}
function stateOf(m){const x=stateValue({value:m.state,at:m.syncMetaAt});return m.stateRev?cleanReg(m.stateRev,stateValue):seed(x,x.at)}
function tagName(tag){return text(tag,100).normalize('NFC').trim().replace(/\s+/gu,' ')}
function tagKey(tag){return tagName(tag).toLocaleLowerCase('ru')}
function tagValue(x){return {deleted:bool(x?.deleted),label:tagName(x?.label)}}
function cleanBm(q,parts=0){return {idx:maxIdx(q?.idx,parts),p:num(q?.p)||0,c:num(q?.c)||0,y:num(q?.y)||0,label:text(q?.label,100)}}
const bmKey=q=>[q.idx,q.p,q.c||0].join(':');
function bmValue(x,parts){return {deleted:bool(x?.deleted),bookmark:cleanBm(x?.bookmark,parts)}}
function itemMap(raw,legacy,keyOf,sanitize){
 const out=new Map();
 if(raw!==undefined){
  for(const entry of bounded(raw)){
   if(!entry||typeof entry.k!=='string'||entry.k.length>400)throw Error('Повреждён список операций');
   const r=cleanReg(entry.r,sanitize);
   // Derive identity from canonical payload, not from an arbitrary supplied key.
   for(const e of r.e)if(keyOf(e.x)!==entry.k)throw Error('Несовпадение ID операции');
   const old=out.get(entry.k);out.set(entry.k,old?mergeReg(old,r):r);
  }
  // Existing v2 operations are authoritative for their item identities.
  // An old client sent only the visible arrays; its unseen additions remain
  // importable, while its stale copies cannot resurrect existing tombstones.
 }
 for(const v of bounded(legacy)){
  const x=sanitize(v),k=keyOf(x);if(!k||out.has(k))continue;out.set(k,seed(x,0));
 }
 if(out.size>MAX_ITEMS)throw Error('Слишком много операций; локальные изменения сохранены');
 return out;
}
function tagOps(m){
 const legacy=bounded(m.tags).filter(x=>typeof x==='string'&&tagName(x)).map(label=>({deleted:false,label}));
 return itemMap(m.tagOps,legacy,v=>tagKey(v.label),tagValue);
}
function bookmarkOps(m,parts){
 const legacy=bounded(m.bookmarks).filter(x=>x&&typeof x==='object').map(bookmark=>({deleted:false,bookmark}));
 return itemMap(m.bookmarkOps,legacy,v=>bmKey(v.bookmark),x=>bmValue(x,0));
}
const serializeOps=m=>[...m].sort((a,b)=>cmp(a[0],b[0])).map(([k,r])=>({k,r}));
function itemsVisible(m,field){return [...m].sort((a,b)=>cmp(a[0],b[0])).map(([,r])=>choose(r,true).x).filter(v=>!v.deleted).map(v=>v[field])}
function mergeItems(a,b){const r=new Map(a);for(const [k,v] of b)r.set(k,r.has(k)?mergeReg(r.get(k),v):v);if(r.size>MAX_ITEMS)throw Error('Слишком много операций; локальные изменения сохранены');return r}
const parseDot=rev=>{const m=/^v2\.([A-Za-z0-9_-]{1,80})\.([1-9]\d*)$/.exec(rev||'');if(!m)return null;const n=Number(m[2]);return Number.isSafeInteger(n)&&n<=MAX_TIME?{a:m[1],n}:null};
function qClock(raw,rev,parents){
 const dot=parseDot(rev);if(!dot&&!raw)return null;
 if(raw&&(!dot||raw.a!==dot.a||raw.n!==dot.n))throw Error('Повреждена ревизия цитаты');
 const v=raw?clock(raw.v):new Map();
 if(dot)v.set(dot.a,Math.max(v.get(dot.a)||0,dot.n));
 for(const p of parents){const d=parseDot(p);if(d)v.set(d.a,Math.max(v.get(d.a)||0,d.n))}
 if(v.size>MAX_ACTORS)throw Error('Слишком много участников редактирования цитаты');
 return dot?{a:dot.a,n:dot.n,v:ordered(v),owner:raw?.owner&&ACT.test(raw.owner)?raw.owner:''}:null;
}
function cleanQuote(q,parts=0){
 const id=text(q.id,80),lineage=text(q.lineage||q.id,100),rev=text(q.rev||q.id,100);
 const parents=[...new Set(bounded(q.parents).filter(x=>typeof x==='string').map(x=>text(x,100)))];
 const ancestors=[...new Set([...bounded(q.legacyAncestors).filter(x=>typeof x==='string').map(x=>text(x,100)),...parents.filter(x=>!parseDot(x))])].sort(cmp);
 if(ancestors.length>MAX_ITEMS)throw Error('Слишком много исторических ревизий цитаты');
 const revision=qClock(q.revision,rev,parents),pdfRects=cleanPdfRects(q.pdfRects);
 return {id,lineage,rev,parents,legacyAncestors:ancestors,revision,
 idx:maxIdx(q.idx,parts),p:num(q.p)||0,start:num(q.start)||0,end:num(q.end)||0,text:text(q.text,10000),comment:text(q.comment,100000),...(pdfRects.length?{pdfRects}:{})};
}
export function markQuote(q,actor){
 if(q.revision)return q;
 const a=actorId(actor),old=text(q.rev||q.id,100);q.id||=crypto.randomUUID();q.lineage||=q.id;
 const writer='q-'+crypto.randomUUID();
 const v=new Map([[writer,1]]),legacy=[...new Set([...bounded(q.legacyAncestors),...bounded(q.parents),old].filter(x=>x&&!parseDot(x)))].sort(cmp);
 for(const p of [old,...bounded(q.parents)]){const d=parseDot(p);if(d)v.set(d.a,Math.max(v.get(d.a)||0,d.n))}
 q.legacyAncestors=legacy;q.parents=[...new Set([...bounded(q.parents),old].filter(Boolean))].slice(-512);
 q.rev='v2.'+writer+'.1';q.revision={a:writer,n:1,v:ordered(v),owner:a};return q;
}
export function reviseQuote(q,comment,actor){
 comment=text(comment,100000);if(q.comment===comment)return q;
 const a=actorId(actor),oldRev=q.rev||q.id;q.id||=crypto.randomUUID();q.lineage||=q.id;
 const prev=qClock(q.revision,oldRev,bounded(q.parents)),v=prev?clock(prev.v):new Map();
 const writer=prev?.owner===a?prev.a:'q-'+crypto.randomUUID(),n=(v.get(writer)||0)+1;
 v.set(writer,n);if(v.size>MAX_ACTORS)throw Error('Слишком много участников редактирования цитаты');
 const legacy=[...new Set([...bounded(q.legacyAncestors),...bounded(q.parents),oldRev].filter(x=>x&&!parseDot(x)))].sort(cmp);
 if(legacy.length>MAX_ITEMS)throw Error('Слишком много исторических ревизий цитаты');
 const parents=[...new Set([...bounded(q.parents),oldRev].filter(Boolean))];
 q.parents=parents.length>512?[parents[0],...parents.slice(-511)]:parents;q.legacyAncestors=legacy;
 q.rev='v2.'+writer+'.'+n;q.revision={a:writer,n,v:ordered(v),owner:a};q.comment=comment;return q;
}
const quotePayload=q=>canonical([q.idx,q.p,q.start,q.end,q.text,q.comment]);
const quoteIdentity=q=>canonical([q.lineage,q.rev,quotePayload(q)]);
const quoteAnchor=q=>canonical([q.idx,q.p,q.start,q.end,q.text]);
function bestRects(a,b){if(!a?.length)return b;if(!b?.length)return a;return cmp(canonical(a),canonical(b))>=0?a:b}
const digest=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
function enrichQuote(a,b){
 // Same event from old and new clients: keep complete vector context.
 const q=cmp(canonical(a),canonical(b))>=0?{...a}:{...b};
 const rects=bestRects(a.pdfRects,b.pdfRects);if(rects?.length)q.pdfRects=rects;
 q.parents=[...new Set([...a.parents,...b.parents])].sort(cmp);
 q.legacyAncestors=[...new Set([...a.legacyAncestors,...b.legacyAncestors])].sort(cmp);
 if(q.parents.length>MAX_ITEMS||q.legacyAncestors.length>MAX_ITEMS)throw Error('Слишком много исторических ревизий цитаты');
 if(a.revision||b.revision){const r=a.revision||b.revision,s=b.revision||a.revision;q.revision={...r,owner:r.owner||s.owner||'',v:ordered(joinClock(clock(r.v),clock(s.v)))}}
 return q;
}
async function mergeQuotes(a,b,parts){
 const groups=new Map();
 for(let q of [...a,...b]){
  q=cleanQuote(q,parts);if(!q.text||q.end<q.start)continue;
  const group=groups.get(q.lineage)||new Map(),k=quoteIdentity(q),old=group.get(k);
  group.set(k,old?enrichQuote(old,q):q);groups.set(q.lineage,group);
 }
 const result=[];let conflicts=0;
 for(const [lineage,group] of [...groups].sort((a,b)=>cmp(a[0],b[0]))){
  const candidates=[...group.values()],ancestors=new Set(),causal=new Map(),rectsByAnchor=new Map();
  for(const q of candidates)if(q.pdfRects?.length){const k=quoteAnchor(q);rectsByAnchor.set(k,bestRects(rectsByAnchor.get(k),q.pdfRects))}
  // Collect context of each distinct revision, then compare candidates. No
  // quadratic scan of all revisions is needed in the common single-lineage case.
  for(const q of candidates){
   for(const p of [...q.parents,...q.legacyAncestors])if(p!==q.rev)ancestors.add(p);
   if(q.revision)for(const [writer,n] of q.revision.v){
    const limit=writer===q.revision.a?Math.min(n,q.revision.n-1):n;
    if(limit>0)causal.set(writer,Math.max(causal.get(writer)||0,limit));
   }
  }
  let active=candidates.filter(q=>!ancestors.has(q.rev)&&(!q.revision||(causal.get(q.revision.a)||0)<q.revision.n));
  // Distinct active revision IDs remain separate even when text matches:
  // coalescing them here would lose observed context and break later edits.
  active.sort((x,y)=>cmp(quoteIdentity(x),quoteIdentity(y)));
  conflicts+=Math.max(0,new Set(active.map(q=>q.comment)).size-1);
  for(let i=0;i<active.length;i++){
   const q=active[i],rects=rectsByAnchor.get(quoteAnchor(q));if(rects?.length)q.pdfRects=rects;
   q.id=i===0&&lineage&&lineage.length<=80?lineage:'dav-'+await digest(quoteIdentity(q));result.push(q);
  }
 }
 if(result.length>MAX_ITEMS)throw Error('Слишком много цитат; локальные изменения сохранены');
 return {quotes:result,conflicts};
}
function project(m,parts){
 const p=choose(m.positionRev).x,c=choose(m.collectionRev).x,s=choose(m.stateRev).x;
 return {...m,...positionValue(p,parts),collection:c.value,state:s.value,syncMetaAt:Math.max(c.at,s.at),
 tags:itemsVisible(new Map(m.tagOps.map(x=>[x.k,x.r])),'label'),bookmarks:itemsVisible(new Map(m.bookmarkOps.map(x=>[x.k,x.r])),'bookmark')};
}
function validCover(v){return typeof v==='string'&&/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v)&&v.length<1200000?v:null}
export function cleanBook(m){
 if(!m||typeof m!=='object'||!HEX.test(m.id))throw Error('Повреждён идентификатор книги');
 const life=lifeOf(m),l=choose(life,true).x;
 if(l.deleted)return {id:m.id,deletedAt:l.at||1,lifeRev:life};
 const parts=num(m.parts,100000)||0,tagMap=tagOps(m),bmMap=bookmarkOps(m,parts);
 const record={id:m.id,restoredAt:l.at,lifeRev:life,fileName:text(m.fileName,250),title:text(m.title,1000),author:text(m.author,1000),ext:text(m.ext,16),parts,
 positionRev:positionOf(m,parts),collectionRev:collectionOf(m),stateRev:stateOf(m),tagOps:serializeOps(tagMap),bookmarkOps:serializeOps(bmMap),
 quotes:bounded(m.quotes).filter(q=>q&&typeof q==='object').map(q=>cleanQuote(q,parts)).filter(q=>q.text&&q.end>=q.start),
 cover:validCover(m.cover),lastRead:stamp(m.lastRead)};
 return project(record,parts);
}
export function bumpPosition(m,actor){
 const parts=num(m.parts,100000)||0,reg=positionOf(m,parts);
 m.syncPositionAt=nextStamp(Math.max(stamp(m.syncPositionAt),compatibilityClock(reg)));
 m.positionRev=updateReg(reg,positionValue(m,parts),actor,m.syncPositionAt);return m;
}
export function patchMetadata(m,patch,actor){
 if(!m||m.deletedAt)return m;
 // A legacy syncMetaAt represented both scalar fields; seed both before a
 // mutation advances the shared compatibility timestamp.
 m.collectionRev=collectionOf(m);m.stateRev=stateOf(m);
 if(own(patch,'collection')&&text(patch.collection,100)!==(m.collection||'')){
  const reg=collectionOf(m);m.syncMetaAt=nextStamp(Math.max(stamp(m.syncMetaAt),compatibilityClock(m.collectionRev),compatibilityClock(m.stateRev)));m.collection=text(patch.collection,100);
  m.collectionRev=updateReg(reg,{value:m.collection,at:m.syncMetaAt},actor,m.syncMetaAt);
 }
 if(own(patch,'state')&&stateValue({value:patch.state}).value!==(m.state||'Читаю')){
  const reg=stateOf(m);m.syncMetaAt=nextStamp(Math.max(stamp(m.syncMetaAt),compatibilityClock(m.collectionRev),compatibilityClock(m.stateRev)));m.state=stateValue({value:patch.state}).value;
  m.stateRev=updateReg(reg,{value:m.state,at:m.syncMetaAt},actor,m.syncMetaAt);
 }
 if(own(patch,'tags')){
  const map=tagOps(m),wanted=new Map();
  for(const tag of bounded(patch.tags)){const label=tagName(tag),k=tagKey(label);if(k&&!wanted.has(k))wanted.set(k,label)}
  for(const [k,reg] of map){
   const current=choose(reg,true).x,label=wanted.get(k);
   if(label){if(current.deleted||label!==current.label)map.set(k,updateReg(reg,{deleted:false,label},actor,1));wanted.delete(k)}
   else if(!current.deleted)map.set(k,updateReg(reg,{deleted:true,label:current.label},actor,1));
  }
  for(const [k,label] of wanted)map.set(k,updateReg(seed({deleted:true,label}),{deleted:false,label},actor,1));
  if(map.size>MAX_ITEMS)throw Error('Слишком много тегов; локальные изменения сохранены');
  m.tagOps=serializeOps(map);m.tags=itemsVisible(map,'label')
 }
 return m;
}
export function toggleBookmark(m,bookmark,actor){
 if(!m||m.deletedAt||!bookmark)return m;
 const parts=num(m.parts,100000)||0,map=bookmarkOps(m,parts),bm=cleanBm(bookmark,0),k=bmKey(bm),reg=map.get(k)||seed({deleted:true,bookmark:bm}),current=choose(reg,true).x;
 map.set(k,updateReg(reg,{deleted:!current.deleted,bookmark:current.deleted?bm:current.bookmark},actor,1));
 if(map.size>MAX_ITEMS)throw Error('Слишком много закладок; локальные изменения сохранены');
 m.bookmarkOps=serializeOps(map);m.bookmarks=itemsVisible(map,'bookmark');return m;
}
export function deleteRecord(m,actor){
 const reg=lifeOf(m),at=nextStamp(Math.max(stamp(m.deletedAt),stamp(m.restoredAt),choose(reg,true).x.at,compatibilityClock(reg)));
 return {id:m.id,deletedAt:at,lifeRev:updateReg(reg,lifeValue({deleted:true,at}),actor,at)};
}
export function restoreRecord(m,previousTombstone,actor){
 const previous=previousTombstone||m,reg=lifeOf(previous),old=choose(reg,true).x,wasDeleted=!!previousTombstone?.deletedAt||old.deleted;
 const observed=Math.max(stamp(previous.deletedAt),stamp(previous.restoredAt),old.at,compatibilityClock(reg));
 const at=wasDeleted?nextStamp(observed):stamp(m.restoredAt);
 // Two users restoring the same observed tombstone create the same new
 // generation even if their wall clocks differ. Their new annotations merge.
 const generation=wasDeleted?'after:'+observed:old.generation;
 m.lifeRev=updateReg(reg,lifeValue({deleted:false,at,generation}),actor,Math.max(1,at));m.restoredAt=at;delete m.deletedAt;return m;
}
function prefer(a,b){if(!a)return b;if(!b)return a;return cmp(canonical(a),canonical(b))>=0?a:b}
export async function mergeBook(local,remote){
 const a=cleanBook(local),b=cleanBook(remote);if(a.id!==b.id)throw Error('Нельзя объединить разные книги');
 const life=mergeReg(a.lifeRev,b.lifeRev),winner=choose(life,true),value=winner.x;
 if(value.deleted)return {book:{id:a.id,deletedAt:value.at||1,lifeRev:life},conflicts:0};
 // Do not mix metadata from a prior deleted incarnation into an intentional
 // restoration. Old v1 projections of the same restoredAt can still contribute.
 const sameGeneration=m=>!m.deletedAt&&(m.restoredAt===value.at||choose(m.lifeRev,true).x.generation===value.generation);
 const aLive=sameGeneration(a),bLive=sameGeneration(b);
 if(!aLive&&!bLive)throw Error('Неоднозначное восстановление книги; локальные изменения сохранены');
 if(!aLive||!bLive){const chosen=aLive?a:b;return {book:{...chosen,restoredAt:value.at,lifeRev:life},conflicts:0}}
 const parts=Math.max(a.parts,b.parts),positionRev=mergeReg(a.positionRev,b.positionRev),collectionRev=mergeReg(a.collectionRev,b.collectionRev),stateRev=mergeReg(a.stateRev,b.stateRev);
 const tagMap=mergeItems(tagOps(a),tagOps(b)),bmMap=mergeItems(bookmarkOps(a,parts),bookmarkOps(b,parts));
 const q=await mergeQuotes(a.quotes,b.quotes,parts);
 const m={id:a.id,restoredAt:value.at,lifeRev:life,parts,positionRev,collectionRev,stateRev,tagOps:serializeOps(tagMap),bookmarkOps:serializeOps(bmMap),quotes:q.quotes,
 title:prefer(a.title,b.title),author:prefer(a.author,b.author),ext:prefer(a.ext,b.ext),fileName:prefer(a.fileName,b.fileName),cover:prefer(a.cover,b.cover),lastRead:Math.max(a.lastRead,b.lastRead)};
 return {book:project(m,parts),conflicts:q.conflicts}
}

// Narrow position channel projection. Never copies title, quotes, tags,
// bookmarks or files; catalog remains authoritative for book lifecycle.
export function positionProjection(m){
 if(!m||typeof m.id!=='string'||!HEX.test(m.id))throw Error('Повреждён идентификатор книги');
 const lifeRev=lifeOf(m),l=choose(lifeRev,true).x;
 if(m.deletedAt&&!l.deleted)throw Error('Несогласованный локальный снимок удаления');
 if(l.deleted)return {version:1,id:m.id,deletedAt:l.at||1,lifeRev};
 const parts=num(m.parts,100000)||0,positionRev=positionOf(m,parts);
 return {version:1,id:m.id,restoredAt:l.at,lifeRev,positionRev};
}
function projectionError(){throw Error('Повреждён снимок места чтения')}
function projectionInteger(v,max=100_000_000){return Number.isSafeInteger(v)&&v>=0&&v<=max}
function projectionDecimal(v,min,max){return Number.isFinite(v)&&v>=min&&v<=max}
function verifyPositionValue(x){
 if(!x||typeof x!=='object'||!projectionInteger(x.idx)||!projectionInteger(x.y)||!(x.anchor===null||projectionInteger(x.anchor))||!projectionDecimal(x.dy,-1e8,1e8)||!projectionInteger(x.readPct,100)||!projectionInteger(x.syncPositionAt,MAX_TIME))projectionError();
 const l=x.leaf;
 if(l!==null&&(!l||typeof l!=='object'||Array.isArray(l)||l.p!==undefined&&!projectionInteger(l.p)||l.c!==undefined&&!projectionInteger(l.c)||l.chapter!==undefined&&!projectionInteger(l.chapter)||l.r!==undefined&&!projectionDecimal(l.r,0,1)||l.spread!==undefined&&!projectionInteger(l.spread)||typeof l.layout!=='string'||l.layout.length>500||!projectionDecimal(l.dy,-1e8,1e8)))projectionError();
 return positionValue(x,0);
}
function verifyLifeValue(x){
 if(!x||typeof x.deleted!=='boolean'||!projectionInteger(x.at,MAX_TIME)||typeof x.generation!=='string'||!x.generation||x.generation.length>120)projectionError();
 return lifeValue(x);
}
export function cleanPositionProjection(p,id=p?.id){
 if(!p||typeof p!=='object'||Array.isArray(p)||p.version!==1||typeof p.id!=='string'||!HEX.test(p.id)||p.id!==id)projectionError();
 if(Object.keys(p).some(k=>!['version','id','deletedAt','restoredAt','lifeRev','positionRev'].includes(k)))projectionError();
 const lifeRev=cleanReg(p.lifeRev,verifyLifeValue),l=choose(lifeRev,true).x;
 if(l.deleted){
  if(p.deletedAt!==(l.at||1)||own(p,'positionRev')||own(p,'restoredAt'))projectionError();
  return {version:1,id:p.id,deletedAt:l.at||1,lifeRev};
 }
 if(own(p,'deletedAt')||p.restoredAt!==l.at||!p.positionRev)projectionError();
 const positionRev=cleanReg(p.positionRev,verifyPositionValue);
 return {version:1,id:p.id,restoredAt:l.at,lifeRev,positionRev};
}
const samePositionGeneration=(p,value)=>{
 if(p.deletedAt)return false;
 const generation=choose(p.lifeRev,true).x.generation;
 // A legacy v1 projection lacks the modern generation identity. Match its
 // exact compatibility timestamp only. Two distinct modern incarnations
 // must never merge even if their wall-clock timestamps happen to be equal.
 return generation===value.generation||(p.restoredAt===value.at&&(generation.startsWith('legacy:')||value.generation.startsWith('legacy:')));
};
export function mergePositionProjections(left,right){
 const a=cleanPositionProjection(left),b=cleanPositionProjection(right,a.id);
 const lifeRev=mergeReg(a.lifeRev,b.lifeRev),value=choose(lifeRev,true).x;
 if(value.deleted)return {projection:{version:1,id:a.id,deletedAt:value.at||1,lifeRev},leftCurrent:!!a.deletedAt,rightCurrent:!!b.deletedAt};
 const leftCurrent=samePositionGeneration(a,value),rightCurrent=samePositionGeneration(b,value);
 if(!leftCurrent&&!rightCurrent)throw Error('Неоднозначное поколение места чтения');
 const positionRev=leftCurrent&&rightCurrent?mergeReg(a.positionRev,b.positionRev):(leftCurrent?a.positionRev:b.positionRev);
 return {projection:{version:1,id:a.id,restoredAt:value.at,lifeRev,positionRev},leftCurrent,rightCurrent};
}
export function projectPositionIntoBook(book,remote){
 if(!book||book.deletedAt)return {compatible:false,changed:false};
 const local=positionProjection(book),r=cleanPositionProjection(remote,local.id),merged=mergePositionProjections(local,r);
 if(merged.projection.deletedAt||!merged.leftCurrent||!merged.rightCurrent)return {compatible:false,changed:false};
 if(canonical(local.positionRev)===canonical(merged.projection.positionRev))return {compatible:true,changed:false};
 // Use the local verified content count only for display. Keep the original
 // merged register context and values, so no remote annotation is rewritten.
 const value=positionValue(choose(merged.projection.positionRev).x,num(book.parts,100000)||0);
 return {compatible:true,changed:true,book:{...book,...value,positionRev:merged.projection.positionRev}};
}
export function positionToken(record){return record?canonical(positionProjection(record)):null}
export function projectionToken(p){return canonical(cleanPositionProjection(p))}

// Describe what the confirmed server projection actually selects. A local
// contribution can be causally represented but not selected (newer/concurrent
// cloud read); never turn a durable ACK into a claim that the local page won.
export function describePositionSelection(local,server){
 const a=cleanPositionProjection(local),b=cleanPositionProjection(server,a.id);
 if(a.deletedAt||b.deletedAt){
  const localSelected=!!a.deletedAt===!!b.deletedAt;
  return {selected:localSelected?'local':'cloud',localSelected,concurrent:b.lifeRev.e.length>1};
 }
 const l=choose(a.positionRev),r=choose(b.positionRev),sameEvent=dotKey(l)===dotKey(r)&&canonical(l.x)===canonical(r.x);
 const visible=v=>canonical([v.idx,v.y,v.anchor,v.dy,v.readPct,v.leaf]);
 const equivalent=visible(l.x)===visible(r.x);
 return {selected:sameEvent?'local':equivalent?'equivalent':'cloud',localSelected:sameEvent||equivalent,concurrent:b.positionRev.e.length>1};
}
