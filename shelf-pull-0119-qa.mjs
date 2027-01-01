// Real compiled library, synthetic Tauri transport. No user's profile, files or Nextcloud.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {createHash} from 'node:crypto';
const dir=path.resolve(process.env.READER_QA_DIST||'dist');
const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const delay=ms=>new Promise(r=>setTimeout(r,ms)),ok=(value,label)=>{assert.ok(value,label);console.log('PASS '+label)};
let checks=0;const same=(v,w,label)=>{assert.deepEqual(v,w,label);console.log('PASS '+label);checks++};
const endpoint='https://pull-fixture.invalid/remote.php/dav/files/demo/',sourcePath=new URL(endpoint).pathname;
async function go({configured,dark}){
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'}),p=await ctx.newPage();
 const cdp=await ctx.newCDPSession(p);let scans=0,hold=null,pending,started=false;
 const data=new Map([['',null],['books',null],['devices',null]]);
 const ret=(status,bytes='',path=null,etag=null)=>({status,body:Buffer.from(bytes).toString('base64'),path,etag});
 const tag=b=>'"'+createHash('sha256').update(b).digest('hex')+'"';
 const row=(href,b)=>'<d:response><d:href>'+href+'</d:href><d:propstat><d:prop><d:resourcetype>'+(b?'':'<d:collection/>')+'</d:resourcetype><d:getcontentlength>'+(b?.length||0)+'</d:getcontentlength><d:getetag>'+(b?tag(b):'""')+'</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
 const list=(href,entries='')=>ret(207,'<d:multistatus xmlns:d="DAV:">'+row(href,null)+entries+'</d:multistatus>',href);
 await ctx.exposeFunction('pullFixture',async(cmd,a)=>{
  if(cmd==='reader_vault_status')return {available:true,configured,...(configured?{endpoint,user:'demo'}:{})};
  if(cmd==='battery_percent'||cmd==='reader_update_check')return null;
  if(cmd!=='reader_dav_stored')throw Error('not supported by fixture: '+cmd);
  assert.equal(a.expectedEndpoint,endpoint);const k=a.path,m=a.method;
  if(k==='source-list'){scans++;if(hold){started=true;await hold;hold=null}return list(sourcePath)}
  const base=sourcePath+'Mango%20Reader/';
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
 const hidden=()=>p.locator('#shelf-pull').evaluate(e=>e.hidden);
 return {ctx,p,cdp,scans:()=>scans,started:()=>started,lock:()=>{hold=new Promise(r=>pending=r)},unlock:()=>pending?.(),event,drag,hidden}
}
try{
 for(const dark of [false,true]){
  const a=await go({configured:true,dark}),{p}=a,base=a.scans(),panel=p.locator('#shelf-pull');
  same(await p.evaluate(()=>getComputedStyle(document.documentElement).overscrollBehavior),'none','UA viewport overscroll disabled');
  await a.drag(0,40);await a.drag(-110,5);await a.drag(111,4);await a.drag(0,-95);await a.drag(0,110,'touchCancel');same(a.scans(),base,'subthreshold, left/right, upward, cancelled: no forced scan');
  await p.evaluate(()=>{let s=document.createElement('div');s.id='pull-fixture-spacer';s.style.height='2000px';document.body.append(s);window.scrollTo(0,420)});await a.drag(0,110);same(a.scans(),base,'ordinary mid-page scroll does not trigger');await p.evaluate(()=>{document.querySelector('#pull-fixture-spacer').remove();window.scrollTo(0,0)});
  a.lock();await a.drag(0,112,null);same(await panel.getAttribute('data-phase'),'armed','top drag arms before release');same(a.scans(),base,'no network before release');
  ok(await panel.evaluate(e=>{let s=getComputedStyle(e),b=getComputedStyle(document.body),r=e.getBoundingClientRect();return s.backgroundColor===b.backgroundColor&&s.justifyContent==='center'&&r.top>=-1&&r.top<2&&s.pointerEvents==='none'}),'panel matches theme, top center, nonblocking');await a.event('touchEnd');
  await p.waitForFunction(()=>document.querySelector('#shelf-pull').dataset.phase==='busy');for(let i=0;i<100&&!a.started();i++)await delay(30);ok(a.started(),'pull requests real DAV source-list');await a.drag(0,115);same(a.scans(),base+1,'no duplicate request during sync');ok(await panel.evaluate(e=>getComputedStyle(e.querySelector('i')).animationName==='none'),'reduced-motion: spinner remains still');
  a.unlock();await p.waitForFunction(()=>document.querySelector('#shelf-pull').hidden);
  await a.ctx.setOffline(true);await a.drag(0,112);same(await panel.textContent(),'Нет соединения','offline does not claim success');same(a.scans(),base+1,'offline does not issue DAV');
  await a.ctx.close()
 }
 const local=await go({configured:false,dark:false});await local.drag(0,112);same(local.scans(),0,'unconfigured: no request');ok(await local.hidden(),'unconfigured: no false sync indicator');
 await local.ctx.close();console.log('PASS shelf pull suite');
}finally{await browser.close();server.close()}
