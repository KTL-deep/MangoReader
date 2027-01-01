// Narrow WebDAV position channel: deterministic synthetic transport and stores.
import assert from 'node:assert/strict';
import {pushPosition,pullPosition,applyPositionProjection,readPosition,clearPositionCache,positionToken} from './position-channel.js';
import {bumpPosition,deleteRecord,restoreRecord,positionProjection,mergePositionProjections,cleanBook,projectionToken} from './sync-merge.js';
const id='e'.repeat(64),path='positions/'+id+'.json',base={id,parts:100,idx:0,readPct:0,quotes:[{id:'quote',idx:0,p:0,start:0,end:1,text:'A',comment:'note'}],tags:['personal'],bookmarks:[{idx:0,p:6,c:9,label:'marker'}],title:'Local title',sourcePresence:{fixture:true},collection:'A',state:'Читаю',syncPositionAt:0,syncMetaAt:0};
const c=x=>structuredClone(x),encoder=new TextEncoder(),decoder=new TextDecoder(),bytes=p=>encoder.encode(JSON.stringify(p)),read=b=>JSON.parse(decoder.decode(b));
function mem(initial){
 let value=c(initial);
 return {get:async()=>c(value),read:()=>c(value),set:m=>{value=c(m)},patch:async(id,fn)=>{if(!value||value.deletedAt)return;const next=fn(c(value));if(next)value=c(next);return next},get file(){throw Error('Position must not access files')},get all(){throw Error('Position must not list catalog')},put(){throw Error('Position must use atomic patch')}};
}
function cloud(initial=null,{collections=false}={}){
 let state=initial?bytes(initial):null,version=1,root=!!initial||collections,positions=!!initial||collections,hook=null,etag=null,offline=false;
 const calls=[],writes=[];
 const getTag=()=>etag??'"'+version+'"';
 const api={calls,writes,get projection(){return state?read(state):null},get tag(){return getTag()},get count(){return writes.length},inject:m=>{state=m instanceof Uint8Array?m:bytes(m);version++;root=positions=true},withHook:f=>hook=f,setTag:t=>etag=t,offline:v=>offline=v,
  request:async(method,p,body,opt={})=>{
   assert.equal(opt.scope,'canonical');assert.equal(opt.maxBytes,512*1024);
   assert(['GET','MKCOL','PUT'].includes(method));assert(p===''||p==='positions'||p===path);
   calls.push({method,path:p,opt,candidate:body?read(body):null});if(offline)throw Error('network offline');
   if(hook){const response=await hook({method,p,body,opt,api});if(response)return response}
   if(method==='GET')return state?{status:200,etag:getTag(),body:state.slice()}:{status:404};
   if(method==='MKCOL'){if(!p){if(root)return {status:405};root=true;return {status:201}}if(!root)return {status:409};if(positions)return {status:405};positions=true;return {status:201}}
   if(!positions)return {status:409};
   if(opt.immutable&&state||opt.etag&&opt.etag!==getTag())return {status:412};
   assert(state?!!opt.etag:opt.immutable===true);
   state=body.slice();version++;writes.push(read(state));return {status:201,etag:getTag()};
  }
 };
 return api;
}
function at(book,idx,actor){
 const m=c(book);m.idx=idx;m.readPct=idx;m.leaf={p:idx,c:idx+1,chapter:idx,r:.2,layout:'page',spread:idx,dy:0};
 bumpPosition(m,actor);return m;
}
const push=(s,d,more={})=>pushPosition({store:s,id,request:d.request,...more}),pull=(s,d,more={})=>pullPosition({store:s,id,request:d.request,...more});
const visible=p=>p.positionRev?.e?.map(e=>e.x.idx);
let n=0;function pass(label){console.log('PASS '+label);n++}
const server=cloud(),A=mem(at(base,30,'device-A')),B=mem(base);
let ack=await push(A,server);assert.ok(ack.ok&&ack.rev===positionToken(A.read())&&ack.positionRev===ack.rev);assert.equal(server.calls.length,5);assert.deepEqual(server.calls.map(x=>[x.method,x.path]),[['GET',path],['MKCOL','positions'],['MKCOL',''],['MKCOL','positions'],['PUT',path]]);assert.equal(server.projection.id,id);assert(!Object.hasOwn(server.projection,'quotes'));pass('first push with missing parent: direct positions MKCOL, create root only on 409, immutable PUT');
const existingFolder=cloud(null,{collections:true});await push(A,existingFolder);
assert.deepEqual(existingFolder.calls.map(x=>[x.method,x.path]),[['GET',path],['MKCOL','positions'],['PUT',path]]);pass('existing positions folder avoids redundant managed root creation; no catalog data');
let before=B.read();let received=await pull(B,server);assert.deepEqual(received,{found:true,merged:true});let got=B.read();assert.equal(got.idx,30);assert.equal(got.leaf.c,31);for(const field of ['title','quotes','tags','bookmarks','sourcePresence','collection','state'])assert.deepEqual(got[field],before[field]);pass('pull exact anchor, preserves all local metadata and flags');
B.set(at(got,40,'device-B'));ack=await push(B,server);assert(ack.ok);assert.deepEqual(visible(server.projection),[40]);
let writes=server.count;ack=await push(A,server);assert(ack.ok&&!ack.written);assert.equal(server.count,writes);assert.equal(ack.rev,positionToken(A.read()));assert.equal(A.read().idx,30);pass('causally dominated stale push acknowledged without PUT or local overwrite');
let C=mem(base);received=await pull(C,server,{canMerge:()=>false});assert.deepEqual(received,{found:true,merged:false,reason:'active'});assert.equal(C.read().idx,0);pass('active local reading never overwritten by remote pull');
await pull(C,server);let common=C.read(),left=at(common,51,'device-A'),right=at(common,61,'device-B'),third=at(common,71,'device-C');
let x=mem(left),rServer=cloud(positionProjection(right)),race=true;
rServer.withHook(({method,api})=>{if(method==='PUT'&&race){race=false;api.inject(mergePositionProjections(api.projection,positionProjection(third)).projection);return {status:412}}});
ack=await push(x,rServer);assert(ack.ok);assert.deepEqual([...visible(rServer.projection)].sort((a,b)=>a-b),[51,61,71]);assert.equal(rServer.calls.filter(m=>m.method==='GET').length,2);assert.equal(rServer.count,1);pass('three concurrent devices, CAS conflict retries and preserves every active revision');
let fresh=mem(common);await pull(fresh,rServer);assert.equal(fresh.read().idx,71);let reverse=mergePositionProjections(positionProjection(third),mergePositionProjections(positionProjection(left),positionProjection(right)).projection).projection;
assert.equal(projectionToken(reverse),projectionToken(rServer.projection));pass('concurrent result deterministic; causal ordering never based on clock skew');
let oldClock=mem(at(fresh.read(),72,'device-A'));oldClock.set({...oldClock.read(),syncPositionAt:1});await push(oldClock,rServer);let after=mem(common);await pull(after,rServer);assert.equal(after.read().idx,72);pass('observed later revision wins even if wall clock changes');
let current=after.read(),tombstone=deleteRecord(current,'device-A'),dead=mem(tombstone);
await push(dead,rServer);assert(rServer.projection.deletedAt);
writes=rServer.count;ack=await push(fresh,rServer);assert(!ack.ok&&ack.reason==='lifecycle'&&rServer.count===writes);
received=await pull(fresh,rServer);assert(!received.found&&!received.merged&&fresh.read().idx===71);
received=await pull(dead,rServer);assert(!received.found&&!received.merged);pass('remote tombstone blocks stale push and does not mutate live/local tombstones');
let restore=mem(at(restoreRecord({...base,quotes:[]},tombstone,'device-B'),5,'device-B'));
ack=await push(restore,rServer);assert(ack.ok&&!rServer.projection.deletedAt);assert.deepEqual(visible(rServer.projection),[5]);
writes=rServer.count;ack=await push(dead,rServer);assert(!ack.ok&&rServer.count===writes);
received=await pull(fresh,rServer);assert.equal(received.found,false);assert.equal(fresh.read().idx,71);pass('causal restoration resets generation, stale tombstone/live channel cannot overwrite new one');
const now=Date.now, fixed=now()+10000;
let incarnation1,incarnation2;try{
 Date.now=()=>fixed;
 incarnation1=at(restoreRecord({...base},{id,deletedAt:fixed-2000},'device-A'),15,'device-A');
 incarnation2=at(restoreRecord({...base},{id,deletedAt:fixed-1000},'device-B'),25,'device-B');
}finally{Date.now=now}
assert.equal(incarnation1.restoredAt,incarnation2.restoredAt);
const incarnationCloud=cloud(positionProjection(incarnation2));
ack=await push(mem(incarnation1),incarnationCloud);assert(!ack.ok&&ack.reason==='lifecycle'&&incarnationCloud.count===0);
received=await pull(mem(incarnation1),incarnationCloud);assert(!received.found);
pass('different modern restoration generations never merge despite same wall-clock timestamp');
const absent=mem(null);let calls=rServer.calls.length;received=await pull(absent,rServer);assert(!received.found&&rServer.calls.length===calls);ack=await push(absent,rServer);assert(!ack.ok&&rServer.calls.length===calls);pass('never reveal absent local book or make any request');
let weak=cloud(positionProjection(common));weak.setTag('W/"weak"');await assert.rejects(()=>push(mem(left),weak),/ETag/);assert.equal(weak.count,0);
weak.setTag('');await assert.rejects(()=>push(mem(left),weak),/ETag/);assert.equal(weak.count,0);pass('weak/missing ETag never permits overwrite');
for(const invalid of [
 new Uint8Array([0xff,0xff]),
 {...positionProjection(common),version:99},
 {...positionProjection(common),id:'d'.repeat(64)},
 {...positionProjection(common),title:'catalog leak'},
 {...positionProjection(common),positionRev:{v:[['bad',1]],e:[{a:'bad',n:2,x:{idx:1}}]}},
 new Uint8Array(512*1024+1)
]){
 const bad=cloud();bad.inject(invalid);await assert.rejects(()=>pull(mem(base),bad),/Нельзя прочитать/);await assert.rejects(()=>push(mem(left),bad),/Нельзя прочитать/);assert.equal(bad.count,0)
}
pass('invalid UTF-8/JSON, version/id/schema/vector and oversized snapshot rejected without overwrite');
let changing=mem(left),changeCloud=cloud(positionProjection(common)),changed=false;
changeCloud.withHook(({method})=>{if(method==='GET'&&!changed){changed=true;changing.set(at(changing.read(),88,'device-A'))}});
ack=await push(changing,changeCloud);assert(ack.ok&&ack.rev===positionToken(changing.read()));assert.deepEqual(visible(changeCloud.projection),[88]);assert.equal(changeCloud.calls.filter(m=>m.method==='PUT').length,1);pass('local edit during GET re-read before CAS; no stale PUT');
const busy=mem(left),busyCloud=cloud(positionProjection(common));
let reads=0,originalGet=busy.get;busy.get=async()=>{if(++reads%2===0)busy.set(at(busy.read(),busy.read().idx+1,'device-A'));return originalGet()};
ack=await push(busy,busyCloud);assert(!ack.ok&&ack.reason==='changed');assert.equal(busyCloud.count,0);assert.equal(reads,8);pass('rapid local edits bounded to four retries with no acknowledgement');
const inflight=mem(left),inflightCloud=cloud(positionProjection(common)),original=positionToken(inflight.read());
inflightCloud.withHook(({method})=>{if(method==='PUT')inflight.set(at(inflight.read(),92,'device-A'))});
ack=await push(inflight,inflightCloud);assert(ack.ok&&ack.rev===original&&ack.rev!==positionToken(inflight.read()));assert.deepEqual(visible(inflightCloud.projection),[51]);pass('edit during PUT keeps newer generation token unacknowledged, never overwrites local state');
const casCloud=cloud(positionProjection(common));casCloud.withHook(({method})=>method==='PUT'?{status:412}:undefined);
ack=await push(mem(left),casCloud);assert(!ack.ok);assert.equal(casCloud.calls.filter(m=>m.method==='PUT').length,4);pass('persistent CAS conflicts bounded to four attempts');
let disconnected=cloud(positionProjection(common));disconnected.offline(true);await assert.rejects(()=>push(mem(left),disconnected),/offline/);await assert.rejects(()=>pull(mem(base),disconnected),/offline/);assert.equal(disconnected.count,0);
let allowed=true,cancel=cloud(positionProjection(common));cancel.withHook(({method})=>{if(method==='GET')allowed=false});
await assert.rejects(()=>push(mem(left),cancel,{guard:()=>allowed}),/отменена/);assert.equal(cancel.count,0);pass('offline and cancellation cannot acknowledge or write');
const localRace=mem(base),raceCloud=cloud(positionProjection(left));raceCloud.withHook(({method})=>{if(method==='GET')localRace.set(deleteRecord(localRace.read(),'device-B'))});
received=await pull(localRace,raceCloud);assert(!received.found);assert(localRace.read().deletedAt);pass('deletion while pull is in flight preserved');
assert.throws(()=>positionToken({id:'invalid'}));await assert.rejects(()=>pullPosition({store:mem(base),request:server.request,id:'../unsafe'}));pass('invalid path ID rejected before network');
// 0.1.16 optimistic wire cache. Simulate RTT at the request boundary; no real server.
const delay=ms=>new Promise(r=>setTimeout(r,ms));
for(const ms of [100,500,1200]){
 const latencyStore=mem(common),latencyCloud=cloud(positionProjection(common)),scope='latency-'+ms;
 const fresh=await readPosition({request:latencyCloud.request,store:latencyStore,id,cacheScope:scope});
 assert(fresh.found&&fresh.projection&&!fresh.merged);assert.equal(latencyStore.read().idx,common.idx);
 latencyStore.set(at(latencyStore.read(),83,'device-A'));
 latencyCloud.withHook(async()=>{await delay(ms)});
 const before=latencyCloud.calls.length,t0=performance.now();
 const result=await push(latencyStore,latencyCloud,{cacheScope:scope}),elapsed=Math.round(performance.now()-t0);
 assert(result.ok&&result.represented&&result.written&&result.selected==='local'&&result.localSelected&&result.rev===positionToken(latencyStore.read()));
 assert.deepEqual(latencyCloud.calls.slice(before).map(c=>c.method),['PUT']);
 assert(elapsed>=ms-15);
 console.log('RTT '+ms+' ms: '+elapsed+' ms, one conditional PUT');
 pass('steady push one RTT with injected '+ms+' ms latency');
}
// Fresh open always GET, not a local cache read.
const fastStore=mem(common),fastCloud=cloud(positionProjection(common)),scope='account-fingerprint-A';
let fetches=fastCloud.calls.length;
let deferred=await pull(fastStore,fastCloud,{deferApply:true,cacheScope:scope});
assert(deferred.found&&deferred.projection&&!deferred.merged);
await pull(fastStore,fastCloud,{deferApply:true,cacheScope:scope});
assert.deepEqual(fastCloud.calls.slice(fetches).map(c=>c.method),['GET','GET']);
pass('repeated open reads always fresh GET even with validated cache');
const newerCloud=cloud(positionProjection(left)),deferredStore=mem(common),baseline=positionToken(deferredStore.read());
deferred=await readPosition({request:newerCloud.request,store:deferredStore,id,canMerge:()=>false,cacheScope:scope});
assert(deferred.found&&deferred.changed&&deferred.projection&&deferred.reason==='active');assert.equal(deferredStore.read().idx,common.idx);
const originalProjection=c(deferred.projection);
deferred.projection.positionRev.e[0].x.idx=99; // Caller cannot mutate the private cache.
let applied=await applyPositionProjection({store:deferredStore,id,projection:originalProjection,baselineToken:baseline});
assert(applied.found&&applied.merged&&applied.record.idx===51);
assert.equal(deferredStore.read().title,common.title);
deferredStore.set(at(deferredStore.read(),52,'device-A'));calls=newerCloud.calls.length;
ack=await push(deferredStore,newerCloud,{cacheScope:scope});assert(ack.ok&&ack.selected==='local');assert.deepEqual(newerCloud.calls.slice(calls).map(c=>c.method),['PUT']);assert.deepEqual(visible(newerCloud.projection),[52]);
pass('deferred read returns detached projection; timely atomic apply retains local metadata and caches original proof');
const lateStore=mem(common),lateBaseline=positionToken(lateStore.read());
lateStore.set(at(lateStore.read(),93,'device-C'));
applied=await applyPositionProjection({store:lateStore,id,projection:positionProjection(left),baselineToken:lateBaseline});
assert(applied.found&&!applied.merged&&applied.reason==='changed');assert.equal(lateStore.read().idx,93);
const inside=mem(common),insideBaseline=positionToken(inside.read()),origPatch=inside.patch;
inside.patch=async(id,fn)=>{inside.set(at(inside.read(),94,'device-C'));return origPatch(id,fn)};
applied=await applyPositionProjection({store:inside,id,projection:positionProjection(left),baselineToken:insideBaseline});
assert(applied.found&&!applied.merged&&applied.reason==='changed');assert.equal(inside.read().idx,94);
let transactionGuard=true;const denied=mem(common),deniedPatch=denied.patch;
denied.patch=async(id,fn)=>{transactionGuard=false;return deniedPatch(id,fn)};
await assert.rejects(()=>applyPositionProjection({store:denied,id,projection:positionProjection(left),guard:()=>transactionGuard}),/отменена/);assert.equal(denied.read().idx,common.idx);
pass('late application checks exact baseline both before and inside IDB patch; guard cancellation never writes');
// Three devices with one cached stale ETag: first outgoing request is PUT,
// server 412 forces fresh GET and then a conditional merged PUT.
const ca=mem(common),cb=mem(right),cc=mem(third),shared=cloud(positionProjection(common));
await readPosition({request:shared.request,store:ca,id,cacheScope:scope});
await push(cb,shared,{cacheScope:scope});await push(cc,shared,{cacheScope:scope});
ca.set(left);calls=shared.calls.length;ack=await push(ca,shared,{cacheScope:scope});
assert.deepEqual(shared.calls.slice(calls).map(x=>x.method),['PUT','GET','PUT']);
assert(ack.ok&&ack.represented&&ack.concurrent&&ack.selected==='cloud'&&!ack.localSelected);
assert.deepEqual([...visible(ack.projection)].sort((a,b)=>a-b),[51,61,71]);assert.equal(ca.read().idx,51);
assert.equal(ack.rev,positionToken(ca.read()));
pass('cached stale 412 refreshes GET, merges three active positions and confirms exact represented local revision, not cloud winner');
// Same-location concurrent events are not falsely reported as local winning dot.
const sameA=at(common,53,'device-A'),sameB=at(common,53,'device-B'),sameCloud=cloud(positionProjection(sameB));
ack=await push(mem(sameA),sameCloud,{cacheScope:scope});assert(ack.ok&&ack.concurrent&&ack.selected==='equivalent'&&ack.localSelected);
pass('concurrent equal location distinguished from different cloud winner');
// A cache hit which appears already acknowledged is not network evidence.
const noopStore=mem(common),noopCloud=cloud(positionProjection(common));
await readPosition({request:noopCloud.request,store:noopStore,id,cacheScope:scope});
noopCloud.inject(positionProjection(deleteRecord(common,'device-B')));
calls=noopCloud.calls.length;ack=await push(noopStore,noopCloud,{cacheScope:scope});
assert(!ack.ok&&ack.reason==='lifecycle');assert.deepEqual(noopCloud.calls.slice(calls).map(c=>c.method),['GET']);
pass('cached no-op requires fresh GET and cannot ACK a server tombstone');
const lifecycleStore=mem(common),lifecycleCloud=cloud(positionProjection(common));
await readPosition({request:lifecycleCloud.request,store:lifecycleStore,id,cacheScope:scope});
const observedDelete=deleteRecord(common,'device-A');lifecycleStore.set(observedDelete);
calls=lifecycleCloud.calls.length;ack=await push(lifecycleStore,lifecycleCloud,{cacheScope:scope});
assert(ack.ok&&lifecycleCloud.projection.deletedAt&&lifecycleCloud.calls[calls].method==='GET');
lifecycleStore.set(at(restoreRecord({...base},observedDelete,'device-B'),6,'device-B'));
calls=lifecycleCloud.calls.length;ack=await push(lifecycleStore,lifecycleCloud,{cacheScope:scope});
assert(ack.ok&&!lifecycleCloud.projection.deletedAt&&lifecycleCloud.calls[calls].method==='GET'&&visible(lifecycleCloud.projection)[0]===6);
pass('deletion/restoration invalidates optimistic life evidence and restores only observed tombstone');
// Missing or weak response tags cannot populate a cache after successful PUT.
for(const responseTag of [undefined,'W/"weak"']){
 const s=mem(common),d=cloud(positionProjection(common));await readPosition({request:d.request,store:s,id,cacheScope:scope});
 s.set(at(common,82,'device-A'));let handled=false;
 d.withHook(({method,body,api})=>{if(method==='PUT'&&!handled){handled=true;api.inject(read(body));return {status:201,etag:responseTag}}});
 ack=await push(s,d,{cacheScope:scope});assert(ack.ok&&ack.written);
 d.withHook(null);s.set(at(s.read(),84,'device-A'));calls=d.calls.length;ack=await push(s,d,{cacheScope:scope});
 assert(ack.ok);assert.deepEqual(d.calls.slice(calls).map(c=>c.method),['GET','PUT']);
}
pass('successful PUT without strong response tag drops cache and next write performs fresh GET');
const rebound=mem(common),accountA=cloud(positionProjection(common)),accountB=cloud(positionProjection(common));
await readPosition({request:accountA.request,store:rebound,id,cacheScope:'A'});
rebound.set(left);calls=accountB.calls.length;ack=await push(rebound,accountB,{cacheScope:'B'});
assert(ack.ok);assert.deepEqual(accountB.calls.slice(calls).map(c=>c.method),['GET','PUT']);
assert.deepEqual(visible(accountA.projection),[common.idx]);pass('same store rebinding to different account fingerprint cannot reuse ETag');
const old=mem(common),errCloud=cloud(positionProjection(common));await readPosition({request:errCloud.request,store:old,id,cacheScope:scope});
old.set(left);errCloud.offline(true);await assert.rejects(()=>push(old,errCloud,{cacheScope:scope}),/offline/);
errCloud.offline(false);calls=errCloud.calls.length;ack=await push(old,errCloud,{cacheScope:scope});
assert(ack.ok);assert.deepEqual(errCloud.calls.slice(calls).map(c=>c.method),['GET','PUT']);
clearPositionCache(old);old.set(at(old.read(),57,'device-A'));calls=errCloud.calls.length;ack=await push(old,errCloud,{cacheScope:scope});
assert(ack.ok);assert.deepEqual(errCloud.calls.slice(calls).map(c=>c.method),['GET','PUT']);
pass('offline uncertainty and explicit cache clear force fresh GET on retry');
console.log('TOTAL '+n+' channel scenarios');
