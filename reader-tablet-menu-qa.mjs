import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';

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
async function drag(ctx,p,id,dy){
 const box=await p.locator(id+' .reader-drag').boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2,cdp=await ctx.newCDPSession(p);
 const before=await g(p,id);
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+dy}]});await p.waitForTimeout(115);
 const moved=await g(p,id);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(245);await cdp.detach();
 return {before,moved};
}
try{
 for(const c of [{w:600,h:960,mobile:true},{w:768,h:1024,mobile:true},{w:1024,h:667,mobile:true},{w:1280,h:800,mobile:true},{w:390,h:844,mobile:true},{w:844,h:390,mobile:true},{w:1180,h:760,mobile:false}]){
 for(const dark of [false,true]){
 const tablet=c.mobile&&Math.min(c.w,c.h)>=600,lab=c.w+'x'+c.h+' '+(dark?'dark':'light');
 if(process.env.READER_TABLET_ONLY&&!process.env.READER_TABLET_ONLY.split(',').includes(lab.replace(' ','-')))continue;
 if(process.env.READER_TABLET_NON_TABLETS==='1'&&tablet)continue;
 const ctx=await browser.newContext({viewport:{width:c.w,height:c.h},screen:{width:c.w,height:c.h},deviceScaleFactor:1,isMobile:c.mobile,hasTouch:c.mobile,userAgent:c.mobile?'Mozilla/5.0 (Linux; Android 15; Test Device) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36':undefined,reducedMotion:c.w===600&&dark?'reduce':'no-preference'});
 const p=await ctx.newPage();p.setDefaultTimeout(7500);let errors=[];p.on('pageerror',err=>errors.push(String(err)));
 await p.addInitScript(d=>{localStorage.setItem('prefs',JSON.stringify({uiTheme:d?'dark':'light',paper:d?'dark':'paper',font:'Georgia',size:21,line:1.7,margin:8,spread:'auto',flow:'page'}))},dark);
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles(book);
 await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
 check(await p.locator('html').evaluate(x=>x.hasAttribute('data-reader-tablet'))===tablet,lab+' identifies correct device class');
 const initial=await state(p),spread=c.w>=760&&c.w>c.h;
 check(initial.cols===(spread?'2':'1'),lab+' normal reading spread remains unchanged');
 await p.locator('#reader-menu-toggle').click();await p.waitForTimeout(190);
 const popup=await g(p,'#reader-menu');check(popup.fit&&!popup.overflow&&popup.w<=255.5,lab+' small floating menu retained');
 await p.locator('#aa').click();await p.waitForTimeout(210);
 const settings=await g(p,'#tools');
 const positioned=tablet?Math.abs(settings.w-384)<1&&settings.h<=430&&Math.abs(settings.right-(c.w-12))<1&&Math.abs(settings.bottom-(c.h-12))<1:c.mobile?Math.abs(settings.w-c.w)<1&&Math.abs(settings.bottom-c.h)<1:settings.w<=365.5&&settings.x>c.w/2;
 check(settings.fit&&!settings.overflow&&positioned,lab+' correct settings geometry '+JSON.stringify(settings));
 check(await p.locator('#size-up').evaluate(x=>x.getBoundingClientRect().width>=44&&x.getBoundingClientRect().height>=44)&&await p.locator('[data-reader-flow=page]').evaluate(x=>x.getBoundingClientRect().height>=40),lab+' normal settings touch-targets not reduced');
 if(tablet){
  check(await p.locator('.reader-drag:visible').evaluate(x=>x.getBoundingClientRect().width>=96&&x.getBoundingClientRect().height>=29),lab+' full-size drag grip');
  check(await p.locator('#tools').evaluate(x=>[...x.querySelectorAll('.reader-stepper button,.reader-font-label .select-trigger,.reader-themes button,.reader-adjustments button,.reader-segmented button')].filter(e=>e.getClientRects().length).every(e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44})),lab+' compact controls retain 44dp touch areas');
  check(await p.locator('#tools .reader-themes').evaluate(e=>{const r=[...e.children].map(c=>c.getBoundingClientRect());return r.length===4&&r.every(x=>Math.abs(x.y-r[0].y)<1)}),lab+' four theme cards stay in one row');
 }
 if(tablet)await shot(p,'settings-'+lab.replace(' ','-'));
 if(c.mobile){await p.locator('[data-reader-adjust=margin]').click();await p.locator('#margin').scrollIntoViewIfNeeded();const expanded=await g(p,'#tools');check(expanded.fit&&!expanded.overflow,lab+' expanded slider reachable');
 await p.locator('[data-reader-adjust=margin]').click();}
 // Open the existing font chooser and verify keyboard control plus containment.
 await p.locator('.select-shell[data-select=font] .select-trigger').click();await p.waitForSelector('#select-menu[open]');await p.waitForTimeout(200);
 const select=await g(p,'#select-menu');check(select.fit&&!select.overflow&&(!tablet||select.w<=350.5&&Math.abs(select.right-(c.w-12))<1),lab+' nested font chooser fits '+JSON.stringify(select));
 const selected=p.locator('#select-menu[open] button[aria-selected=true]');await selected.press('ArrowDown');check(await p.locator('#select-menu[open] button:focus').count()===1,lab+' font keyboard focus retained');await p.keyboard.press('Escape');await p.waitForSelector('#select-menu',{state:'hidden'});check(await p.locator('#tools').isVisible(),lab+' nested Escape returns to settings');
 if(tablet){
  await p.locator('#tools').evaluate(x=>x.scrollTop=0);await p.waitForTimeout(70);
  const a=await drag(ctx,p,'#tools',15);check(Math.abs(a.moved.y-a.before.y-15)<2&&await p.locator('#tools').isVisible()&&Math.abs((await g(p,'#tools')).y-a.before.y)<2,lab+' short touch pull moves then springs back');
  const b=await drag(ctx,p,'#tools',100);check(Math.abs(b.moved.x-b.before.x)<1&&Math.abs(b.moved.y-b.before.y-100)<2&&await p.locator('#tools').isHidden(),lab+' long vertical drag dismisses without horizontal drift');
 } else await close(p,c.mobile);
 await open(p,'#toc-open');const toc=await g(p,'#reader-toc');check(toc.fit&&!toc.overflow&&(!tablet||toc.w<=384.5&&Math.abs(toc.right-(c.w-12))<1),lab+' table of contents compact');
 await p.locator('#toc-list button').last().scrollIntoViewIfNeeded();check(await p.locator('#toc-list button').last().isVisible(),lab+' last chapter reachable by sheet scroll');if(tablet&&c.w===1024)await shot(p,'toc-'+lab.replace(' ','-'));await close(p,c.mobile);
 // Exercise a real selection on the landscape spread and the actual
 // quote editor/export, not just the empty annotations panel.
 const quoteCase=tablet&&c.w===1024&&!dark;
 if(quoteCase){
  await p.evaluate(()=>{const t=document.createTreeWalker(document.querySelector('#page p'),NodeFilter.SHOW_TEXT).nextNode(),r=new Range();r.setStart(t,0);r.setEnd(t,Math.min(35,t.length));const sel=getSelection();sel.removeAllRanges();sel.addRange(r)});
  await p.locator('#quote').waitFor({state:'visible'});await p.locator('#quote').click();await p.waitForSelector('#capture',{state:'hidden'});check(true,lab+' retained contextual tablet quote capture');
 }
 await p.locator('#quietbookmark').click();await open(p,'#annotations-open');await p.waitForSelector('#dialog[open]');await p.waitForTimeout(210);
 let a=await g(p,'#dialog');check(a.fit&&!a.overflow&&(!tablet||a.w<=384.5&&Math.abs(a.right-(c.w-12))<1),lab+' annotations bounded');
 await p.locator('#notes').click();let q=await g(p,'#dialog');check(q.fit&&!q.overflow&&(!tablet||q.w<=384.5&&Math.abs(q.right-(c.w-12))<1),lab+' quote tab bounded');
 if(quoteCase){
  check(await p.locator('#items blockquote').count()===1,lab+' saved quote intact in compact annotations panel');
  const comment='Комментарий тестовой цитаты';await p.locator('#items textarea').fill(comment);
  const download=p.waitForEvent('download');await p.locator('#export').click();const content=await fs.readFile(await (await download).path(),'utf8');
  check(content.includes(comment)&&content.includes('> В старом городе'),lab+' compact notes preserve editable comment and Markdown export');
 }
 await p.locator('#close').click();
 await open(p,'#find');const find=await g(p,'#finder');check(find.fit&&!find.overflow&&(!tablet||find.w<=384.5&&Math.abs(find.right-(c.w-12))<1),lab+' compact search input');await p.locator('#query').fill('реки');await p.locator('#runfind').click();await p.waitForFunction(()=>document.querySelectorAll('#results button').length>0);
 let results=await g(p,'#finder');check(results.fit&&!results.overflow,lab+' search results remain inside screen');await close(p,c.mobile);
 await open(p,'#reader-timer-open');const timer=await g(p,'#reader-timer');check(timer.fit&&!timer.overflow&&(!tablet||timer.w<=384.5&&Math.abs(timer.right-(c.w-12))<1&&Math.abs(timer.bottom-(c.h-12))<1),lab+' timer compact at right');
 if(tablet&&c.w===1024)await shot(p,'timer-'+lab.replace(' ','-'));
 await p.locator('#timer-minutes-reel .timer-wheel').press('Enter');await p.locator('#timer-minutes').fill('37');
 if(tablet){const vh=Math.min(c.h-90,405);
  await p.evaluate(h=>{Object.defineProperty(window.visualViewport,'height',{value:h,configurable:true});window.visualViewport.dispatchEvent(new Event('resize'))},vh);await p.waitForTimeout(100);
  const input=await g(p,'#timer-minutes'),t=await g(p,'#reader-timer');check(input.y>=0&&input.bottom<=vh&&t.bottom<=vh+.5&&t.w<=384.5,lab+' exact timer editor stays above keyboard');
  await p.evaluate(()=>{delete window.visualViewport.height;window.visualViewport.dispatchEvent(new Event('resize'))})
 }
 await p.locator('#timer-minutes').press('Enter');await close(p,c.mobile);
 const final=await state(p);check(JSON.stringify(initial)===JSON.stringify(final),lab+' opening, scrolling and closing menus does not alter reading geometry or anchor');
 check(errors.length===0,lab+' no uncaught runtime errors');await ctx.close()
 }
 }
 // Keyboard/layout viewport resize must not convert tablet UI to phone layout.
 const ctx=await browser.newContext({viewport:{width:1024,height:667},screen:{width:1024,height:667},isMobile:true,hasTouch:true}),p=await ctx.newPage();
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles(book);await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert);
 await open(p,'#aa');
 // Simulate the layout viewport shrinking while the actual screen remains
 // tablet-sized. Playwright setViewportSize changes screen metrics as well.
 const cdp=await ctx.newCDPSession(p);
 await cdp.send('Emulation.setDeviceMetricsOverride',{width:1024,height:400,deviceScaleFactor:1,mobile:true,screenWidth:1024,screenHeight:667});
 await p.waitForTimeout(200);
 const resized=await g(p,'#tools');check(resized.fit&&resized.w<=384.5&&Math.abs(resized.right-(1024-12))<1&&resized.scroll, 'short tablet viewport retains compact sheet with scroll '+JSON.stringify(resized));
 await p.locator('[data-reader-spread=two]').scrollIntoViewIfNeeded();check(await p.locator('[data-reader-spread=two]').isVisible(),'short tablet viewport final control reachable');
 const handle=await g(p,'#tools .reader-drag');check(handle.y>=resized.y&&handle.bottom<=resized.bottom,'short tablet viewport grip remains visible after scrolling');
 const dr=await drag(ctx,p,'#tools',85);check(Math.abs(dr.moved.x-dr.before.x)<1&&await p.locator('#tools').isHidden(),'short tablet viewport grip dismisses after scrolling');
 await open(p,'#aa');await p.locator('.select-shell[data-select=font] .select-trigger').click();await p.waitForSelector('#select-menu[open]');
 // Rotation while a nested dialog is already open cannot leave stale x/y
 // coordinates from the old viewport. Keep a real select/close entry point.
 await cdp.send('Emulation.setDeviceMetricsOverride',{width:768,height:1024,deviceScaleFactor:1,mobile:true,screenWidth:768,screenHeight:1024});await p.waitForTimeout(200);
 const rot=await g(p,'#select-menu');check(rot.fit&&Math.abs(rot.right-756)<1&&Math.abs(rot.bottom-1012)<1,'open font selector follows rotation to the right edge');
 const manageIndex=await p.locator('#font').evaluate(x=>[...x.options].findIndex(o=>o.value==='__manage__'));
 await p.locator('#select-menu[open] [data-index="'+manageIndex+'"]').click();await p.waitForSelector('#font-manager[open]');await p.waitForTimeout(190);const fm=await g(p,'#font-manager');check(fm.fit&&fm.w<=360.5&&Math.abs(fm.right-756)<1&&Math.abs(fm.bottom-1012)<1,'font manager opens compact at the right edge '+JSON.stringify(fm));
 await p.locator('#font-close').click();await p.waitForSelector('#font-manager',{state:'hidden'});check(await p.locator('#tools').isVisible(),'closing font manager restores reading settings');
 await ctx.close();
 console.log(passes+' tablet reader panel checks passed')
}finally{await browser.close();server.close()}
