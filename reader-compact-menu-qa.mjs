// Real compiled Reader UI, synthetic books only. No authenticated cloud.
import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {zipSync,strToU8} from 'fflate';import {quotePlacement} from './quote-capture.js';
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
const paragraphs=['К вечеру ветер стих. Вода у причала стала гладкой, и в ней отражались редкие облака, медленно плывущие над заливом.','Он ещё немного постоял на берегу, прислушиваясь к шороху волн. Иногда казалось, что весь город остался где-то далеко и время здесь текло совсем иначе.','В кармане лежала сложенная вчетверо карта. Он не торопился её разворачивать: впереди был длинный вечер, и впервые за много дней не нужно было никуда спешить.','Там, где берег поворачивал к старому маяку, зажёгся свет. Он пошёл навстречу ему, не замечая, как темнеет небо.','За мысом едва слышно звякнул колокол. Вдалеке, на другом берегу, уже мерцали окна.'];
const fixture=(function(){const chapters=['Тихая пристань','Старый маяк','Дорога домой'],e={'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package version="3.0" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Тихая пристань — тест</dc:title></metadata><manifest>'+chapters.map((n,i)=>'<item id="c'+i+'" href="ch'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+chapters.map((n,i)=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')};for(let i=0;i<chapters.length;i++)e['ch'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>'+chapters[i]+'</h1>'+Array.from({length:3},()=>paragraphs.map(x=>'<p>'+x+'</p>').join('')).join('')+(i===2?'<p>Уникальная искомая фраза.</p>':'')+'</body></html>');return {name:'synthetic-reader-menu.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(e))}})();
const pdf=(function(){let stream='BT /F1 14 Tf 10 110 Td (Original native PDF.) Tj ET',objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 140] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];let pdf='%PDF-1.4\n',a=[0];objs.forEach((s,i)=>{a.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+s+'\nendobj\n'});let pos=pdf.length;pdf+='xref\n0 6\n0000000000 65535 f \n'+a.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pos+'\n%%EOF';return {name:'synthetic-menu.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf)}})();
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
let passes=0;function check(x,s){assert.ok(x,s);console.log('PASS '+s);passes++}
const bounds={page:{left:24,right:366,top:55,bottom:779},viewport:{left:0,right:390,top:0,bottom:844},button:{width:170,height:44},footerTop:790};
let pos=quotePlacement({...bounds,rects:[{left:25,right:110,top:100,bottom:124}]});check(pos.side==='below'&&pos.left>=10&&pos.top>124,'quote placement below selection and clamped at left');
pos=quotePlacement({...bounds,rects:[{left:305,right:366,top:752,bottom:777}]});check(pos.side==='above'&&pos.left+170<=380&&pos.top+44<752,'quote placement above bottom-right selection');
check(quotePlacement({...bounds,rects:[{left:410,right:530,top:100,bottom:124}]})===null,'offscreen spread does not show quote capture');
const selectVisibleQuote=async p=>{await p.evaluate(()=>{let par=document.querySelector('#page p'),walker=document.createTreeWalker(par,NodeFilter.SHOW_TEXT),t=walker.nextNode(),r=new Range();r.setStart(t,0);r.setEnd(t,Math.min(20,t.length));let sel=getSelection();sel.removeAllRanges();sel.addRange(r)});await p.waitForSelector('#capture:not([hidden])');await p.waitForTimeout(140)};
const waitBook=async p=>{await p.waitForSelector('#reader:not([hidden])');await p.waitForFunction(()=>!document.querySelector('#reader').inert);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100)};
const load=async(p,f)=>{await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles(f);await waitBook(p)};
const menu=async p=>{if(!await p.locator('#reader-menu').isVisible()){if(await p.locator('#reader-menu-toggle').getAttribute('aria-expanded')==='true')await p.locator('#reader-menu-toggle').click();await p.locator('#reader-menu-toggle').click()}};
const settings=async p=>{await menu(p);await p.locator('#aa').click();await p.waitForSelector('#tools:not([hidden])')};
const field=async(p,id,value)=>{await p.locator(id).fill(String(value));await p.waitForTimeout(100)};
const option=async (p,id,i)=>{await p.locator('.select-shell[data-select="'+id+'"] .select-trigger').click();await p.locator('#select-menu[open] [data-index="'+i+'"]').click();await p.waitForTimeout(80)};
const shot=async(p,name)=>{if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,name+'.png'),animations:'disabled'})};
const pagestate=async p=>p.evaluate(()=>({idx:document.querySelector('#section').value,left:document.querySelector('#page').scrollLeft,top:document.querySelector('#page').scrollTop,txt:document.querySelector('#page').textContent.slice(0,40),counter:document.querySelector('#counter').textContent}));
async function geom(p,id){return p.locator(id).evaluate(x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,fit:r.left>=-.5&&r.top>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5,overflow:x.scrollWidth>x.clientWidth+1,visible:getComputedStyle(x).visibility==='visible'}})}
try {
 for(const cfg of [{w:320,h:645,mobile:true,dark:true,reduce:true},{w:390,h:844,mobile:true,dark:false},{w:390,h:844,mobile:true,dark:true},{w:1180,h:760,mobile:false,dark:true},{w:1180,h:760,mobile:false,dark:false}]){
 const lab=cfg.w+' '+(cfg.dark?'dark':'light');const ctx=await browser.newContext({viewport:{width:cfg.w,height:cfg.h},deviceScaleFactor:cfg.w===390?2:1,isMobile:cfg.mobile,hasTouch:cfg.mobile,reducedMotion:cfg.reduce?'reduce':'no-preference',acceptDownloads:true});const p=await ctx.newPage();p.setDefaultTimeout(11000);let errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 await p.addInitScript(c=>{if(!localStorage.getItem('prefs'))localStorage.setItem('prefs',JSON.stringify({uiTheme:c.dark?'dark':'light',paper:c.dark?'dark':'paper',font:'Georgia',size:21,line:1.7,margin:8}))},cfg);
 await p.goto(url);await load(p,fixture);
 check(await p.locator('body>header').isHidden()&&await p.locator('#reader-menu-toggle').isVisible(),lab+' clean page with quiet footer menu');
 check(await p.locator('#reader-menu').isHidden()&&await p.locator('#tools').isHidden(),lab+' initially no reading chrome');
 await shot(p,'read-'+cfg.w+(cfg.dark?'-dark':'-light'));
 await selectVisibleQuote(p);const cap=await geom(p,'#capture');const selBox=await p.evaluate(()=>{const s=getSelection().getRangeAt(0).getBoundingClientRect(),a=document.querySelector('#capture').getBoundingClientRect();return {apart:a.top>=s.bottom||a.bottom<=s.top,distance:Math.min(Math.abs(a.top-s.bottom),Math.abs(a.bottom-s.top)),color:getComputedStyle(document.querySelector('#quote')).backgroundColor,border:getComputedStyle(document.querySelector('#quote')).borderTopWidth}});
 check(cap.fit&&selBox.apart&&selBox.distance<40&&selBox.border==='0px',lab+' contextual quote action adjacent and in viewport');
 await shot(p,'quote-'+cfg.w+(cfg.dark?'-dark':'-light'));await p.locator('#quote').click();await p.waitForSelector('#capture',{state:'hidden'});await p.waitForFunction(()=>document.querySelector('#page mark')?.textContent.includes('К вечеру'));check(true,lab+' contextual action preserves selection and saves quote');

 await menu(p);let g=await geom(p,'#reader-menu');check(g.fit&&!g.overflow&&g.w<=255.5&&g.x>0,lab+' menu fits and anchored bottom right '+JSON.stringify(g));
 check(await p.locator('#reader-menu button:visible').count()===(cfg.mobile?5:6),lab+' expected compact entries; desktop return link');
 check(await p.locator('body>header').isHidden(),lab+' no old top toolbar');
 if(cfg.reduce)check(await p.locator('#reader-menu').evaluate(x=>getComputedStyle(x).animationName==='none'),lab+' reduced motion');
 await p.waitForTimeout(190);await shot(p,'menu-'+cfg.w+(cfg.dark?'-dark':'-light'));
 await p.locator('#aa').click();await p.waitForTimeout(190);g=await geom(p,'#tools');const button=await geom(p,'#reader-menu-toggle');check(g.fit&&!g.overflow&&(cfg.mobile?g.y>cfg.h*.35&&Math.abs(g.y+g.h-cfg.h)<1:Math.abs(g.x+g.w-button.x-button.w)<2&&Math.abs(g.y+g.h-button.y+4)<3),lab+' compact settings correct footer anchor '+JSON.stringify(g));
 check(await p.locator('#tools .reader-themes button:visible').count()===4&&await p.locator('#tools .reader-adjustments button:visible').count()===3,lab+' all four page themes and three values');
 await shot(p,'settings-'+cfg.w+(cfg.dark?'-dark':'-light'));
 const sz=Number(await p.locator('#size').inputValue());await p.locator('#size-up').click();check(Number(await p.locator('#size').inputValue())===sz+1&&await p.locator('#size-value').textContent()===(sz+1)+' px',lab+' A+ live size');
 await p.locator('#size-down').click();check(Number(await p.locator('#size').inputValue())===sz,lab+' A− live size');
 await p.locator('[data-reader-paper=black]').click();check(await p.locator('body').getAttribute('data-paper')==='black'&&await p.locator('[data-reader-paper=black]').getAttribute('aria-pressed')==='true',lab+' full black paper independent of shell');
 await p.locator('[data-reader-paper=paper]').click();
 await p.locator('[data-reader-adjust=margin]').click();await field(p,'#margin',10);check(await p.locator('#margin-summary').textContent()==='10%',lab+' margin slider immediate');
 await p.locator('[data-reader-adjust=line]').click();await field(p,'#line',1.8);check(await p.locator('#line-summary').textContent()==='1,8×'&&await p.locator('#adjust-margin').isHidden(),lab+' only one expanded adjustment');
 await p.locator('[data-reader-adjust=brightness]').click();await field(p,'#brightness',65);check(await p.locator('#brightness-summary').textContent()==='65%'&&await p.evaluate(()=>Math.abs(parseFloat(document.body.style.getPropertyValue('--reading-dim'))-.35)<.01),lab+' visual brightness local to reading page');
 await p.locator('#brightness-auto').click();check(await p.locator('#brightness-summary').textContent()==='Авто'&&await p.evaluate(()=>Number(document.body.style.getPropertyValue('--reading-dim'))===0),lab+' auto restores brightness');
 await option(p,'font',2);check(await p.locator('#font').inputValue()==='Inter',lab+' styled font selection');
 check(await p.locator('#reader-mode-expanded').count()===0&&await p.locator('[data-reader-flow]').count()===2,lab+' direct mode selector without second panel');
 check(await p.locator('#reader-spread').isVisible()===!cfg.mobile,lab+' spread choices only when available');
 await p.locator('[data-reader-flow=scroll]').click();await p.waitForFunction(()=>document.body.classList.contains('scroll-mode'));check(await p.locator('#reader-spread').isHidden()&&await p.locator('[data-reader-flow=scroll]').getAttribute('aria-pressed')==='true',lab+' scroll mode works without unavailable spread choice');
 await p.locator('[data-reader-flow=page]').click();await p.waitForFunction(()=>!document.body.classList.contains('scroll-mode'));
 if(!cfg.mobile){await p.locator('[data-reader-spread=one]').click();await p.waitForFunction(()=>!document.body.classList.contains('two-pages')&&document.querySelector('[data-reader-spread=one]').getAttribute('aria-pressed')==='true');check(await p.locator('[data-reader-spread=one]').getAttribute('aria-pressed')==='true',lab+' one-page selection works')}
 else{check(await p.locator('#reader-spread').isHidden()&&!await p.locator('body').evaluate(x=>x.classList.contains('two-pages')),lab+' portrait always one page')}
 // Settings dismissed by the reading surface, footer menu still available.
 const q=await pagestate(p);if(cfg.mobile)await p.touchscreen.tap(cfg.w/2,80);else await p.mouse.click(cfg.w/2,80);await p.waitForSelector('#tools',{state:'hidden'});check((await pagestate(p)).idx===q.idx,lab+' dismiss does not turn page');
 await menu(p);await p.locator('#toc-open').click();check(await p.locator('#toc-list button').count()===3,lab+' direct chapter list');await p.locator('#toc-list button').nth(1).click();await p.waitForFunction(()=>document.querySelector('#section').value==='1');check(await p.locator('#reader-toc').isHidden(),lab+' chapter jump closes menu');
 await menu(p);await p.locator('#find').click();await p.locator('#query').fill('Уникальная искомая фраза');await p.locator('#runfind').click();await p.locator('#results button').click();await p.waitForFunction(()=>CSS.highlights.get('mango-book-search')?.size);check(await p.locator('#section').inputValue()==='2',lab+' search highlights actual hit across chapters');
 await p.locator('#quietbookmark').click();await p.waitForFunction(()=>document.querySelector('#quietbookmark').getAttribute('aria-pressed')==='true');check(await p.locator('#quietbookmark').getAttribute('aria-pressed')==='true',lab+' quiet bookmark still works');
 // Save a quote by the real selection/capture path; navigate to tabs and export.
 await p.evaluate(()=>{let r=[...CSS.highlights.get('mango-book-search')][0].cloneRange(),s=getSelection();s.removeAllRanges();s.addRange(r)});
 await p.locator('#quote').click();await menu(p);await p.locator('#annotations-open').click();await p.waitForSelector('#dialog[open]');
 check(await p.locator('#bm').isVisible()&&await p.locator('#bmlist button').count()>=1,lab+' combined annotation dialog opens bookmarks');
 await p.locator('#notes').click();check(await p.locator('#items blockquote').count()>=1&&await p.locator('#quotes-pane').isVisible(),lab+' quotes tab retains captured quotation');
 await p.locator('#items textarea').first().fill('Синтетический комментарий');const download=p.waitForEvent('download');await p.locator('#export').click();const content=await fs.readFile(await (await download).path(),'utf8');check(content.includes('Синтетический комментарий'),lab+' quote comment export retained');
 await p.locator('#close').click();await menu(p);await p.locator('#reader-timer-open').click();await p.locator('#timer-minutes-reel .timer-wheel').press('Enter');await p.locator('#timer-minutes').fill('11');await p.locator('#timer-minutes').press('Enter');await p.locator('#timer-apply').click();await p.waitForSelector('#reader-timer',{state:'hidden'});check(await p.locator('#clockleft').isVisible(),lab+' custom timer starts');await p.locator('#clockleft').click();check(await p.locator('#clockleft').getAttribute('aria-pressed')==='true',lab+' pause from footer');
 await p.locator('#reader-menu-toggle').click();await menu(p);
 if(cfg.mobile){await p.evaluate(()=>window.mangoAndroidBack());check(await p.locator('#reader-menu').isHidden()&&await p.locator('#reader').isVisible(),lab+' Back dismisses popup first');await p.evaluate(()=>window.mangoAndroidBack())}
 else{await p.keyboard.press('Escape')}
 await p.waitForSelector('#library:not([hidden])');check(await p.evaluate(()=>{let a=JSON.parse(localStorage.getItem('prefs'));return a.margin==='10'&&a.font==='Inter'&&a.line==='1.8'&&a.paper==='paper'&&(!a.spread||a.spread==='one')}),lab+' settings persisted');
 await load(p,pdf);await settings(p);check(await p.locator('#pdfzoom').isVisible()&&await p.locator('.reader-type-row').isHidden()&&await p.locator('[data-reader-adjust=margin]').isHidden()&&await p.locator('#reading-mode').isVisible()&&await p.locator('[data-reader-adjust=brightness]').isEnabled(),lab+' PDF native sheet zoom and brightness only');
 check(await p.locator('#page canvas').count()===1&&await p.locator('#page .pdf-textlayer span').count()>0,lab+' PDF original sheet intact');
 if(cfg.mobile)await p.evaluate(()=>window.mangoAndroidBack());else await p.keyboard.press('Escape');await menu(p);await p.locator('#find').click();await p.locator('#query').fill('Original native PDF');await p.locator('#runfind').click();await p.locator('#results button').click();await p.waitForFunction(()=>CSS.highlights.get('mango-book-search')?.size);check(await p.locator('#page canvas').count()===1,lab+' PDF result highlights over source sheet');
 check(errors.length===0,lab+' no uncaught runtime errors');await ctx.close()
 }
 // Simulate the native Android command boundary; the Rust/Kotlin path is
 // compiled separately. Never touch OS-wide brightness or an actual account.
 const nativeCtx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'});
 const native=await nativeCtx.newPage(),brightnessCalls=[];
 await native.exposeFunction('fixtureNative',async(cmd,args)=>{if(cmd==='reader_brightness'){brightnessCalls.push(args.percent);return true}if(cmd==='reader_vault_status')return {available:true,configured:false};if(cmd==='reader_update_check'||cmd==='battery_percent')return null;throw Error('Unsupported mock '+cmd)});
 await native.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0}});
 await native.goto(url);await load(native,fixture);await settings(native);await native.locator('[data-reader-adjust=brightness]').click();await field(native,'#brightness',61);
 await native.waitForFunction(()=>document.querySelector('#brightness-label').textContent==='Яркость экрана');
 await native.waitForTimeout(150);check(brightnessCalls.at(-1)===61&&await native.evaluate(()=>Number(document.body.style.getPropertyValue('--reading-dim'))===0),'Android bridge gets 61% only; no double software dimming');
 await native.locator('#brightness-auto').click();await native.waitForTimeout(150);check(brightnessCalls.at(-1)===null,'Android auto restores default window brightness');
 await field(native,'#brightness',65);await native.waitForTimeout(150);
 const cdp=await nativeCtx.newCDPSession(native);
 async function pull(id,dy,closeExpected){
  const handle=await native.locator('#'+id+' .reader-drag').boundingBox(),before=await native.locator('#'+id).boundingBox(),x=handle.x+handle.width/2,y=handle.y+handle.height/2;
  check(handle.width>=80&&handle.height>=25,id+' sufficiently generous handle');
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+dy}]});await native.waitForTimeout(100);
  const moved=await native.locator('#'+id).boundingBox();check(Math.abs(moved.y-before.y-dy)<4,id+' real touch drags the sheet with the finger');
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  if(closeExpected){await native.waitForSelector('#'+id,{state:'hidden'});check(await native.locator('#reader').isVisible(),id+' handle swipe dismisses without leaving the book')}
  else{await native.waitForTimeout(240);const result=await native.locator('#'+id).boundingBox();check(Math.abs(result.y-before.y)<2,id+' short pull springs back')}
 }
 await pull('tools',23,false);await pull('tools',85,true);
 await menu(native);await native.locator('#toc-open').click();await native.waitForTimeout(160);await pull('reader-toc',75,true);
 await menu(native);await native.locator('#reader-timer-open').click();await native.waitForTimeout(160);await pull('reader-timer',80,true);
 // Landscape tablet still offers a real two-page setting; rotating back
 // does not mutate the preference but forces a usable single PDF/text page.
 await native.setViewportSize({width:980,height:700});await native.waitForTimeout(150);await settings(native);check(await native.locator('#reader-spread').isVisible(),'Android landscape tablet shows available spread controls');await native.locator('[data-reader-spread=two]').click();await native.waitForFunction(()=>document.body.classList.contains('two-pages'));
 await native.setViewportSize({width:390,height:844});await native.waitForFunction(()=>document.querySelector('#reader-spread').hidden&&!document.body.classList.contains('two-pages'));check(await native.locator('#reader-spread').isHidden(),'portrait hides unavailable spread and uses one page');await native.evaluate(()=>window.mangoAndroidBack());
 await native.evaluate(()=>window.mangoAndroidBack());await native.waitForSelector('#library:not([hidden])');await native.waitForTimeout(150);check(brightnessCalls.at(-1)===null,'return to library restores Android default window brightness');
 await native.locator('#catalog .tile-open').first().click();await waitBook(native);await native.waitForTimeout(150);check(brightnessCalls.at(-1)===65,'reopen book applies saved Android reading brightness');
 await nativeCtx.close();
 console.log(passes+' compact menu checks passed.')
}finally{await browser.close();server.close()}
