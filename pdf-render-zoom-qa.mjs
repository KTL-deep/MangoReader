import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {pdfRasterScale,pdfDisplayScale} from './pdf-pages.js';
let checks=0;function check(v,label){assert.ok(v,label);checks++;console.log('PASS '+label)}
import {syntheticPdf} from './pdf-fixture.mjs';
const params=[{w:390,h:844,mobile:true,dpr:3,dark:false},{w:1024,h:667,mobile:true,dpr:2,dark:true},{w:1180,h:760,mobile:false,dpr:1.75,dark:false}];
check(pdfDisplayScale(600,800,300,400,'fit')===.5&&pdfDisplayScale(600,800,300,400,'page')<.5,'fit page and fit width preserve aspect ratio');
const cap=pdfRasterScale(1684,1191,5,3);check(cap*1684<=4096.001&&cap*cap*1684*1191<=8_000_001,'bounded raster budget at high zoom');
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();
 res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; font-src 'self' data:; connect-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; frame-src 'none'");
 res.end(await fs.readFile(f))
}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const g=(p,i)=>p.locator('[data-pdfpage="'+i+'"] .pdf-sheet').evaluate(e=>{
 const r=e.getBoundingClientRect(),c=e.querySelector('canvas'),l=e.querySelector('.pdf-textlayer').getBoundingClientRect(),w=e.parentElement;
 return {width:r.width,height:r.height,rawW:+e.dataset.width,rawH:+e.dataset.height,canvasW:c.width,canvasH:c.height,raster:+c.dataset.rasterScale,scale:+e.dataset.displayScale,layerX:l.x,layerY:l.y,layerW:l.width,layerH:l.height,x:r.x,y:r.y,pan:w.scrollLeft,viewW:w.clientWidth}
});
const position=p=>p.locator('#section').inputValue();
async function menu(p){if(!await p.locator('#reader-menu').isVisible())await p.locator('#reader-menu-toggle').click()}
async function zoomSelect(p,value){await menu(p);await p.locator('#aa').click();await p.locator('#pdf-fit-width').click();for(let i=1;i<Number(value);i+=.25)await p.locator('#pdf-zoom-in').click();await p.waitForTimeout(300);if(await p.locator('#tools').isVisible())await p.evaluate(()=>window.mangoAndroidBack());}
async function go(p,i){await menu(p);await p.locator('#toc-open').click();await p.locator('#pdf-page-jump').fill(String(i+1));await p.locator('#pdf-jump-go').click();await p.waitForFunction(i=>document.querySelector('#section').value===String(i)&&document.querySelector('[data-pdfpage="'+i+'"] canvas'),i);await p.waitForTimeout(200)}
function align(x){return Math.abs(x.width/x.height-x.rawW/x.rawH)<.01&&Math.abs(x.width-x.layerW)<2&&Math.abs(x.height-x.layerH)<2&&Math.abs(x.x-x.layerX)<2&&Math.abs(x.y-x.layerY)<2}
try{
 for(const c of params){
 const lab=c.w+'x'+c.h+(c.dark?' dark':' light');if(process.env.PDF_RENDER_ONLY&&String(c.w)!==process.env.PDF_RENDER_ONLY)continue;const ctx=await browser.newContext({viewport:{width:c.w,height:c.h},deviceScaleFactor:c.dpr,isMobile:c.mobile,hasTouch:c.mobile}),p=await ctx.newPage();p.setDefaultTimeout(13000);const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.addInitScript(c=>localStorage.setItem('prefs',JSON.stringify({uiTheme:c.dark?'dark':'light',paper:c.dark?'dark':'paper',spread:'one',pdfZoom:'page'})),c);
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles({name:'synthetic-technical-book.pdf',mimeType:'application/pdf',buffer:syntheticPdf()});
 await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert&&!!document.querySelector('#page canvas'));
 const before=await g(p,0);check(align(before),lab+' original portrait geometry and invisible text layer '+JSON.stringify(before));
 check(before.canvasW/before.width>=Math.min(c.dpr,1.6),lab+' native high-DPI raster density');
 await p.waitForTimeout(220);if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,'pdf-fit-page-'+c.w+'.png'),animations:'disabled'});
 if(!c.mobile){await zoomSelect(p,'fit');await p.mouse.move(c.w*.46,c.h*.45);await p.mouse.wheel(0,230);await p.waitForTimeout(300);check(await position(p)==='0'&&await p.locator('#page').evaluate(x=>x.scrollTop)>100,lab+' fit-width tall native sheet scrolls without page turning') }
 await zoomSelect(p,'2');await p.waitForFunction(()=>Number(document.querySelector('.pdf-sheet canvas').dataset.rasterScale)>Number(document.querySelector('.pdf-sheet').dataset.displayScale)*.7);
 const expanded=await g(p,0);check(expanded.width>before.width*1.65&&expanded.canvasW>before.canvasW*1.1&&align(expanded)&&expanded.canvasW*expanded.canvasH<8_010_000,lab+' zoom re-rasterizes sharply with bounded memory '+JSON.stringify(expanded));
 if(c.mobile){
  const cdp=await ctx.newCDPSession(p),x=Math.min(c.w-65,Math.max(65,c.w*.5)),y=c.h*.35;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-30,y,id:1},{x:x+30,y,id:2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-50,y,id:1},{x:x+50,y,id:2}]});await p.waitForTimeout(120);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(570);
  const pinched=await g(p,0);check(pinched.width>expanded.width*1.25&&await position(p)==='0',lab+' real two-finger pinch enlarges without page turn');
  await cdp.detach()
 }else{
  const x=c.w*.5,y=c.h*.45;await p.mouse.move(x,y);await p.keyboard.down('Control');await p.mouse.wheel(0,-180);await p.keyboard.up('Control');await p.waitForTimeout(350);
  const w=await g(p,0);check(w.width>expanded.width*1.15&&await position(p)==='0',lab+' Ctrl+wheel zooms rather than pages');
  const box=await p.locator('.pdf-wrap').boundingBox();await p.mouse.move(box.x+Math.min(180,box.width/2),Math.min(c.h*.42,box.y+130));await p.mouse.down({button:'middle'});await p.mouse.move(box.x+50,70,{steps:5});await p.mouse.up({button:'middle'});check((await g(p,0)).pan>0,lab+' mouse pan horizontally at zoom');await p.waitForTimeout(430)
 }
 // A double tap/click resets to fit, not a pair of page turns.
 const pt=c.mobile?{x:c.w*.42,y:c.h*.32}:await p.evaluate(()=>{for(let y=150;y<innerHeight-100;y+=23)for(let x=150;x<innerWidth-150;x+=37){const e=document.elementFromPoint(x,y);if(e?.classList.contains('pdf-textlayer'))return {x,y}}return {x:innerWidth*.42,y:innerHeight*.32}});
 if(c.mobile){await p.touchscreen.tap(pt.x,pt.y);await p.waitForTimeout(90);await p.touchscreen.tap(pt.x,pt.y)}else await p.mouse.dblclick(pt.x,pt.y,{delay:90});
 await p.waitForTimeout(520);const fit=await g(p,0);check(fit.width<expanded.width*.75&&await position(p)==='0',lab+' double tap reset fit without extra page turns '+JSON.stringify(fit));
 await go(p,1);const land=await g(p,1);check(land.rawW===842&&land.rawH===595&&align(land),lab+' landscape original page geometry');
 await go(p,2);const rot=await g(p,2);check(rot.rawW===700&&rot.rawH===500&&align(rot),lab+' rotated PDF geometry aligns text layer '+JSON.stringify(rot));
 await go(p,4);check((await p.locator('.pdf-sheet canvas').count())===1&&await p.locator('.pdf-textlayer span').count()===0,lab+' image-only page renders without fake text');if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,'pdf-image-'+c.w+'.png'),animations:'disabled'});
 await go(p,5);const unit=await g(p,5);check(unit.rawW===560&&unit.rawH===800&&align(unit),lab+' physical PDF UserUnit preserved '+JSON.stringify(unit));
 check(errors.length===0,lab+' no uncaught runtime errors');await ctx.close()
 }
 console.log(checks+' PDF original sheets and zoom checks passed')
}finally{await browser.close();server.close()}
