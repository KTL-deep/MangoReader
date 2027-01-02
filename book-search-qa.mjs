// Real search entry point and synthetic books only. Run after vite build.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';import {createServer} from 'node:http';
import {chromium} from 'playwright-core';import {zipSync,strToU8} from 'fflate';
import {literalMatcher,searchablePdf} from './book-search.js';
let count=0;function check(x,label){assert.ok(x,label);console.log('PASS '+label);count++}
check('а.б аXб А.Б'.match(literalMatcher('а.б')).length===2,'Cyrillic case insensitive, metacharacters literal');
check('ABC  \nDEF'.match(literalMatcher('abc def'))[0]==='ABC  \nDEF','phrase across whitespace');
check('AẞB'.match(literalMatcher('ß'))[0]==='ẞ','preserves original offsets');
const model=searchablePdf([{str:'A',hasEOL:true},{str:'B'}]);check(model.text==='A\nB'&&model.dom(2)===1&&model.dom(3)===2,'PDF virtual line break maps to actual text offset');
const dir=path.resolve(process.env.READER_QA_DIST||'dist');
const server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
const epubs={'mimetype':strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package version="3.0" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Проверка поиска</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>')};
const ch=s=>strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body>'+s+'</body></html>');
const filler='Вдоль тропинки шумела высокая трава, вдалеке тихо переговаривались путники. '.repeat(130);
epubs['a.xhtml']=ch('<h1>Глава первая</h1><p>На столе лежал ТИХИЙ ЛИСТ.</p>');
epubs['b.xhtml']=ch('<h1>Глава вторая</h1><p>Первое совпадение: тихий лист. '+filler+' Вот он: <em>Тихий</em><br/><strong>лист</strong>. Здесь продолжается история. '+filler.slice(0,800)+'</p>');
const epub={name:'Поиск.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(epubs))};
function pdfBook(){const stream='BT /F1 14 Tf 50 850 Td (first phrase) Tj 0 -690 Td (Last) Tj 0 -24 Td (phrase) Tj ET';
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 900] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let s='%PDF-1.4\n',a=[0];for(let i=0;i<objs.length;i++){a.push(s.length);s+=i+1+' 0 obj\n'+objs[i]+'\nendobj\n'}const at=s.length;s+='xref\n0 6\n0000000000 65535 f \n'+a.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+at+'\n%%EOF';return {name:'Synthetic-search.pdf',mimeType:'application/pdf',buffer:Buffer.from(s)}}
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const open=async(p,f)=>{await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles(f);await p.waitForSelector('#reader:not([hidden])');await p.waitForFunction(()=>!document.querySelector('#reader').inert);await p.evaluate(()=>document.fonts.ready)};
async function find(p,v,mobile){if(!await p.locator('#reader-menu').isVisible()){if(await p.locator('#reader-menu-toggle').getAttribute('aria-expanded')==='true')await p.locator('#reader-menu-toggle').click();await p.locator('#reader-menu-toggle').click()}await p.locator('#find').click();await p.locator('#query').fill(v);await p.locator('#runfind').click()}
async function hitState(p){return p.evaluate(()=>{
 const active=globalThis.CSS?.highlights?.get('mango-book-search'),fallback=[...document.querySelectorAll('#page .book-search-fallback')];let range=active&&[...active][0];if(!range&&fallback.length){range=new Range();range.setStartBefore(fallback[0]);range.setEndAfter(fallback.at(-1))}
 if(!range)return null;let first=range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer:range.startContainer.parentElement;
 const b=document.querySelector('#page').getBoundingClientRect(),r=[...range.getClientRects()].filter(x=>x.width>.1&&x.height>0);
 return {text:range.toString(),visible:r.some(x=>x.left>=b.left-2&&x.left<b.right&&x.top<b.bottom&&x.bottom>b.top),renderedIndex:+document.querySelector('#section').value,matchedChapter:first.closest('[data-chapter]')?.dataset.chapter,scrollTop:document.querySelector('#page').scrollTop,scrollLeft:document.querySelector('#page').scrollLeft,quoteButtonVisible:!document.querySelector('#capture').hidden,inside:first.closest('.pdf-textlayer')!==null,rangeLength:r.length};
})}
const hasHit=p=>p.waitForFunction(()=>globalThis.CSS?.highlights?.get('mango-book-search')?.size||document.querySelector('#page .book-search-fallback'));
try{for(const cfg of [{label:'desktop-spread',width:1160,height:740,dark:false,flow:'page',mobile:false},{label:'phone-scroll-dark',width:390,height:820,dark:true,flow:'scroll',mobile:true},{label:'phone-page-fallback',width:390,height:820,dark:false,flow:'page',mobile:true,fallback:true}]){
 const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},hasTouch:cfg.mobile,isMobile:cfg.mobile}),p=await ctx.newPage(),errors=[];p.setDefaultTimeout(9000);p.on('pageerror',e=>{errors.push(String(e));console.error(e)});
 await p.addInitScript(c=>{localStorage.setItem('prefs',JSON.stringify({uiTheme:c.dark?'dark':'light',paper:c.dark?'dark':'paper',flow:c.flow}));if(c.fallback)Object.defineProperty(window,'Highlight',{value:undefined})},cfg);
 await p.goto(url);await open(p,epub);await find(p,'тихий лист',cfg.mobile);await p.waitForFunction(()=>document.querySelectorAll('#results button').length===3);
 check(await p.locator('#results button').count()===3,cfg.label+' every occurrence, including repeats in one paragraph');await p.locator('#results button').nth(2).click();await hasHit(p);
 let s=await hitState(p);check(s.text==='Тихий\nлист'&&s.visible,cfg.label+' selected final occurrence across inline markup and line break is visible: '+JSON.stringify(s));
 check(cfg.flow==='scroll'?s.matchedChapter==='1'&&s.scrollTop>cfg.height:s.renderedIndex===1&&s.scrollLeft>cfg.width,cfg.label+' jumps to exact place deep in chapter');
 check(!s.quoteButtonVisible&&await p.locator('#quote').isHidden(),cfg.label+' find does not create selection or quote');
 if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,cfg.label+'.png')});
 await p.waitForTimeout(500);check(!!await hitState(p),cfg.label+' result stays visible long enough after navigation');
 await p.mouse.click(cfg.width/2,cfg.height/3);await p.waitForFunction(()=>!CSS.highlights?.has('mango-book-search')&&!document.querySelector('.book-search-fallback'));
 check(!await hitState(p),cfg.label+' ordinary center tap clears search highlighting');
 await find(p,'тихий лист',cfg.mobile);await p.waitForFunction(()=>document.querySelectorAll('#results button').length===3);await p.locator('#results button').nth(2).click();await hasHit(p);
 await p.mouse.move(cfg.width/2,cfg.height/3);await p.mouse.wheel(0,200);await p.waitForFunction(()=>!CSS.highlights?.has('mango-book-search')&&!document.querySelector('.book-search-fallback'));
 check(!await hitState(p),cfg.label+' wheel or scroll clears search highlighting');
 await find(p,'тихий лист',cfg.mobile);await p.waitForFunction(()=>document.querySelectorAll('#results button').length===3);await p.locator('#results button').nth(2).click();await hasHit(p);
 if(cfg.label==='desktop-spread'){
  await p.waitForTimeout(2600);await find(p,'тихий лист',cfg.mobile);await p.locator('#results button').first().click();await hasHit(p);await p.waitForTimeout(2300);
  check((await hitState(p))?.text==='ТИХИЙ ЛИСТ',cfg.label+' old timer cannot remove the newest match');
  await p.waitForFunction(()=>!CSS.highlights?.has('mango-book-search')&&!document.querySelector('.book-search-fallback'),{},{timeout:4200});
  check(!await hitState(p),cfg.label+' automatic timeout removes the newest match without navigation');
 }
 if(cfg.fallback){
  // Select an overlapping genuine quote while the temporary fallback wrapper
  // is present, let it expire, and verify exact selection survives cleanup.
  await p.evaluate(()=>{let marks=[...document.querySelectorAll('.book-search-fallback')],r=new Range();r.setStartBefore(marks[0]);r.setEndAfter(marks.at(-1));let s=getSelection();s.removeAllRanges();s.addRange(r)});
  await p.waitForSelector('#capture:not([hidden])');await p.waitForFunction(()=>!document.querySelector('.book-search-fallback'),{},{timeout:7000});
  check((await p.evaluate(()=>getSelection().toString())).replace(/\s/g,'')==='Тихийлист',cfg.label+' fallback expiry retains real quote text selection');
  await p.locator('#quote').click();await p.waitForFunction(()=>!document.querySelector('#capture:not([hidden])'));
  await p.locator('#page mark:not(.book-search-fallback)').first().waitFor({state:'attached'});check(await p.locator('#page mark:not(.book-search-fallback)').count()>=1,cfg.label+' quoted text stored independently from transient highlight');
 }
 await find(p,'небылица',cfg.mobile);check(!await hitState(p),cfg.label+' new query clears old mark');await p.waitForFunction(()=>document.querySelector('#results p')?.textContent.includes('нет'));await p.locator('#query').fill('тихий лист');await p.locator('#query').press('Enter');await p.locator('#results button').first().click();await hasHit(p);s=await hitState(p);check(s.text==='ТИХИЙ ЛИСТ'&&s.visible,cfg.label+' changing result moves mark to first chapter');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');check(!await hitState(p),cfg.label+' closed book retains no search mark');
 await open(p,pdfBook());await find(p,'last phrase',cfg.mobile);await p.waitForSelector('#results button');await p.locator('#results button').click();await hasHit(p);s=await hitState(p);check(s.text.replace(/\s/g,'')==='Lastphrase'&&s.inside&&s.visible,cfg.label+' phrase across real PDF text spans is marked over canvas: '+JSON.stringify(s));
 await p.mouse.click(cfg.width/2,cfg.height/2);await p.waitForFunction(()=>!CSS.highlights?.has('mango-book-search')&&!document.querySelector('.book-search-fallback'));
 check(!await hitState(p),cfg.label+' PDF ordinary tap clears only search paint');
 check(errors.length===0,cfg.label+' no runtime errors');await ctx.close();
}console.log(count+' checks passed.')}finally{await browser.close();server.close()}
