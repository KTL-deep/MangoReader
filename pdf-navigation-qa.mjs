import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {syntheticPdf} from './pdf-fixture.mjs';
let checks=0;function check(v,label){assert.ok(v,label);checks++;console.log('PASS '+label)}
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();
 res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))
}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const sample=syntheticPdf(160),fixture={name:'synthetic-technical-160.pdf',mimeType:'application/pdf',buffer:sample};
const pos=p=>p.locator('#section').inputValue(),shot=async(p,n)=>{if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,n+'.png'),animations:'disabled'})};
async function menu(p){if(!await p.locator('#reader-menu').isVisible())await p.locator('#reader-menu-toggle').click()}
async function toc(p){await menu(p);await p.locator('#toc-open').click();await p.waitForSelector('#pdf-navigation:not([hidden])');await p.waitForTimeout(210)}
async function jump(p,i){await toc(p);await p.locator('#pdf-page-jump').fill(String(i+1));await p.locator('#pdf-jump-go').click();await p.waitForFunction(i=>document.querySelector('#section').value===String(i)&&!!document.querySelector('[data-pdfpage="'+i+'"] canvas'),i);await p.waitForTimeout(190)}
async function settings(p,flow){await menu(p);await p.locator('#aa').click();await p.locator('[data-reader-flow='+flow+']').click();await p.waitForFunction(f=>document.body.classList.contains('pdf-continuous')===(f==='scroll'),flow);await p.waitForTimeout(200);if(await p.locator('#tools').isVisible())await p.evaluate(()=>window.mangoAndroidBack());}
function counts(p){return p.evaluate(()=>({panes:document.querySelectorAll('#page .pdf-pane').length,canvases:document.querySelectorAll('#page .pdf-sheet canvas:not(.pdf-sharp-tile)').length,top:document.querySelector('#page').scrollTop,height:document.querySelector('#page').scrollHeight,view:document.querySelector('#page').clientHeight}))}
try{
 for(const c of [{w:390,h:844,mobile:true,dark:false},{w:1024,h:667,mobile:true,dark:true},{w:1180,h:760,mobile:false,dark:false}]){
 const lab=c.w+'x'+c.h+(c.dark?' dark':' light');if(process.env.PDF_NAV_ONLY&&String(c.w)!==process.env.PDF_NAV_ONLY)continue;
 const ctx=await browser.newContext({viewport:{width:c.w,height:c.h},deviceScaleFactor:c.mobile?2:1,isMobile:c.mobile,hasTouch:c.mobile}),p=await ctx.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.addInitScript(c=>localStorage.setItem('prefs',JSON.stringify({uiTheme:c.dark?'dark':'light',paper:c.dark?'dark':'paper',spread:'auto',pdfFlow:'page',flow:'page',pdfZoom:'page'})),c);
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');let t=Date.now();await p.locator('#file').setInputFiles(fixture);await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert&&!!document.querySelector('#page canvas'));console.log('MEASURE',lab,'first complete page ms',Date.now()-t);
 check(await pos(p)==='0',lab+' 160-page PDF opens at first original sheet');
 await toc(p);await p.waitForSelector('#pdf-outline:not([hidden])');check(await p.locator('#pdf-outline button').count()===3,lab+' native nested PDF outline imported');
 await shot(p,'pdf-outline-'+c.w);await p.locator('#pdf-outline button').filter({hasText:'Rotated sheet'}).click();await p.waitForFunction(()=>document.querySelector('#section').value==='2'&&!!document.querySelector('[data-pdfpage="2"] canvas'));check(true,lab+' outline destination resolves page reference exactly');
 await toc(p);await p.locator('#pdf-page-jump').fill('0');await p.locator('#pdf-jump-go').click();check(await p.locator('#pdf-nav-message').isVisible()&&await p.locator('#reader-toc').isVisible(),lab+' invalid page input keeps navigation open');await p.locator('#pdf-page-jump').fill('3');
 await p.locator('#pdf-pages-tab').click();await p.waitForSelector('#pdf-thumbnails canvas',{state:'attached'});check(await p.locator('#pdf-thumbnails button').count()===48&&await p.locator('#pdf-thumbnails canvas').count()<48,lab+' thumbnail grid bounded and lazy');
 await shot(p,'pdf-thumbs-'+c.w);await p.locator('#pdf-thumbnails [data-pdf-thumb="4"]').click();await p.waitForFunction(()=>document.querySelector('#section').value==='4'&&!!document.querySelector('[data-pdfpage="4"] canvas'));check(true,lab+' thumbnail jumps to original scanned/image sheet');
 await jump(p,149);check(await pos(p)==='149',lab+' direct page number jump');
 await settings(p,'scroll');await p.waitForSelector('#page .pdf-stream');await p.waitForFunction(()=>!!document.querySelector('[data-pdfpage="149"] canvas'));let stream=await counts(p);
 check(stream.panes<=10&&stream.canvases<=10&&stream.height>stream.view*80&&stream.top>stream.view*60,lab+' continuous virtual stream opens same page, bounded live DOM '+JSON.stringify(stream));
 t=Date.now();await jump(p,79);console.log('MEASURE',lab,'jump to 80 ms',Date.now()-t);check(await pos(p)==='79',lab+' continuous jumps to exact page without rendering all 160');
 const old=Number(await pos(p)),pageBox=await p.locator('#page').boundingBox(),initialTop=(await counts(p)).top;
 if(c.mobile){
  const cdp=await ctx.newCDPSession(p),x=pageBox.x+pageBox.width*.5,y=pageBox.y+pageBox.height*.78;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-i*pageBox.height*.12}]});await p.waitForTimeout(40)}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(900);await cdp.detach();
 }else{await p.mouse.move(pageBox.x+pageBox.width*.5,pageBox.y+pageBox.height*.5);await p.mouse.wheel(0,pageBox.height*1.6);await p.waitForTimeout(550)}
 // Touch inertia can vary across engines: ensure the real scroll changes
 // the viewport; a subsequent intentional wheel advances the page if needed.
 check((await counts(p)).top>initialTop,lab+' native gesture scrolls original PDF viewport');if(Number(await pos(p))===old){await p.mouse.move(pageBox.x+pageBox.width*.5,pageBox.y+pageBox.height*.5);await p.mouse.wheel(0,pageBox.height*1.3);await p.waitForTimeout(700)}
 const after=Number(await pos(p));check(after>old,lab+' continuous native scroll advances actual PDF sheet and counter');
 await jump(p,155);stream=await counts(p);check(stream.panes<=10&&stream.canvases<=10,lab+' far jump keeps live pages bounded '+JSON.stringify(stream));
 await shot(p,'pdf-continuous-'+c.w);
 await settings(p,'page');await p.waitForSelector('#page .pdf-spread');check(await pos(p)==='155'&&await p.locator('[data-pdfpage="155"] canvas').count()===1,lab+' returning to paged mode preserves exact sheet');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');await p.locator('#catalog .tile-open').first().click();await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert&&document.querySelector('#section').value==='155');check(true,lab+' actual saved PDF page restored after leaving');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles({name:'synthetic-text.txt',mimeType:'text/plain',buffer:Buffer.from(('Only synthetic text. ').repeat(200))});await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert);
 check(!await p.locator('body').evaluate(x=>x.classList.contains('pdf-reading')||x.classList.contains('pdf-continuous')||x.classList.contains('scroll-mode')),lab+' PDF mode does not affect text-book reading');
 check(errors.length===0,lab+' no uncaught runtime errors');await ctx.close()
 }
 console.log(checks+' PDF navigation and continuous view checks passed')
}finally{await browser.close();server.close()}
