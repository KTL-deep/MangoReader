import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {syntheticPdf} from './pdf-fixture.mjs';

const dir=path.resolve(process.env.READER_QA_DIST||'dist');
const server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));
 if(!f.startsWith(dir+path.sep))throw Error();
 res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');
 res.end(await fs.readFile(f))
}catch{res.writeHead(404).end()}});
const titles=Array.from({length:28},(_,i)=>'Глава '+(i+1)+' · '+['Первый свет','Тихий берег','Старые мосты','Длинная дорога','Острова'][i%5]);
const paras=[
 'В старом городе утро начиналось неспешно. На деревянных ступенях лежали листья, а высокие окна отражали мягкий свет. За поворотом улицы слышались голоса и шум далёкой реки.',
 'Путник остановился у моста и взглянул на воду. Облака медленно двигались над крышами, и казалось, что в эту минуту весь город прислушивается к тишине.',
 'Теперь он знал, что дорога не всегда ведёт по прямой. Иногда стоило остановиться, оглядеться и заметить то, что раньше оставалось совсем рядом.',
 'Вечером площадь опустела. Свет фонарей дрожал на мокрых камнях, а в маленьком доме на краю города кто-то осторожно открыл книгу.'
];
const e={'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package version="3.0" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Старый город — тест</dc:title></metadata><manifest>'+titles.map((n,i)=>'<item id="c'+i+'" href="ch'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+titles.map((n,i)=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')};
for(let i=0;i<titles.length;i++)e['ch'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>'+titles[i]+'</h1>'+Array.from({length:4},()=>paras.map(x=>'<p>'+x+'</p>').join('')).join('')+'</body></html>');
const book={name:'synthetic-tablet-reader.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(e))};
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
let passes=0;function check(v,label){assert.ok(v,label);passes++;console.log('PASS '+label)}
const g=async(p,id)=>p.locator(id).evaluate(x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,scroll:x.scrollHeight>x.clientHeight+1,fit:r.left>=-.5&&r.top>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5,overflow:x.scrollWidth>x.clientWidth+1}});
const state=async p=>p.evaluate(()=>{let a=document.querySelector('#page'),r=a.getBoundingClientRect();return {idx:document.querySelector('#section').value,left:a.scrollLeft,top:a.scrollTop,width:r.width,height:r.height,cols:getComputedStyle(a).columnCount}});
async function open(p,id){if(!await p.locator('#reader-menu').isVisible()){if(await p.locator('#reader-menu-toggle').getAttribute('aria-expanded')==='true')await p.locator('#reader-menu-toggle').click();await p.locator('#reader-menu-toggle').click()}await p.locator(id).click();await p.waitForTimeout(210)}
async function close(p,mobile){if(await p.locator('#reader-menu-toggle').getAttribute('aria-expanded')!=='true')return;if(mobile)await p.evaluate(()=>window.mangoAndroidBack());else await p.locator('#reader-menu-toggle').click();await p.waitForFunction(()=>document.querySelector('#reader-menu-toggle').getAttribute('aria-expanded')==='false')}
async function shot(p,n){if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,n+'.png'),animations:'disabled'})}
try{
 const configs=[{w:320,h:720,mobile:true},{w:390,h:844,mobile:true},{w:1024,h:667,mobile:true},{w:1180,h:760,mobile:false},{w:1920,h:1080,mobile:false},{w:650,h:400,mobile:false},{w:320,h:480,mobile:false}];
 for(const c of configs)for(const dark of [false,true]){
  const lab=`${c.mobile?'mobile':'desktop'}-${c.w}x${c.h}-${dark?'dark':'light'}`;
  if(process.env.READER_DESKTOP_ONLY&&!process.env.READER_DESKTOP_ONLY.split(',').includes(lab))continue;
  const ctx=await browser.newContext({viewport:{width:c.w,height:c.h},screen:{width:c.w,height:c.h},deviceScaleFactor:1,isMobile:c.mobile,hasTouch:c.mobile,userAgent:c.mobile?'Mozilla/5.0 (Linux; Android 15; Test Device) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36':undefined,reducedMotion:'reduce'}),p=await ctx.newPage();p.setDefaultTimeout(7500);let errors=[];p.on('pageerror',err=>errors.push(String(err)));
  await p.addInitScript(d=>localStorage.setItem('prefs',JSON.stringify({uiTheme:d?'dark':'light',paper:d?'dark':'paper',font:'Georgia',size:21,line:1.7,margin:8,spread:'auto',flow:'page'})),dark);
  await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles(book);await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert);await p.evaluate(()=>document.fonts.ready);
  const initial=await state(p),tablet=c.mobile&&Math.min(c.w,c.h)>=600;
  async function checkPanel(id,width=365){const box=await g(p,id);check(box.fit&&!box.overflow,lab+' '+id+' fits '+JSON.stringify(box));if(!c.mobile){const btn=await g(p,'#reader-menu-toggle');check(Math.abs(box.right-btn.right)<1&&Math.abs(box.bottom-(btn.y-4))<1&&box.w<=width+.5,lab+' '+id+' anchors to footer '+JSON.stringify({btn:btn,box}));}return box;}
  if(!c.mobile){await p.keyboard.press('Escape');await p.waitForSelector('#reader-menu:not([hidden])');}else await p.locator('#reader-menu-toggle').click();
  await checkPanel('#reader-menu',255);await p.locator('#aa').click();await p.waitForSelector('#tools:not([hidden])');const settings=await checkPanel('#tools');
  if(c.mobile){check(tablet?Math.abs(settings.w-384)<1&&Math.abs(settings.right-(c.w-12))<1&&Math.abs(settings.bottom-(c.h-12))<1:Math.abs(settings.w-c.w)<1&&Math.abs(settings.bottom-c.h)<1,lab+' native mobile sheet unchanged');}
  if(c.w===1180||c.w===650)await shot(p,'desktop-reader-settings-'+lab);
  if(!c.mobile&&c.w===1180){await p.setViewportSize({width:650,height:400});await p.waitForTimeout(100);const resized=await checkPanel('#tools');check(resized.scroll,lab+' resize while settings open keeps scrolling');await p.setViewportSize({width:c.w,height:c.h});await p.waitForTimeout(180);await checkPanel('#tools');}
  if(!c.mobile&&c.h<500){check(settings.scroll,lab+' short settings scroll');await p.locator('[data-reader-flow=scroll]').scrollIntoViewIfNeeded();check(await p.locator('[data-reader-flow=scroll]').isVisible(),lab+' final settings reachable');await p.locator('#tools').evaluate(x=>x.scrollTop=0);}
  await p.locator('.select-shell[data-select=font] .select-trigger').click();await p.waitForSelector('#select-menu[open]');await checkPanel('#select-menu',350);
  if(!c.mobile&&c.w===1180){await shot(p,'desktop-reader-font-'+lab)}
  await p.locator('#select-menu [aria-selected=true]').press('ArrowDown');check(await p.locator('#select-menu button:focus').count()===1,lab+' keyboard picker retained');await p.keyboard.press('Escape');await p.waitForSelector('#select-menu',{state:'hidden'});check(await p.locator('#tools').isVisible(),lab+' picker Escape restores settings');
  if(!c.mobile){await p.locator('.select-shell[data-select=font] .select-trigger').click();const manage=await p.locator('#font').evaluate(x=>[...x.options].findIndex(o=>o.value==='__manage__'));await p.locator('#select-menu [data-index="'+manage+'"]').click();await p.waitForSelector('#font-manager[open]');await checkPanel('#font-manager');await p.locator('#font-close').click();await p.waitForSelector('#font-manager',{state:'hidden'});check(await p.locator('#tools').isVisible(),lab+' font manager returns to settings');}
  if(c.mobile){await close(p,true)}else{await p.keyboard.press('Escape');await p.waitForSelector('#reader-menu:not([hidden])');check(await p.locator('#tools').isHidden(),lab+' settings Escape returns menu');}
  await open(p,'#toc-open');await checkPanel('#reader-toc');await p.locator('#toc-list button').last().scrollIntoViewIfNeeded();check(await p.locator('#toc-list button').last().isVisible(),lab+' last chapter reachable');await close(p,c.mobile);
  await open(p,'#find');await checkPanel('#finder');await p.locator('#query').fill('реки');await p.locator('#runfind').click();await p.waitForFunction(()=>document.querySelectorAll('#results button').length>0);await checkPanel('#finder');if(c.w===1180)await shot(p,'desktop-reader-search-'+lab);await close(p,c.mobile);
  await open(p,'#reader-timer-open');await checkPanel('#reader-timer');await p.locator('#timer-minutes-reel .timer-wheel').press('Enter');await p.locator('#timer-minutes').fill('37');await p.locator('#timer-minutes').press('Enter');await p.locator('#timer-apply').scrollIntoViewIfNeeded();check(await p.locator('#timer-apply').isVisible(),lab+' timer start reachable');if(c.w===1180)await shot(p,'desktop-reader-timer-'+lab);await close(p,c.mobile);
  if(!c.mobile&&c.w===1180){await p.evaluate(()=>{const t=document.createTreeWalker(document.querySelector('#page p'),NodeFilter.SHOW_TEXT).nextNode(),r=new Range();r.setStart(t,0);r.setEnd(t,Math.min(35,t.length));getSelection().removeAllRanges();getSelection().addRange(r)});await p.waitForSelector('#capture:not([hidden])');await p.locator('#quote').click();await p.waitForSelector('#capture',{state:'hidden'});}
  await p.locator('#quietbookmark').click();await open(p,'#annotations-open');await p.waitForSelector('#dialog[open]');await checkPanel('#dialog');await p.locator('#notes').click();await checkPanel('#dialog');if(!c.mobile&&c.w===1180){check(await p.locator('#items blockquote').count()===1,lab+' saved quote intact');const comment='Synthetic note for desktop anchor';await p.locator('#items textarea').fill(comment);await p.locator('.select-shell[data-select=etype] .select-trigger').click();await p.waitForSelector('#select-menu[open]');await checkPanel('#select-menu',350);await p.keyboard.press('Escape');await p.waitForSelector('#select-menu',{state:'hidden'});const download=p.waitForEvent('download');await p.locator('#export').click();const content=await fs.readFile(await (await download).path(),'utf8');check(content.includes(comment),lab+' quote comment exported');await shot(p,'desktop-reader-quotes-'+lab);}
  await p.locator('#close').scrollIntoViewIfNeeded();await p.locator('#close').click();await p.waitForSelector('#dialog',{state:'hidden'});
  check(JSON.stringify(initial)===JSON.stringify(await state(p)),lab+' menu interactions preserve reading geometry');
  if(c.mobile){await p.evaluate(()=>window.mangoAndroidBack());}else{await p.keyboard.press('Escape');await p.waitForSelector('#reader-menu:not([hidden])');await p.keyboard.press('Escape');}await p.waitForSelector('#library:not([hidden])');check(true,lab+' Escape/back to library');
  // PDF panels preserve original document-specific controls.
  await p.locator('#file').setInputFiles({name:'synthetic-reader.pdf',mimeType:'application/pdf',buffer:syntheticPdf(6)});await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert&&!!document.querySelector('#page canvas'));
  await open(p,'#aa');await checkPanel('#tools');check(await p.locator('#pdfzoom').isVisible()&&await p.locator('.reader-type-row').isHidden(),lab+' PDF native zoom retained');await p.locator('#pdf-fit-width').scrollIntoViewIfNeeded();await p.locator('#pdf-fit-width').click();check(await p.locator('#pdf-zoom-value').textContent()==='100%',lab+' PDF fit width real entry');if(c.w===1180)await shot(p,'desktop-reader-pdf-'+lab);await close(p,c.mobile);
  await open(p,'#toc-open');await checkPanel('#reader-toc');await p.locator('#pdf-page-jump').fill('3');await p.locator('#pdf-jump-go').click();await p.waitForFunction(()=>document.querySelector('#section').value==='2');check(true,lab+' PDF page jump works');
  check(errors.length===0,lab+' no uncaught runtime errors '+errors.join('; '));await ctx.close();
 }
 console.log(`${passes} desktop reader anchor checks passed`);
}finally{await browser.close();server.close()}
