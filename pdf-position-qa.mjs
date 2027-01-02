// Compiled app, original PDF, two isolated contexts and synthetic WebDAV only.
import {chromium} from 'playwright-core';import {syntheticPdf} from './pdf-fixture.mjs';import {pdfPositionFraction} from './reading-progress.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';import {createHash} from 'node:crypto';
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const ep1='https://account-a.synthetic.invalid/remote.php/dav/files/demo/',ep2='https://account-b.synthetic.invalid/remote.php/dav/files/demo/';
const shared=()=>new Map([['',null],['books',null],['devices',null]]);
let clouds=new Map([[ep1,shared()],[ep2,shared()]]),calls=[],offline=new Set(),holdFull=false,fullHeld=false,releaseFull=null,slowPositionGet=0,delayPositionPut=false,slowVault=false,failPositionGet=false;const legacy=shared(),sub=ep1+'Books/';
const bytes=syntheticPdf(18);
const sourceFiles=new Map([['Synthetic position.pdf',bytes]]);const accountKey=createHash('sha256').update(ep1+'MangoReader/\0fixture').digest('hex');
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
  if(['battery_percent','reader_set_keep_awake','reader_keep_screen_on','reader_set_brightness'].includes(cmd))return null;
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
 const bridge=fixture(who);await ctx.exposeFunction('fixtureNative',bridge);await ctx.addInitScript(({mobile,flow,who,accountKey})=>{if(!localStorage.getItem('readerDavDevice:'+accountKey)){const dev=who==='android-like'?'a1111111-1111-4111-8111-111111111111':who==='desktop'?'a2222222-2222-4222-8222-222222222222':'a3333333-3333-4333-8333-333333333333';localStorage.setItem('readerDavDevice:'+accountKey,dev);localStorage.setItem('readerDavFolder:'+dev,'MangoReader')};window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0};if(!localStorage.getItem('prefs'))localStorage.setItem('prefs',JSON.stringify({pdfFlow:'scroll',pdfZoom:mobile?'1.5':'fit',spread:'one',counterMode:'percent'}))},{mobile,flow,who,accountKey});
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

const open=async p=>{await p.locator('.tile-open').click();await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert&&!!document.querySelector('#page canvas'));await p.waitForTimeout(330)};
async function menu(p){if(!await p.locator('#reader-menu').isVisible()){if(await p.locator('#reader-menu-toggle').getAttribute('aria-expanded')==='true')await p.locator('#reader-menu-toggle').click();await p.locator('#reader-menu-toggle').click()}}
async function jump(p,i){await menu(p);await p.locator('#toc-open').click();await p.locator('#pdf-page-jump').fill(String(i+1));await p.locator('#pdf-jump-go').click();await p.waitForFunction(i=>document.querySelector('#section').value===String(i)&&!!document.querySelector('[data-pdfpage="'+i+'"] canvas'),i);await p.waitForTimeout(250)}
const fraction=(p,i)=>p.evaluate(i=>{const c=document.querySelector('#page').getBoundingClientRect(),r=document.querySelector('[data-pdfpage="'+i+'"] .pdf-sheet').getBoundingClientRect();return (c.top-r.top)/r.height},i);
const scroll=async(p,y)=>{const box=await p.locator('#page').boundingBox();await p.mouse.move(box.x+box.width*.5,box.y+box.height*.45);await p.mouse.wheel(0,y);await p.waitForTimeout(600)};
const localZoom=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('prefs')).pdfZoom);
try{
 const A=await start('desktop'),a=A.p;await open(a);await jump(a,3);let before=await read(a);await scroll(a,170);await until(async()=>pdfPositionFraction(await read(a))>.05);let first=await read(a);
 ok('actual wheel scroll saves within the original PDF sheet',first.idx===3&&pdfPositionFraction(first)>.05&&pdfPositionFraction(first)<.8&&first.syncPositionAt>before.syncPositionAt,{idx:first.idx,fraction:pdfPositionFraction(first),measured:await fraction(a,3)});
 ok('durable fractional coordinate agrees with actual sheet',Math.abs(await fraction(a,3)-pdfPositionFraction(first))<.012);
 await closeDesktop(a);await until(()=>fastTimestamp()===first.syncPositionAt);const wire=fastRecord();ok('per-book WebDAV position stores native normalized location only',wire.positionRev.e.some(e=>e.x.idx===3&&Math.abs(e.x.leaf.r-pdfPositionFraction(first))<.0001)&&!JSON.stringify(wire).includes('pdfZoom'));
 const B=await start('android-like',true),b=B.p;await open(b);let remote=await read(b);ok('different viewport restores exact original sheet and fractional page position before opening gate releases',remote.idx===3&&Math.abs(pdfPositionFraction(remote)-pdfPositionFraction(first))<.0001&&Math.abs(await fraction(b,3)-pdfPositionFraction(first))<.012,{local:pdfPositionFraction(remote),measured:await fraction(b,3)});
 ok('zoom and device settings remain local',await localZoom(a)==='fit'&&await localZoom(b)==='1.5');
 await menu(b);await b.locator('#aa').click();await b.locator('#pdf-zoom-in').click();await b.evaluate(()=>window.mangoAndroidBack());await b.waitForTimeout(350);ok('zoom operation cannot create a synchronized position revision',(await read(b)).syncPositionAt===first.syncPositionAt&&await localZoom(b)==='1.75');
 await b.setViewportSize({width:667,height:390});await b.waitForTimeout(400);ok('rotation/resize cannot create a synchronized position revision',(await read(b)).syncPositionAt===first.syncPositionAt);await b.setViewportSize({width:390,height:844});await b.waitForTimeout(300);
 await menu(b);await b.locator('#aa').click();await b.locator('[data-reader-flow=page]').click();await b.waitForFunction(()=>!document.body.classList.contains('pdf-continuous'));if(await b.locator('#tools').isVisible())await b.evaluate(()=>window.mangoAndroidBack());ok('paged mode preserves synced fraction while no page turn occurs',(await read(b)).syncPositionAt===first.syncPositionAt&&pdfPositionFraction(await read(b))===pdfPositionFraction(first));
 await menu(b);await b.locator('#aa').click();await b.locator('[data-reader-flow=scroll]').click();await b.waitForFunction(()=>document.body.classList.contains('pdf-continuous'));if(await b.locator('#tools').isVisible())await b.evaluate(()=>window.mangoAndroidBack());await b.waitForTimeout(300);ok('back to continuous restores previous normalized fraction',Math.abs(await fraction(b,3)-pdfPositionFraction(first))<.012);
 await scroll(b,125);await until(async()=>(await read(b)).syncPositionAt>first.syncPositionAt);const second=await read(b);ok('second device records new progress within same page',second.idx===3&&pdfPositionFraction(second)>pdfPositionFraction(first));await closeAndroid(b);await until(()=>fastTimestamp()===second.syncPositionAt);
 await open(a);const now=await read(a);ok('desktop reopens at exact second-device location',now.syncPositionAt===second.syncPositionAt&&Math.abs(await fraction(a,3)-pdfPositionFraction(second))<.012&&await localZoom(a)==='fit');
 // The manual source operation is only read-only import, and all later progress pushes use the dedicated data channel.
 ok('no real source changes or implicit uploads',calls.every(c=>!c.k.startsWith('source/')||c.method==='GET'||c.method==='HEAD')&&calls.every(c=>c.endpoint===ep1||c.endpoint===sub));
 await closeDesktop(a);await A.ctx.close();await B.ctx.close();console.log('PDF cross-device position regression passed')
}finally{await browser.close();server.close()}
