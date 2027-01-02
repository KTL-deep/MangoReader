// Synthetic IDB/WebDAV-only test: no credentials or real files/books.
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {createServer} from 'node:http';import {chromium} from 'playwright-core';
import {positionProjection,mergePositionProjections,projectPositionIntoBook,positionToken} from './sync-merge.js';
import {createPositionOutbox} from './position-outbox.js';
const dist=path.resolve(process.env.READER_QA_DIST||'dist'),id='a'.repeat(64),state='Отложено';
const fixture={id,title:'Синтетическая книга',author:'Тест',ext:'txt',fileName:'Test.txt',parts:8,idx:4,y:350,anchor:9,dy:-4,leaf:{p:7,c:12,chapter:4,spread:3,r:.6},readPct:75,syncPositionAt:37,lastRead:39,state,collection:'Классика',tags:['Тег'],bookmarks:[{id:'p',idx:3,p:2}],quotes:[{id:'q',text:'Цитата',comment:'Комментарий'}],addedAt:13};
const modules=new Set(['local-library.js','sync-merge.js','reading-progress.js','pdf-anchors.js']);
const server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost');if(u.pathname==='/seed')return res.setHeader('content-type','text/html').end('<!doctype html><meta charset="utf-8">');
 const name=u.pathname.split('/').pop(),file=u.pathname.startsWith('/qa/')&&modules.has(name)?path.resolve(name):path.resolve(dist,'.'+(u.pathname==='/'?'/index.html':u.pathname));
 if(!modules.has(name)&&!file.startsWith(dist+path.sep))throw Error();
 res.setHeader('content-type',file.endsWith('.mjs')||file.endsWith('.js')?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'application/octet-stream');res.end(await fs.readFile(file))
 }catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
async function openCard(p){if(!await p.locator('#catalog .tile-more').isVisible())await p.locator('#layout').click();await p.locator('#catalog .tile-more').click();await p.waitForSelector('#bookinfo[open]')}
async function latest(p){return p.evaluate(async id=>{const {libraryDb,storeForDb}=await import('/qa/local-library.js');let db=await libraryDb(),store=storeForDb(db);const x=await store.get(id),file=await store.file(id);db.close();return {x,size:file?.size}},id)}
try{let saved;
 for(const [width,dark] of [[320,true],[390,false],[1180,false],[1180,true]]){
 const ctx=await browser.newContext({viewport:{width,height:width<600?690:800},isMobile:width<600,hasTouch:width<600}),p=await ctx.newPage();p.setDefaultTimeout(10000);await p.goto(url+'/seed');
 await p.evaluate(async({fixture,dark})=>{let {libraryDb}=await import('/qa/local-library.js'),db=await libraryDb();await new Promise((ok,no)=>{const tx=db.transaction(['books','files'],'readwrite');tx.objectStore('books').put(fixture);tx.objectStore('files').put(new File(['test fixture'],'Test.txt'),fixture.id);tx.oncomplete=ok;tx.onerror=no});db.close();localStorage.setItem('prefs',JSON.stringify({uiTheme:dark?'dark':'light'}))},{fixture,dark});
 await p.goto(url);await p.waitForSelector('.tile-open');await openCard(p);
 const bounds=await p.evaluate(()=>{const card=document.querySelector('#bookinfo'),r=card.getBoundingClientRect(),boxes=['#collection','#tags','#bookinfo [data-select="state"] .select-trigger'].map(sel=>{let b=document.querySelector(sel).getBoundingClientRect();return [Math.round(b.x),Math.round(b.width)]});
 return {boxes,width:r.width,fit:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&card.scrollWidth<=card.clientWidth+1}});
 assert(bounds.fit&&bounds.width<=369,JSON.stringify(bounds));assert.deepEqual(bounds.boxes[0],bounds.boxes[1]);assert.deepEqual(bounds.boxes[1],bounds.boxes[2]);
 await p.locator('#resetprogress').click();await p.locator('#cancelresetprogress').click();assert.equal((await latest(p)).x.readPct,75);assert(await p.locator('#bookinfo').evaluate(x=>x.open));
 await p.locator('#resetprogress').click();await p.locator('#confirmresetprogress').click();await p.waitForFunction(()=>!document.querySelector('#bookinfo').open&&document.querySelector('.tile-progress')?.textContent==='0,0%');
 const {x,size}=await latest(p);saved=x;assert.equal(size,12);for(const field of ['title','tags','quotes','bookmarks','state','collection','parts','lastRead','addedAt'])assert.deepEqual(x[field],fixture[field],field);
 assert.deepEqual([x.idx,x.y,x.anchor,x.dy,x.readPct,x.leaf],[0,0,null,0,0,null]);assert.notEqual(positionToken(x),positionToken(fixture));assert(x.syncPositionAt>fixture.syncPositionAt);
 await p.reload();await p.waitForSelector('.tile-open');assert.equal((await latest(p)).x.readPct,0);await p.locator('[data-state="Читаю"]').click();await p.waitForFunction(()=>document.querySelectorAll('.tile-open').length===0);await p.locator('[data-state="Отложено"]').click();await p.waitForSelector('.tile-open');console.log('PASS actual three-dot book menu, aligned fields, cancel, reset, preserved annotations/status, reload, reading and deferred filters '+width+' '+(dark?'dark':'light'));
 await ctx.close()}
 const old=positionProjection(fixture),next=positionProjection(saved);
 assert.deepEqual(mergePositionProjections(old,next).projection,mergePositionProjections(next,old).projection);let other=structuredClone(fixture);const projected=projectPositionIntoBook(other,next);assert(projected.changed);other=projected.book;assert.equal(other.readPct,0);assert.equal(other.idx,0);assert.deepEqual(other.quotes,fixture.quotes);
 let ids=[],on=true,remote=old,sendCount=0;const api={readPending:()=>ids,writePending:(_,v)=>{ids=v},push:async()=>{if(!on)throw Error('offline');remote=mergePositionProjections(remote,next).projection;sendCount++;return {ok:true}}};
 let queue=createPositionOutbox(api);on=false;queue.adopt('fake-scope');queue.changed(id);await queue.flush(id);assert.deepEqual(ids,[id]);queue.adopt(null);on=true;queue=createPositionOutbox(api);queue.adopt('fake-scope');await queue.flush(id);assert.deepEqual(ids,[]);assert(sendCount>=1);queue.adopt(null);other=structuredClone(fixture);const applied=projectPositionIntoBook(other,remote);assert(applied.changed);other=applied.book;assert.equal(other.readPct,0);console.log('PASS causal zero position dominates prior anchor on peer, offline outbox restores on restart and ACKs without touching annotations');
}finally{await browser.close();await new Promise(r=>server.close(r))}
