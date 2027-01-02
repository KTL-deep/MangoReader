// Decimal display on the actual reader and shelf. Synthetic local profiles only.
import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';import {preciseReadingProgress,displayedProgress} from './reading-progress.js';import {cleanBook,positionProjection} from './sync-merge.js';
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const text=Array.from({length:333},(_,i)=>'Тихая набережная, утренний ветер и лодки у причала. Наблюдение '+i+'. '+('Свет поднимается над домами. '.repeat(2+i%4))).join('\n');
const records=p=>p.evaluate(()=>new Promise((resolve,reject)=>{let r=indexedDB.open('mango-reader-v1',2);r.onerror=reject;r.onsuccess=()=>{let db=r.result,q=db.transaction('books').objectStore('books').getAll();q.onsuccess=()=>{resolve(q.result);db.close()};q.onerror=reject}}));
const waitRecord=async(p,pred)=>{for(let i=0;i<80;i++){let a=await records(p);if(pred(a[0]))return a[0];await p.waitForTimeout(100)}throw Error('Missing durable reader position')};
let count=0;function check(v,label){assert.ok(v,label);console.log('PASS '+label);count++}
const show=async p=>{await p.waitForSelector('#reader:not([hidden])');await p.waitForFunction(()=>!document.querySelector('#reader').inert);await p.evaluate(()=>document.fonts.ready)};
const boundaryValues=[['Начало',0,'0,0%'],['Малая доля',.06,'0,1%'],['Почти конец',99.96,'99,9%'],['Завершено',100,'100,0%']];
try{
for(const width of [320,390,1180])for(const dark of [false,true]){
 const ctx=await browser.newContext({viewport:{width,height:width===320?645:width===390?844:760},hasTouch:width<600,isMobile:width<600}),p=await ctx.newPage();p.setDefaultTimeout(9000);let errors=[];p.on('pageerror',e=>errors.push(e.message));const label=width+' '+(dark?'dark':'light');
 await p.addInitScript(({dark})=>{if(!localStorage.getItem('prefs'))localStorage.setItem('prefs',JSON.stringify({uiTheme:dark?'dark':'light',paper:dark?'dark':'paper',counterMode:'percent'}))},{dark});await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.locator('#file').setInputFiles({name:'Тихая набережная.txt',mimeType:'text/plain',buffer:Buffer.from(text)});await show(p);
 check(await p.locator('#counter').textContent()==='0,0%',label+' actual untouched book shows 0,0%');
 await p.locator('#page').press('ArrowRight');const m=await waitRecord(p,m=>m?.leaf?.spread>0||m?.idx>0);
 const expected=displayedProgress(preciseReadingProgress(m))+'%';await p.waitForFunction(v=>document.querySelector('#counter').textContent===v,expected);
 check(/^\d+,\d%$/.test(expected)&&preciseReadingProgress(m)>0&&m.progressGeometry?.version===1,label+' actual anchor yields decimal '+expected);
 check(Number.isInteger(cleanBook(m).readPct)&&!Object.hasOwn(cleanBook(m),'progressGeometry')&&!Object.hasOwn(cleanBook(m),'progressMeasurement')&&!JSON.stringify(positionProjection(m)).includes('progressGeometry'),label+' unchanged integer protocol; local precision never sent');
 await p.locator('#showcontrols').click();await p.waitForFunction(()=>document.querySelector('#counter').textContent.includes('/'));await p.locator('#showcontrols').click();check(await p.locator('#counter').textContent()===expected,label+' toggling counter preserves decimal and reading place');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');
 check(await p.locator('#catalog .tile-progress span:last-child').textContent()===expected&&await p.locator('#continue .tile-progress span:last-child').textContent()===expected,label+' continue card and shelf match reader');
 await p.reload();await p.waitForSelector('#catalog .tile-open');check(await p.locator('#catalog .tile-progress span:last-child').textContent()===expected,label+' precise shelf progress survives reload');
 // Directly seed boundary fixtures in this isolated test profile; no real books.
 await p.evaluate(async rows=>{let db=await new Promise((ok,no)=>{let r=indexedDB.open('mango-reader-v1',2);r.onsuccess=()=>ok(r.result);r.onerror=no});await new Promise((ok,no)=>{let tx=db.transaction(['books','files'],'readwrite');rows.forEach(([title,readPct],i)=>{let id=(i+1).toString().repeat(64);tx.objectStore('books').put({id,title,ext:'txt',fileName:title+'.txt',author:'Тест',parts:1,idx:0,y:0,readPct,quotes:[],bookmarks:[],state:'Читаю',lastRead:0});tx.objectStore('files').put(new File(['fixture'],title+'.txt'),id)});tx.oncomplete=ok;tx.onerror=no});db.close()},boundaryValues);
 await p.reload();await p.waitForFunction(()=>document.querySelectorAll('#catalog .tile-open').length===5);
 for(const [title,,display] of boundaryValues){const card=p.locator('#catalog .tile-open').filter({hasText:title});check(await card.locator('.tile-progress span:last-child').textContent()===display,label+' '+title+' '+display)}
 for(let i=0;i<2;i++){
  const geometry=await p.locator('#catalog .tile-progress').evaluateAll(nodes=>nodes.every(n=>{const r=n.getBoundingClientRect(),l=n.lastElementChild,t=l.getBoundingClientRect();return t.left>=r.left-.5&&t.right<=r.right+.5&&l.scrollWidth<=l.clientWidth+1&&t.width>15&&r.right<=innerWidth+.5}));
  check(geometry,label+' all percent labels fit '+(i?'list':'grid'));
  if(i===0&&width===390&&process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,'progress-shelf-390-'+(dark?'dark':'light')+'.png')});
  if(i===0)await p.locator('#layout').click();
 }
 await p.locator('.chips [data-state="Прочитано"]').click();await p.waitForFunction(()=>document.querySelectorAll('#catalog .tile-open').length===1);check(await p.locator('#catalog .tile-title strong').textContent()==='Завершено',label+' 99,9% remains unfinished');
 check(!errors.length,label+' no uncaught runtime errors');await ctx.close()
}
console.log(count+' decimal progress checks passed')
}finally{await browser.close();server.close()}
