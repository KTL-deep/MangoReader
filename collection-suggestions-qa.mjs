import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {collectionNames,resolveCollection,matchingCollections} from './collections.js';
import {mergeBook,cleanBook,positionToken} from './sync-merge.js';
let checks=0;function check(v,label){assert.ok(v,label);checks++;console.log('PASS '+label)}
const scopeA='a'.repeat(64),scopeB='b'.repeat(64),dbName='mango-reader-account-'+'c'.repeat(64);
const make=(id,title,collection,extra={})=>({id:id.repeat(64),title,collection,author:'',ext:'txt',fileName:title+'.txt',parts:5,idx:2,readPct:38,y:0,syncPositionAt:12,lastRead:13,leaf:{p:1,c:4,chapter:2},state:'Читаю',tags:['fixture'],quotes:[{id:'q',idx:2,p:1,text:'Тестовая цитата',comment:'Комментарий'}],bookmarks:[{id:'b',idx:2,p:1,c:4,label:'Место'}],...extra});
const books=[
 make('1','Первая книга','Архитектура',{sourcePresence:{[scopeA]:true}}),
 make('2','Вторая книга','Архитектура',{sourcePresence:{[scopeA]:true}}),
 make('3','Старый вариант','  архитектура  ',{sourcePresence:{[scopeA]:true}}),
 make('4','Город','Городские исследования',{sourcePresence:{[scopeA]:true}}),
 make('5','Учебник','Архитектурная история',{sourcePresence:{[scopeA]:true}}),
 make('6','Целевая книга','',{sourcePresence:{[scopeA]:true,[scopeB]:true}}),
 make('7','Другая папка','Другая подборка',{sourcePresence:{[scopeB]:true}}),
 make('8','Удалённая книга','Архив удалённых',{deletedAt:Date.now(),sourcePresence:{[scopeA]:true}}),
 make('9','Метаданные без файла','Скрытая локальная',{sourcePresence:{[scopeB]:true}}),
 make('d','Локальная книга','Локальная подборка')
];
const target=books[5],name='Архитектура';
check(collectionNames(books.slice(0,6)).filter(x=>x.toLowerCase()==='архитектура').length===1,'dedup existing case/space variants without modifying books');
check(resolveCollection('  АРХИТЕКТУРА ',collectionNames(books))===name&&resolveCollection(' Новая ',[])==='Новая','canonical existing spelling, trim new name');
check(matchingCollections('АРХИ',collectionNames(books)).length===3&&matchingCollections('исследования',collectionNames(books))[0]==='Городские исследования','case-insensitive substring and prefix suggestions');
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),modules=new Set(['local-library.js','sync-merge.js','reading-progress.js','pdf-anchors.js']);
const server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost');if(u.pathname==='/seed')return res.setHeader('content-type','text/html').end('<!doctype html><meta charset="utf-8">');
 const name=u.pathname.split('/').pop(),file=u.pathname.startsWith('/qa/')&&modules.has(name)?path.resolve(name):path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));
 if(!modules.has(name)&&!file.startsWith(dir+path.sep))throw Error();
 res.setHeader('content-type',file.endsWith('.mjs')||file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'application/octet-stream');res.end(await fs.readFile(file))
}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
const rows=p=>p.locator('#catalog .tile-title strong').allTextContents();
const suggestions=p=>p.locator('#collection-suggestions [role=option]').allTextContents();
const read=(p,id,db)=>p.evaluate(async({id,db})=>{let {libraryDb,storeForDb}=await import('/qa/local-library.js'),conn=await libraryDb(db),x=await storeForDb(conn).get(id);conn.close();return x},{id,db});
async function openCard(p,title=target.title){await p.locator('#catalog .shelf-tile').filter({hasText:title}).locator('.tile-more').click();await p.waitForSelector('#bookinfo[open]');await p.waitForTimeout(185)}
async function seed(cfg){
 const mobile=cfg.w<1000||!!cfg.scoped,ctx=await browser.newContext({viewport:{width:cfg.w,height:cfg.h},hasTouch:mobile,isMobile:mobile}),p=await ctx.newPage();p.setDefaultTimeout(9500);
 await p.goto(url+'/seed');await p.evaluate(async ({books,cfg,dbName,scopeA})=>{
  const {libraryDb,activateLibraryName}=await import('/qa/local-library.js');let db=await libraryDb(cfg.scoped?dbName:undefined);
  await new Promise((ok,no)=>{const t=db.transaction(['books','files'],'readwrite');for(const m of books){t.objectStore('books').put(m);if(!m.id.startsWith('9'))t.objectStore('files').put(new File(['Synthetic text'],m.fileName),m.id)}t.oncomplete=ok;t.onerror=no});
  if(cfg.scoped){await activateLibraryName(dbName);localStorage.setItem('readerScopedView:'+dbName,scopeA)}
  db.close();localStorage.setItem('prefs',JSON.stringify({uiTheme:cfg.dark?'dark':'light'}));
 },{books,cfg,dbName,scopeA});await p.goto(url);await p.waitForSelector('#library:not([hidden])');return {ctx,p,mobile}
}
let saved;
try{
 for(const cfg of [{w:320,h:645,dark:false},{w:320,h:645,dark:true},{w:390,h:844,dark:false},{w:390,h:844,dark:true},{w:768,h:1024,dark:true,scoped:true},{w:1024,h:667,dark:false,scoped:true},{w:1180,h:760,dark:false},{w:1180,h:760,dark:true}]){
 const lab=cfg.w+' '+(cfg.dark?'dark':'light')+(cfg.scoped?' scope':'');
 if(process.env.READER_COLLECTION_ONLY&&!process.env.READER_COLLECTION_ONLY.split(',').includes(lab.replaceAll(' ','-')))continue;
 const {ctx,p,mobile}=await seed(cfg),db=cfg.scoped?dbName:undefined;
 await openCard(p);const input=p.locator('#collection'),list=p.locator('#collection-suggestions');
 check(await list.isHidden(),lab+' opening card remains compact before typing');
 await input.fill('АРХИ');await p.waitForSelector('#collection-suggestions:not([hidden])');
 const values=await suggestions(p);check(values.length===2&&values.includes(name)&&values.includes('Архитектурная история'),lab+' partial case-insensitive suggestions, no legacy duplicate');
 const g=await p.evaluate(()=>{const card=document.querySelector('#bookinfo'),input=document.querySelector('#collection'),list=document.querySelector('#collection-suggestions'),r=card.getBoundingClientRect(),i=input.getBoundingClientRect(),l=list.getBoundingClientRect(),o=list.querySelector('button').getBoundingClientRect();return {width:r.width,x:i.x,lx:l.x,iw:i.width,lw:l.width,below:l.top>=i.bottom-1,fit:r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5&&card.scrollWidth<=card.clientWidth+1&&list.scrollWidth<=list.clientWidth+1,fg:getComputedStyle(list.querySelector('button')).color,bg:getComputedStyle(list).backgroundColor,touch:o.height}});
 check(g.fit&&g.below&&Math.abs(g.x-g.lx)<1&&Math.abs(g.iw-g.lw)<1&&g.fg!==g.bg&&(!mobile||g.touch>=44),lab+' list is readable, aligned and in bounds '+JSON.stringify(g));
 if(process.env.READER_SHOTS&&(cfg.w===390||cfg.w===1180))await p.screenshot({path:path.join(process.env.READER_SHOTS,'collection-'+lab.replaceAll(' ','-')+'.png'),animations:'disabled'});
 await input.press('ArrowDown');check(await input.getAttribute('aria-activedescendant')==='collection-option-0',lab+' keyboard exposes active suggestion');
 await input.press('Escape');check(await list.isHidden()&&await p.locator('#bookinfo').isVisible(),lab+' Escape closes suggestions not book card');
 await input.fill('АрхИТЕКТУРА');await p.waitForSelector('#collection-suggestions:not([hidden])');
 if(mobile){await list.getByRole('option',{name,exact:true}).tap()}else{await input.press('ArrowDown');await input.press('Enter')}
 check(await input.inputValue()===name&&await list.isHidden(),lab+' '+(mobile?'touch':'keyboard')+' selects exact stored name');
 await p.locator('#saveinfo').click();await p.waitForSelector('#bookinfo',{state:'hidden'});const x=await read(p,target.id,db);saved=x;
 check(x.collection===name&&JSON.stringify(x.quotes)===JSON.stringify(target.quotes)&&JSON.stringify(x.bookmarks)===JSON.stringify(target.bookmarks)&&positionToken(x)===positionToken(target),lab+' save uses causal metadata without changing position/notes');
 check((await read(p,books[2].id,db)).collection===books[2].collection,lab+' legacy variant not silently rewritten');
 const filterNames=await p.locator('#group optgroup option[value^="c:"]').allTextContents();check(filterNames.filter(v=>v.toLowerCase()==='архитектура').length===1,lab+' group filter exposes one logical collection');
 await p.locator('#group').evaluate(e=>{e.value='c:Архитектура';e.dispatchEvent(new Event('change'))});await p.waitForFunction(()=>document.querySelectorAll('#catalog .tile-open').length===4);check((await rows(p)).includes(target.title)&&(await rows(p)).includes(books[2].title),lab+' group filter includes saved book and legacy case variant');
 await p.locator('#group').evaluate(e=>{e.value='';e.dispatchEvent(new Event('change'))});await p.waitForFunction(()=>document.querySelectorAll('#catalog .tile-open').length>4);
 await p.locator('#searchtoggle').click();await p.locator('#search').fill('Архитектурная история');await p.waitForFunction(()=>document.querySelectorAll('#catalog .tile-open').length===1);check((await rows(p))[0]===books[4].title,lab+' shelf search finds collection names');await p.locator('#searchtoggle').click();
 await openCard(p);await input.fill('   архитектура   ');await p.locator('#saveinfo').click();await p.waitForSelector('#bookinfo',{state:'hidden'});check((await read(p,target.id,db)).collection===name,lab+' typing case/space variant and saving cannot create duplicate');
 await openCard(p);await input.fill(' Новая подборка ');check(await list.isHidden(),lab+' no irrelevant suggestions for new name');await p.locator('#saveinfo').click();await p.waitForSelector('#bookinfo',{state:'hidden'});
 check((await read(p,target.id,db)).collection==='Новая подборка',lab+' new name trimmed and saved');
 await openCard(p,'Первая книга');await input.fill('новая под');check((await suggestions(p))[0]==='Новая подборка',lab+' newly saved collection suggested to another book');
 await input.fill('');const all=await suggestions(p);check(!all.includes('Архив удалённых')&&!all.includes('Скрытая локальная')&&(!cfg.scoped||!all.includes('Другая подборка')&&!all.includes('Локальная подборка')),lab+' only current visible, non-deleted collections suggested');
 await p.locator('#cancelinfo').click();await p.waitForSelector('#bookinfo',{state:'hidden'});check((await read(p,books[0].id,db)).collection===name,lab+' cancel does not change original collection');
 await p.reload();await p.waitForSelector('#library:not([hidden])');check((await read(p,target.id,db)).collection==='Новая подборка',lab+' collection survives reload');
 await ctx.close()
 }
 const merged=(await mergeBook(cleanBook(target),cleanBook(saved))).book;check(merged.collection===saved.collection&&positionToken(merged)===positionToken(target),'causal collection edit converges with previous replica without altering anchor');
 console.log(checks+' collection suggestion checks passed')
}finally{await browser.close();server.close()}
