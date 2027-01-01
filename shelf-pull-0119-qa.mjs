// Real compiled library, actual CDP touch + Playwright wheel input, synthetic Tauri DAV.
// No user profile, files or Nextcloud.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {createHash} from 'node:crypto';
const dir=path.resolve(process.env.READER_QA_DIST||'dist');
const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let checks=0;const same=(v,w,label)=>{assert.deepEqual(v,w,label);console.log('PASS '+label);checks++};
const ok=(value,label)=>{assert.ok(value,label);console.log('PASS '+label);checks++};
const endpoint='https://pull-fixture.invalid/remote.php/dav/files/demo/',sourcePath=new URL(endpoint).pathname;
const bookName='Fixture.txt',bookBytes=Buffer.from(Array.from({length:60},(_,i)=>'Synthetic paragraph '+i+'. '+('A synthetic test book for Reader pull gestures. '.repeat(5))).join('\n\n'));
async function go({configured,dark,desktop=false,withBook=false}){
 const ctx=await browser.newContext({viewport:{width:desktop?1180:390,height:desktop?780:844},isMobile:!desktop,hasTouch:!desktop,reducedMotion:'reduce'}),p=await ctx.newPage();
 const cdp=await ctx.newCDPSession(p);let scans=0,sourceScans=0,hold=null,pending,started=false;
 const data=new Map([['',null],['books',null],['devices',null]]);
 const ret=(status,bytes='',path=null,etag=null)=>({status,body:Buffer.from(bytes).toString('base64'),path,etag});
 const tag=b=>'"'+createHash('sha256').update(b).digest('hex')+'"';
 const row=(href,b)=>'<d:response><d:href>'+href+'</d:href><d:propstat><d:prop><d:resourcetype>'+(b?'':'<d:collection/>')+'</d:resourcetype><d:getcontentlength>'+(b?.length||0)+'</d:getcontentlength><d:getetag>'+(b?tag(b):'""')+'</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
 const list=(href,entries='')=>ret(207,'<d:multistatus xmlns:d="DAV:">'+row(href,null)+entries+'</d:multistatus>',href);
 await ctx.exposeFunction('pullFixture',async(cmd,a)=>{
  if(cmd==='reader_vault_status')return {available:true,configured,...(configured?{endpoint,user:'demo'}:{})};
  if(cmd==='battery_percent'||cmd==='reader_update_check')return null;
  if(cmd==='reader_dav_probe')return {ok:true,status:401,message:'Synthetic HTTPS'};
  if(cmd!=='reader_dav_stored')throw Error('not supported by fixture: '+cmd);
  assert.equal(a.expectedEndpoint,endpoint);const k=a.path,m=a.method;
  const sourceBase=sourcePath+(a.sourceFolder&&a.sourceFolder!=='.'?a.sourceFolder+'/':'');
  if(k==='source-list'){sourceScans++;return list(sourceBase,withBook?row(sourceBase+bookName,bookBytes):'')}
  if(k==='source/'+bookName&&withBook&&(m==='GET'||m==='HEAD'))return ret(200,m==='GET'?bookBytes:'',sourceBase+bookName,tag(bookBytes));
  if(k==='devices'&&m==='PROPFIND'){scans++;if(hold){started=true;await hold;hold=null}}
  const base=sourceBase+'Mango%20Reader/';
  if(m==='PROPFIND'){if(!data.has(k))return ret(404);let prefix=k?k+'/':'';return list(base+prefix,[...data].filter(([n])=>n!==k&&n.startsWith(prefix)&&!n.slice(prefix.length).includes('/')).map(([n,b])=>row(base+n+(b?'':'/'),b)).join(''))}
  if(m==='GET'){let b=data.get(k);return b?ret(200,b,base+k,tag(b)):ret(404)}
  if(m==='MKCOL'){data.set(k,null);return ret(201)}
  if(m==='PUT'){let b=Buffer.from(a.payload||'','base64');data.set(k,b);return ret(201,'',base+k,tag(b))}
  throw Error('unsupported DAV '+m)
 });
 await ctx.addInitScript(({dark})=>{localStorage.setItem('prefs',JSON.stringify({uiTheme:dark?'dark':'light'}));window.__TAURI_INTERNALS__={invoke:(c,a)=>window.pullFixture(c,a),transformCallback:()=>0}},{dark});
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.waitForSelector('#shelf-pull',{state:'attached'});if(configured)await p.waitForFunction(()=>document.querySelector('#davstatus')?.dataset.state==='success');
 const point=(x,y)=>[{x,y,id:1,radiusX:2,radiusY:2,force:1}];
 async function event(type,x,y){await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:point(x,y)});await delay(22)}
 async function drag(dx,dy,finish='touchEnd'){
  await event('touchStart',180,365);for(let n=1;n<=6;n++)await event('touchMove',180+dx*n/6,365+dy*n/6);
  if(finish)await event(finish)
 }
 async function wheel(dy,dx=0,count=1){await p.mouse.move(350,350);for(let n=0;n<count;n++){await p.mouse.wheel(dx,dy);await delay(32)}}
 const hidden=()=>p.locator('#shelf-pull').evaluate(e=>e.hidden);
 return {ctx,p,cdp,scans:()=>scans,sourceScans:()=>sourceScans,started:()=>started,lock:()=>{started=false;hold=new Promise(r=>pending=r)},unlock:()=>pending?.(),event,drag,wheel,hidden}
}
const spacer=async p=>{await p.evaluate(()=>{let s=document.createElement('div');s.id='pull-fixture-spacer';s.style.height='2000px';document.body.append(s);window.scrollTo(0,420)})};
const resetScroll=async p=>{await p.evaluate(()=>{document.querySelector('#pull-fixture-spacer')?.remove();window.scrollTo(0,0)})};
const idle=()=>delay(320);
const looksGood=panel=>panel.evaluate(e=>{let s=getComputedStyle(e),b=getComputedStyle(document.body),r=e.getBoundingClientRect();return s.backgroundColor===b.backgroundColor&&s.justifyContent==='center'&&r.top>=-1&&r.top<2&&s.pointerEvents==='none'});
const waitDAV=async a=>{for(let i=0;i<100&&!a.started();i++)await delay(30);ok(a.started(),'pull requests real devices PROPFIND');};
try{
 for(const dark of [false,true]){
  const a=await go({configured:true,dark}),{p}=a,base=a.scans(),panel=p.locator('#shelf-pull');
  same(await p.evaluate(()=>getComputedStyle(document.documentElement).overscrollBehavior),'none','UA viewport overscroll disabled');
  await a.drag(0,40);await a.drag(-110,5);await a.drag(111,4);await a.drag(0,-95);await a.drag(0,110,'touchCancel');same(a.scans(),base,'subthreshold, left/right, upward, cancelled: no forced sync');
  await spacer(p);await a.drag(0,110);same(a.scans(),base,'ordinary mid-page touch scroll does not trigger');await resetScroll(p);
  a.lock();await a.drag(0,112,null);same(await panel.getAttribute('data-phase'),'armed','top drag arms before release');same(a.scans(),base,'no network before release');
  ok(await looksGood(panel),'panel matches theme, top center, nonblocking');await a.event('touchEnd');
  await p.waitForFunction(()=>document.querySelector('#shelf-pull').dataset.phase==='busy');await waitDAV(a);
  await a.drag(0,115);same(a.scans(),base+1,'no duplicate touch request during sync');ok(await panel.evaluate(e=>getComputedStyle(e.querySelector('i')).animationName==='none'),'reduced-motion: spinner remains still');
  a.unlock();await p.waitForFunction(()=>document.querySelector('#shelf-pull').hidden);
  same(a.sourceScans(),0,'touch refresh only reads data, not source books');
  await a.ctx.setOffline(true);await a.drag(0,112);same(await panel.textContent(),'Нет соединения','offline does not claim success');same(a.scans(),base+1,'offline does not issue DAV');
  await a.ctx.close()
 }
 for(const dark of [false,true]){
  const a=await go({configured:true,dark,desktop:true}),{p}=a,base=a.scans(),panel=p.locator('#shelf-pull');
  await a.wheel(-1200);await idle();same(a.scans(),base,'desktop large single notch: no sync');ok(await a.hidden(),'large single notch leaves panel hidden');
  await a.wheel(-240,0,2);await idle();same(a.scans(),base,'two notches: below threshold');await a.wheel(-6,0,4);await idle();same(a.scans(),base,'small trackpad motion: below threshold');
  await a.wheel(-120,200,4);await idle();await a.wheel(200,0,4);await idle();same(a.scans(),base,'horizontal and downward wheel: no sync');
  await a.wheel(-120,0,3);await a.wheel(200);await idle();same(a.scans(),base,'reverse before release cancels');
  await spacer(p);await a.wheel(-800);await a.wheel(-240,0,4);await idle();same(await p.evaluate(()=>window.scrollY),0,'mid-page wheel reached top');same(a.scans(),base,'ordinary wheel burst from mid-page does not sync');await resetScroll(p);
  a.lock();await a.wheel(-120,0,2);same(await panel.getAttribute('data-phase'),'pull','desktop repeated upward wheel previews');
  await a.wheel(-120);same(await panel.getAttribute('data-phase'),'armed','desktop threshold reached; wait for release gap');same(a.scans(),base,'no data requests while wheel held');
  ok(await looksGood(panel),'desktop panel matches theme, top center, nonblocking');
  await p.waitForFunction(()=>document.querySelector('#shelf-pull').dataset.phase==='busy');await waitDAV(a);
  await a.wheel(-120,0,5);await idle();same(a.scans(),base+1,'desktop repeated wheel while busy: no duplicate');
  ok(await panel.evaluate(e=>getComputedStyle(e.querySelector('i')).animationName==='none'),'desktop reduced-motion spinner remains still');
  a.unlock();await p.waitForFunction(()=>document.querySelector('#shelf-pull').hidden);same(a.sourceScans(),0,'wheel refresh only reads data, not source books');
  await a.ctx.setOffline(true);await a.wheel(-120,0,3);await p.waitForFunction(()=>document.querySelector('#shelf-pull').dataset.phase==='error');same(await panel.textContent(),'Нет соединения','desktop offline error');same(a.scans(),base+1,'desktop offline does not issue DAV');await a.ctx.close()
 }
 const local=await go({configured:false,dark:false});await local.drag(0,112);same(local.scans(),0,'unconfigured touch: no request');ok(await local.hidden(),'unconfigured touch: no false sync indicator');
 await local.ctx.close();const localPc=await go({configured:false,dark:false,desktop:true});await localPc.wheel(-120,0,4);await idle();same(localPc.scans(),0,'unconfigured desktop: no request');ok(await localPc.hidden(),'unconfigured desktop: no false sync indicator');await localPc.ctx.close();
 const reader=await go({configured:true,dark:false,desktop:true,withBook:true}),{p}=reader;
 await p.locator('.headmore summary').click();await p.locator('.syncnote button').click();await p.locator('#davimport').click();await p.waitForSelector('#davimportstatus[data-state=success]');await p.locator('#davclose').click();
 await p.locator('.tile-open').first().click();await p.waitForSelector('#reader:not([hidden]):not([inert])');await p.waitForFunction(()=>document.body.classList.contains('reading'));
 const scansBefore=reader.scans(),filesBefore=reader.sourceScans();
 await reader.wheel(-120,0,4);await idle();same(reader.scans(),scansBefore,'actual open book: no data refresh by wheel');same(reader.sourceScans(),filesBefore,'actual open book: no book import by wheel');ok(await reader.hidden(),'actual open book: no pull panel');await reader.ctx.close();
 console.log(checks+' PASS shelf pull checks');
}finally{await browser.close();server.close()}
