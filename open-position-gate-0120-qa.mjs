// Compiled app UI, actual IndexedDB, 3 isolated devices in strict ordinary-source mode.
// A and B select different folders containing the same hash; no manual import.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';import {createHash} from 'node:crypto';
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const ep1='https://account-a.synthetic.invalid/remote.php/dav/files/demo/',ep2='https://account-b.synthetic.invalid/remote.php/dav/files/demo/';
const shared=()=>new Map([['',null],['books',null],['devices',null]]);
let clouds=new Map([[ep1,shared()],[ep2,shared()]]),calls=[],offline=new Set(),holdFull=false,fullHeld=false,releaseFull=null,slowPositionGet=0,delayPositionPut=false,slowVault=false,failPositionGet=false;const legacy=shared(),sub=ep1+'Books/';
const bytes=Buffer.from(Array.from({length:220},(_,i)=>'Audit paragraph '+i+'. '+('A synthetic library item for page and character anchoring. '.repeat(5))).join('\n\n'));
const sourceFiles=new Map([['Audit.txt',bytes]]);const accountKey=createHash('sha256').update(ep1+'MangoReader/\0fixture').digest('hex');
const id=createHash('sha256').update(bytes).digest('hex'),tag=b=>'"'+createHash('sha256').update(b).digest('hex').slice(0,20)+'"';
const sleep=t=>new Promise(r=>setTimeout(r,t));async function until(fn){for(let i=0;i<200;i++){if(await fn())return;await sleep(50)}throw Error('timed out waiting for fixture state')}
const ok=(reason,cond,detail='')=>{assert.ok(cond,reason);console.log('PASS '+reason+' '+JSON.stringify(detail))},def=(reason,cond,detail='')=>{assert.ok(cond,reason);console.log('CONFIRMED '+reason+' '+JSON.stringify(detail))};
function fixture(who){
 let binding={endpoint:ep1,user:'fixture'};
 const ret=(status,body,etag,p)=>({status,body:Buffer.from(body||'').toString('base64'),etag:etag||null,path:p||null});
 return async(cmd,args)=>{
  if(cmd==='reader_vault_status'){if(who==='desktop'&&slowVault)await sleep(3600);return binding?{available:true,configured:true,...binding}:{available:true,configured:false}}
  if(cmd==='reader_dav_probe')return {ok:true,status:401,message:'HTTPS-соединение установлено; сертификат проверен.'};
  if(cmd==='reader_vault_clear'){binding=null;return null}
  if(cmd==='reader_vault_save'){binding={endpoint:args.endpoint,user:args.user};return null}
  if(cmd==='battery_percent')return null;
  if(cmd!=='reader_dav_stored'&&cmd!=='reader_dav')throw Error('Unexpected '+cmd);
  if(offline.has(who))throw Error('synthetic offline');let endpoint=args.expectedEndpoint||args.endpoint,cloud=args.scope==='legacy-entry'||args.scope==='legacy-source'?legacy:clouds.get(endpoint===sub?ep1:endpoint);if(!cloud)throw Error('Non-fixture endpoint');
  const {path:k,method,payload,sourceFolder,etag}=args;calls.push({who,k,method,endpoint,sourceFolder,scope:args.scope,at:Date.now()});
  if(who==='desktop'&&holdFull&&k==='devices'&&method==='PROPFIND'){fullHeld=true;await new Promise(r=>releaseFull=r)}
  if(who==='desktop'&&failPositionGet&&method==='GET'&&k.startsWith('positions/'))return ret(503);
  if(who==='desktop'&&slowPositionGet&&method==='GET'&&k.startsWith('positions/'))await sleep(slowPositionGet);
  if(who==='desktop'&&delayPositionPut&&method==='PUT'&&k.startsWith('positions/'))await sleep(250);
  const sourceBase='/remote.php/dav/files/demo/'+(sourceFolder==='.'?'Books/':sourceFolder+'/');
  if(k==='source-list'){
   const response=(name,body)=>'<d:response><d:href>'+sourceBase+encodeURIComponent(name)+'</d:href><d:propstat><d:prop><d:resourcetype>'+(body?'':'<d:collection/>')+'</d:resourcetype><d:getcontentlength>'+(body?.length||0)+'</d:getcontentlength><d:getetag>'+(body?tag(body):'""')+'</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
   return ret(207,'<d:multistatus xmlns:d="DAV:">'+response('',null)+[...sourceFiles].map(([name,body])=>response(name,body)).join('')+'</d:multistatus>',null,sourceBase)
  }
  if(k.startsWith('source/')){
   const name=decodeURIComponent(k.slice(7)),body=sourceFiles.get(name);if(!body)return ret(404);if(etag&&etag!==tag(body))return ret(412);
   if(method==='GET'||method==='HEAD')return ret(200,method==='GET'?body:'',tag(body),sourceBase+encodeURIComponent(name));throw Error('Unexpected raw source mutation '+method)
  }
  if(method==='MKCOL'){if(cloud.has(k))return ret(405);cloud.set(k,null);return ret(201)}
  if(method==='PROPFIND'){
   if(!cloud.has(k))return ret(404);
   const prefix=k?k+'/':'',base='/remote.php/dav/files/demo/MangoReader/'+prefix;
   let xml='<d:multistatus xmlns:d="DAV:"><d:response><d:href>'+base+'</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'+[...cloud.keys()].filter(x=>x!==k&&x.startsWith(prefix)&&!x.slice(prefix.length).includes('/')).map(x=>'<d:response><d:href>/remote.php/dav/files/demo/MangoReader/'+x+(cloud.get(x)?'':'/')+'</d:href><d:propstat><d:prop><d:resourcetype>'+(cloud.get(x)?'':'<d:collection/>')+'</d:resourcetype><d:getcontentlength>'+(cloud.get(x)?.length||0)+'</d:getcontentlength><d:getetag>'+(cloud.get(x)?tag(cloud.get(x)):'""')+'</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')+'</d:multistatus>';
   return ret(207,xml,null,base)
  }
  if(method==='GET')return cloud.get(k)?ret(200,cloud.get(k),tag(cloud.get(k)),'/remote.php/dav/files/demo/MangoReader/'+k):ret(404);
  if(method==='PUT'){if(args.immutable&&cloud.has(k)||etag&&(!cloud.get(k)||tag(cloud.get(k))!==etag))return ret(412);let v=Buffer.from(payload,'base64');cloud.set(k,v);return ret(201,'',tag(v))}
  throw Error('Unsupported '+method)
 }
}
async function explicitImport(p){
 await p.locator('.headmore summary').click();await p.locator('.syncnote button').click();
 await p.locator('#davimport').click();await p.waitForFunction(()=>document.querySelector('#davimportstatus')?.dataset.state==='success'&&document.querySelector('#davimport').textContent==='Импорт книг');await p.locator('#davclose').click();
}
async function start(who,mobile=false,flow='page'){
 let ctx=await browser.newContext({viewport:{width:mobile?390:1180,height:mobile?844:800},hasTouch:mobile,isMobile:mobile}),p=await ctx.newPage();p.setDefaultTimeout(12000);
 const bridge=fixture(who);await ctx.exposeFunction('fixtureNative',bridge);await ctx.addInitScript(({mobile,flow,who,accountKey})=>{if(!localStorage.getItem('readerDavDevice:'+accountKey)){const dev=who==='android-like'?'a1111111-1111-4111-8111-111111111111':who==='desktop'?'a2222222-2222-4222-8222-222222222222':'a3333333-3333-4333-8333-333333333333';localStorage.setItem('readerDavDevice:'+accountKey,dev);localStorage.setItem('readerDavFolder:'+dev,'MangoReader')};window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0};if(mobile&&!localStorage.getItem('prefs'))localStorage.setItem('prefs',JSON.stringify({size:29,margin:4,flow,spread:'one',font:'Georgia'}))},{mobile,flow,who,accountKey});
 await p.goto(url);await p.waitForFunction(()=>document.querySelector('#davstatus')?.dataset.state==='success');await explicitImport(p);return {ctx,p,bridge}
}
const read=(p,bookId=id)=>p.evaluate(bookId=>new Promise((resolve,reject)=>{let r=indexedDB.open(localStorage.getItem('readerActiveLibrary')||'mango-reader-v1',2);r.onsuccess=()=>{let conn=r.result,q=conn.transaction('books').objectStore('books').get(bookId);q.onsuccess=()=>{resolve(q.result);conn.close()};q.onerror=reject}}),bookId);
const records=(ep=ep1)=>[...clouds.get(ep)].filter(([k,v])=>k.endsWith('.json')).map(([k,v])=>[k,JSON.parse(v)]).filter(([k,r])=>Array.isArray(r.books));
const manifestBook=(ep=ep1)=>records(ep).flatMap(([k,r])=>r.books).find(b=>b.id===id);
const latest=()=>records().flatMap(([k,r])=>r.books).filter(b=>b.id===id).sort((a,b)=>b.syncPositionAt-a.syncPositionAt)[0];
async function visibleAnchor(p,a){return p.evaluate(a=>{let page=document.querySelector('#page'),node=page.querySelector('[data-p="'+a.p+'"]');if(!node)return {visible:false,reason:'paragraph missing'};let t=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),left=a.c||0,n;while((n=t.nextNode())&&left>=n.length)left-=n.length;if(!n)return {visible:false,reason:'char missing'};let r=document.createRange();r.setStart(n,Math.min(left,n.length-1));r.setEnd(n,Math.min(n.length,left+1));let rect=r.getBoundingClientRect(),box=page.getBoundingClientRect();return {visible:rect.right>box.left-2&&rect.left<box.right+2&&rect.bottom>box.top-2&&rect.top<box.bottom+2,scroll:page.scrollLeft,clientWidth:page.clientWidth,actualWidth:box.width,gap:parseFloat(getComputedStyle(page).columnGap),absolute:rect.left-box.left+page.scrollLeft,rect:[rect.left,rect.top,rect.width,rect.height],box:[box.left,box.top,box.right,box.bottom]}},a)}
const positionPath='positions/'+id+'.json';
function fastRecord(bookId=id){let v=clouds.get(ep1).get('positions/'+bookId+'.json');return v?JSON.parse(v):null}
function fastTimestamp(bookId=id){let r=fastRecord(bookId);return Math.max(0,...(r?.positionRev?.e||[]).map(e=>e.x?.syncPositionAt||0))}
async function closeDesktop(p){await p.keyboard.press('Escape');await p.waitForFunction(()=>document.body.classList.contains('chrome-open'));await p.keyboard.press('Escape');await p.waitForSelector('#library:not([hidden])')}
async function closeAndroid(p){await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])')}
try {
 const A=await start('desktop');let a=A.p;
 await a.locator('.tile-open').click();await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 for(let i=0;i<6;i++)await a.locator('#page').press('ArrowRight');await until(async()=>(await read(a)).leaf?.spread>=5).catch(async(e)=>{const v=await read(a);console.error('gate diagnostic',v.leaf?.spread,v.readPct,v.syncPositionAt,await a.evaluate(()=>[document.body.className,document.querySelector('#page')?.scrollLeft,document.querySelector('#msg')?.textContent]),calls.slice(-6));throw e});let first=await read(a);
 await closeDesktop(a);await until(()=>fastTimestamp()===first.syncPositionAt);
 ok('closing first book immediately published per-book revision',fastTimestamp()===first.syncPositionAt);
 await until(()=>manifestBook()?.id===id);
 const B=await start('android-like',true),b=B.p;ok('same ordinary source hash on two devices in the same folder',calls.some(c=>c.who==='desktop'&&c.k==='source-list'&&c.sourceFolder==='MangoReader')&&calls.some(c=>c.who==='android-like'&&c.k==='source-list'&&c.sourceFolder==='MangoReader')&&!!(await read(a)).sourcePresence&&!!(await read(b)).sourcePresence);await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 for(let i=0;i<5;i++)await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>first.syncPositionAt);await b.waitForTimeout(300);const remote=await read(b);
 await closeAndroid(b);await until(()=>fastTimestamp()===remote.syncPositionAt);ok('second device publishes latest actual reading before full sync',fastTimestamp()===remote.syncPositionAt);
 // Block the full devices catalog for desktop while a separate selected-book
 // request proceeds. This models a slow Nextcloud response without real data.
 holdFull=true;await a.evaluate(()=>window.dispatchEvent(new Event('online')));await until(()=>fullHeld);
 await a.evaluate(()=>{window.qaParseDone=0;const original=Blob.prototype.arrayBuffer;Blob.prototype.arrayBuffer=async function(){if(this instanceof File&&this.name==='Audit.txt'){await new Promise(r=>setTimeout(r,850));let out=await original.call(this);window.qaParseDone=Date.now();return out}return original.call(this)}});
 const startAt=Date.now(),callStart=calls.length;await a.locator('.tile-open').click();await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 const elapsed=Date.now()-startAt,synced=await read(a),parseDone=await a.evaluate(()=>window.qaParseDone),reqs=calls.slice(callStart).filter(x=>x.who==='desktop'&&x.k===positionPath&&x.method==='GET');
 ok('known book opens at latest remote position despite stalled full catalog',synced.syncPositionAt===remote.syncPositionAt&&fullHeld&&holdFull,{elapsed,remote:remote.leaf,local:synced.leaf});
 ok('fast position request started in parallel with delayed book parsing',reqs.length>=1&&parseDone>0&&reqs[0].at<parseDone,{requests:reqs.length,parseDone,requestAt:reqs[0]?.at});
 ok('full catalog stall does not delay opening past sync budget plus render',elapsed<2700,elapsed);
 ok('actual saved text anchor is visible after cross-device reopen',(await visibleAnchor(a,remote.leaf)).visible);
 await a.setViewportSize({width:1060,height:760});await a.waitForTimeout(180);ok('mere open and resize did not bump position revision',(await read(a)).syncPositionAt===remote.syncPositionAt);
 delayPositionPut=true;await a.locator('#page').press('ArrowRight');await until(async()=>(await read(a)).syncPositionAt>remote.syncPositionAt);let third=await read(a),t=Date.now();
 const closing=closeDesktop(a);await a.waitForFunction(()=>document.querySelector('#position-status')?.dataset.state==='pushing');ok('explicit sync status visible while close awaits 250ms PUT',await a.locator('#position-status').isVisible());await closing;
 ok('library first visible only after delayed fast PUT acknowledged, full catalog still blocked',holdFull&&fastTimestamp()===third.syncPositionAt&&Date.now()-t<2800,{elapsed:Date.now()-t,timestamp:third.syncPositionAt});delayPositionPut=false;
 // A delayed response may safely fix the local anchor while the user has not
 // touched the reader. Initial render stays bounded to the local position.
 await b.waitForTimeout(150);await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 for(let i=0;i<3;i++)await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>third.syncPositionAt);await b.waitForTimeout(180);let fourth=await read(b);
 await closeAndroid(b);await until(()=>fastTimestamp()===fourth.syncPositionAt);
 slowPositionGet=3600;await a.waitForTimeout(130);let timeoutStart=Date.now(),beforeLateCalls=calls.length;await a.locator('.tile-open').click();await a.waitForSelector('#opening-position[open]');
 for(const key of ['ArrowRight','ArrowLeft','PageDown','PageUp','End','Home'])await a.keyboard.press(key);
 await a.mouse.move(900,320);await a.mouse.wheel(0,600);await a.mouse.click(900,320);await a.waitForTimeout(200);
 ok('during address-specific pull page controls unavailable and local position untouched',await a.locator('#reader').isHidden()&&await a.locator('#reader').evaluate(e=>e.inert)&&(await read(a)).syncPositionAt===third.syncPositionAt);
 await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 let timeoutElapsed=Date.now()-timeoutStart,timeoutLocal=await read(a);
 ok('first interactive frame uses remote position after slow GET',timeoutElapsed>=3500&&timeoutLocal.syncPositionAt===fourth.syncPositionAt,{elapsed:timeoutElapsed,stamp:timeoutLocal.syncPositionAt});
 await until(async()=>(await read(a)).syncPositionAt===fourth.syncPositionAt);await until(async()=>(await visibleAnchor(a,fourth.leaf)).visible);
 ok('validated late response safely restores actual remote anchor without interaction',(await read(a)).syncPositionAt===fourth.syncPositionAt&&(await visibleAnchor(a,fourth.leaf)).visible);
 ok('late success status appears only after confirmed applied revision',await a.locator('#position-status').getAttribute('data-state')==='updated');
 ok('mere open plus late correction does not publish unsolicited position',!calls.slice(beforeLateCalls).some(c=>c.who==='desktop'&&c.method==='PUT'&&c.k===positionPath));
 slowPositionGet=0;await closeDesktop(a);await a.waitForTimeout(150);
 // A second delayed result arrives only after explicit navigation: no jump.
 await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 for(let i=0;i<3;i++)await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>fourth.syncPositionAt);await b.waitForTimeout(180);let fifth=await read(b);
 await closeAndroid(b);await until(()=>fastTimestamp()===fifth.syncPositionAt);
 slowPositionGet=11000;await a.locator('.tile-open').click();await a.waitForSelector('#opening-position[open]');await a.locator('#opening-cancel').click();await a.waitForSelector('#library:not([hidden])');await a.waitForTimeout(180);
 ok('cancel returns to library without changing position',!await a.locator('#opening-position').isVisible()&&(await read(a)).syncPositionAt===fourth.syncPositionAt);
 const fallbackAt=Date.now();await a.locator('.tile-open').click();await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 ok('bounded fallback to durable local place on slow/unavailable server',Date.now()-fallbackAt>=7900&&Date.now()-fallbackAt<10800&&(await read(a)).syncPositionAt===fourth.syncPositionAt);
 ok('timeout failure visible; no stale initial revision uploaded',await a.locator('#position-status').isVisible()&&['error','offline'].includes(await a.locator('#position-status').getAttribute('data-state'))&&fastTimestamp()===fifth.syncPositionAt);
 await a.locator('#page').press('ArrowRight');await until(async()=>(await read(a)).syncPositionAt>fourth.syncPositionAt);let actual=await read(a);await a.waitForTimeout(3500);
 ok('expired or cancelled response cannot jump active reader',(await read(a)).syncPositionAt===actual.syncPositionAt&&(await visibleAnchor(a,actual.leaf)).visible);
 slowPositionGet=0;await until(()=>fastTimestamp()>=actual.syncPositionAt);
 // Resume visibility without closing the book. A different device reads a
 // causally newer place; the visible app receives a fresh guarded ticket.
 await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 const observed=await read(b);await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>observed.syncPositionAt);let resumed=await read(b);await closeAndroid(b);await until(()=>fastTimestamp()===resumed.syncPositionAt);
 const resumeStart=calls.length;
 await a.evaluate(()=>{let hidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('mango-native-background'));hidden=true;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('mango-native-foreground'));hidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'))});
 await until(async()=>(await read(a)).syncPositionAt===resumed.syncPositionAt);await until(async()=>(await visibleAnchor(a,resumed.leaf)).visible);
 ok('visibility resume while book remains open safely applies latest remote anchor',(await read(a)).syncPositionAt===resumed.syncPositionAt&&(await visibleAnchor(a,resumed.leaf)).visible);
 await a.waitForTimeout(300);
 ok('native/DOM/window foreground burst coalesces one selected-book GET',calls.slice(resumeStart).filter(c=>c.who==='desktop'&&c.method==='GET'&&c.k===positionPath).length===1,calls.slice(resumeStart).filter(c=>c.who==='desktop'&&c.method==='GET'&&c.k===positionPath));
 // Explicit retry after a pull error must use a fresh baseline rather than the
 // interaction epoch belonging to an older ticket.
 await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>resumed.syncPositionAt);const retryTarget=await read(b);await closeAndroid(b);await until(()=>fastTimestamp()===retryTarget.syncPositionAt);
 let failedPullStart=calls.length;failPositionGet=true;await a.evaluate(()=>{let hidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});hidden=true;document.dispatchEvent(new Event('visibilitychange'));hidden=false;document.dispatchEvent(new Event('visibilitychange'))});
 await until(()=>calls.slice(failedPullStart).some(c=>c.who==='desktop'&&c.method==='GET'&&c.k===positionPath));
 await a.waitForFunction(()=>['error','offline'].includes(document.querySelector('#position-status')?.dataset.state)&&!document.querySelector('.position-sync-retry')?.hidden);ok('failed fast pull shows a retryable non-success status',await a.locator('.position-sync-retry').isVisible(),await a.locator('#position-status').getAttribute('title'));
 let retryStart=calls.length;failPositionGet=false;await a.locator('.position-sync-retry').click();await until(()=>calls.slice(retryStart).some(c=>c.who==='desktop'&&c.method==='GET'&&c.k===positionPath));await until(async()=>(await read(a)).syncPositionAt===retryTarget.syncPositionAt);await until(async()=>(await visibleAnchor(a,retryTarget.leaf)).visible);
 ok('explicit retry uses a fresh ticket and safely applies latest anchor',(await read(a)).syncPositionAt===retryTarget.syncPositionAt&&(await visibleAnchor(a,retryTarget.leaf)).visible);
 actual=await read(a);
 // Cold app startup with slow vault init: cached book can open at 2.5s,
 // later account readiness still starts the selected-book pull inside 8s.
 await closeDesktop(a);await a.close();holdFull=false;releaseFull?.();
 await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 let coldBefore=await read(b);await b.locator('#page').press('ArrowRight');await until(async()=>(await read(b)).syncPositionAt>coldBefore.syncPositionAt);const coldRemote=await read(b);await closeAndroid(b);await until(()=>fastTimestamp()===coldRemote.syncPositionAt);
 slowVault=true;a=await A.ctx.newPage();await a.goto(url);await a.waitForSelector('.tile-open');const coldStart=Date.now();
 await a.locator('.tile-open').click();await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 ok('cold vault waits for confirmed place before navigation',Date.now()-coldStart>=3500&&(await read(a)).syncPositionAt===coldRemote.syncPositionAt,{elapsed:Date.now()-coldStart});
 await until(async()=>(await read(a)).syncPositionAt===coldRemote.syncPositionAt);await until(async()=>(await visibleAnchor(a,coldRemote.leaf)).visible);
 ok('late vault initialization starts guarded pull and restores exact remote anchor',(await read(a)).syncPositionAt===coldRemote.syncPositionAt&&(await visibleAnchor(a,coldRemote.leaf)).visible);slowVault=false;actual=await read(a);
 // Explicit offline close: the library appears bounded with an honest
 // pending/error status, never a success until the retry really commits.
 offline.add('desktop');await a.locator('#page').press('ArrowRight');await until(async()=>(await read(a)).syncPositionAt>actual.syncPositionAt);const offlineClose=await read(a),closeAt=Date.now();await closeDesktop(a);
 await a.waitForFunction(()=>['pending','offline','error'].includes(document.querySelector('#position-status')?.dataset.state)&&!document.querySelector('.position-sync-retry')?.hidden);
 ok('offline close opens library bounded with pending non-success, not fake ACK',Date.now()-closeAt<3800&&fastTimestamp()<offlineClose.syncPositionAt&&await a.locator('#position-status').isVisible(),{elapsed:Date.now()-closeAt});
 offline.delete('desktop');await a.locator('.position-sync-retry').click();await until(()=>fastTimestamp()===offlineClose.syncPositionAt);
 ok('explicit retry of offline close publishes exact saved revision',fastTimestamp()===offlineClose.syncPositionAt);
 await a.locator('.tile-open').click();await a.waitForSelector('#reader:not([hidden]):not([inert])');await a.waitForFunction(()=>document.querySelector('#msg').textContent==='');actual=await read(a);
 // Verify offline pagehide does not lose local revision.
 offline.add('desktop');await a.locator('#page').press('ArrowRight');await until(async()=>(await read(a)).syncPositionAt>actual.syncPositionAt);let offlineRevision=await read(a);
 await a.evaluate(()=>window.dispatchEvent(new Event('pagehide')));await a.close();const a2=await A.ctx.newPage();await a2.goto(url);await a2.waitForSelector('#library:not([hidden])');await until(async()=>(await read(a2))?.syncPositionAt===offlineRevision.syncPositionAt);
 ok('forced offline close preserves exact reading revision in local storage',fastTimestamp()<offlineRevision.syncPositionAt&&(await read(a2)).syncPositionAt===offlineRevision.syncPositionAt);
 offline.delete('desktop');await a2.evaluate(()=>window.dispatchEvent(new Event('online')));await until(()=>fastTimestamp()===offlineRevision.syncPositionAt);
 ok('automatic fast outbox retry after restart pushes exact pending revision',fastTimestamp()===offlineRevision.syncPositionAt);
 // The deliberately timed-out concurrent reading above may leave two
 // causal alternatives; perform one actual turn AFTER observing the merged
 // revision so the following third-device case has a unique causal winner.
 await a2.locator('.tile-open').click();await a2.waitForSelector('#reader:not([hidden]):not([inert])');await a2.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 let prior=await read(a2);await a2.locator('#page').press('ArrowRight');await until(async()=>(await read(a2)).syncPositionAt>prior.syncPositionAt);const causalLatest=await read(a2);
 await closeDesktop(a2);await until(()=>fastTimestamp()===causalLatest.syncPositionAt);
 // Third independent device uses continuous scrolling, then a paged device
 // resumes its character anchor rather than the old viewport page number.
 const C=await start('third-device',true,'scroll'),c=C.p;await c.locator('.tile-open').click();await c.waitForSelector('#reader:not([hidden]):not([inert])');await c.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 let scrollStart=await read(c);ok('third device scroll mode restores latest canonical character',scrollStart.syncPositionAt===causalLatest.syncPositionAt&&(await visibleAnchor(c,causalLatest.leaf)).visible);
 await c.locator('#page').press('ArrowDown');await until(async()=>(await read(c)).syncPositionAt>scrollStart.syncPositionAt);let scrollMove=await read(c);await closeAndroid(c);await until(()=>fastTimestamp()===scrollMove.syncPositionAt);
 await b.waitForTimeout(100);await b.locator('.tile-open').click();await b.waitForSelector('#reader:not([hidden]):not([inert])');await b.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 ok('third-device scroll revision resumes exact visible anchor in paged reader',(await read(b)).syncPositionAt===scrollMove.syncPositionAt&&(await visibleAnchor(b,scrollMove.leaf)).visible);
 await closeAndroid(b);
 // Fixed-layout PDF position uses actual sheet index. It must not be interpreted
 // as EPUB char/page number when fast position crosses to a single-page device.
 const streams=Array.from({length:6},(_,i)=>'BT /F1 14 Tf 10 110 Td (Synthetic sheet '+(i+1)+') Tj ET'),objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [ '+streams.map((_,i)=>(3+i*2)+' 0 R').join(' ')+' ] /Count 6 >>'];
 streams.forEach((v,i)=>{objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 140] /Resources << /Font << /F1 15 0 R >> >> /Contents '+(4+i*2)+' 0 R >>','<< /Length '+v.length+' >>\nstream\n'+v+'\nendstream')});objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
 let pdf='%PDF-1.4\n',offset=[0];objects.forEach((v,i)=>{offset.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+v+'\nendobj\n'});let pos=pdf.length;pdf+='xref\n0 '+offset.length+'\n0000000000 65535 f \n'+offset.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offset.length+' /Root 1 0 R >>\nstartxref\n'+pos+'\n%%EOF';const pdfBytes=Buffer.from(pdf),pdfId=createHash('sha256').update(pdfBytes).digest('hex');
 await a2.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('mango-native-background'))});
 await a2.waitForTimeout(1200);
 const libraryResumeStart=calls.length;sourceFiles.set('Synthetic sheets.pdf',pdfBytes);
 await a2.evaluate(()=>{window.dispatchEvent(new Event('mango-native-foreground'));window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'))});await a2.waitForTimeout(500);ok('return to library refreshes metadata without discovering sources',!calls.slice(libraryResumeStart).some(c=>c.k==='source-list'));await explicitImport(a2);await a2.waitForSelector('.tile-open:has-text("Synthetic sheets")',{timeout:12000});
 ok('explicit import discovers PDF after metadata-only resume',calls.slice(libraryResumeStart).some(c=>c.who==='desktop'&&c.k==='source-list'));await a2.locator('.tile-open').filter({hasText:'Synthetic sheets'}).click();await a2.waitForSelector('#page canvas');await a2.waitForFunction(()=>document.querySelector('#msg').textContent==='');await a2.locator('#page').press('ArrowRight');await until(async()=>(await read(a2,pdfId))?.idx>0);let pdfPosition=await read(a2,pdfId);await closeDesktop(a2);await until(()=>fastTimestamp(pdfId)===pdfPosition.syncPositionAt&&records().some(([k,r])=>r.books.some(m=>m.id===pdfId)));
 await c.evaluate(()=>window.dispatchEvent(new Event('online')));await explicitImport(c);await c.waitForSelector('.tile-open:has-text("Synthetic sheets")');
 await c.locator('.tile-open').filter({hasText:'Synthetic sheets'}).click();await c.waitForSelector('#page canvas');await c.waitForFunction(()=>document.querySelector('#msg').textContent==='');
 let pdfRestored=await read(c,pdfId);ok('PDF fast position restores actual sheet across desktop spread and single-page device',pdfRestored.idx===pdfPosition.idx&&pdfRestored.syncPositionAt===pdfPosition.syncPositionAt,{idx:pdfRestored.idx});
 await A.ctx.close();await B.ctx.close();await C.ctx.close();console.log('TOTAL '+calls.length+' synthetic DAV commands')
}finally{holdFull=false;releaseFull?.();await browser.close();server.close()}
