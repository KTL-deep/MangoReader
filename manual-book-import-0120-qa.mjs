// Compiled Reader UI with a strict in-memory simulation of the native DAV IPC.
// Run after npm run build. No credentials, real accounts, or network books used.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {cleanBook,bumpPosition,positionProjection} from './sync-merge.js';

const endpoint='https://reader-fixture.invalid/remote.php/dav/files/demo/',user='demo';
const A='Shelf A',B='Полка Б',C='Batch',joined='MangoReader',preferred='Mango Reader';
const actor='a1234567-1234-4123-8123-123456789012';
const content=Buffer.from(Array.from({length:220},(_,i)=>'Chapter paragraph '+i+'. '+('A synthetic reading fixture. '.repeat(24))).join('\n\n'));
const digest=b=>createHash('sha256').update(b).digest('hex'),id=digest(content),etag=b=>'"'+digest(b).slice(0,20)+'"';
const json=x=>Buffer.from(JSON.stringify(x)),prefix=decodeURIComponent(new URL(endpoint).pathname);
const original={id,title:'Shared',author:'Example',fileName:'Shared.txt',parts:1,ext:'txt',lastRead:1700000000000,syncPositionAt:1700000000000,readPct:11,leaf:{p:19,c:0,r:.11},tags:['A private tag'],bookmarks:[{idx:0,p:19,y:0,label:'A bookmark'}],quotes:[{id:'quote-a',idx:0,p:19,start:0,end:7,text:'Chapter',comment:'A private comment'}]};
const book=cleanBook(original),recent=bumpPosition({...book,readPct:37,leaf:{p:81,c:0,r:.37}},actor);
const shard=json({version:2,device:actor,books:[book]}),h=digest(shard);
const seed=new Map([['',null],['devices',null],['books',null],['positions',null],['books/'+id+'.bin',content],['devices/'+actor+'.json',json({version:1,device:actor,books:[book]})],['devices/'+actor+'.'+h+'.json',shard],['devices/'+actor+'.v2.json',json({version:2,device:actor,count:1,shards:[{hash:h,count:1}]})],['positions/'+id+'.json',json(positionProjection(recent))]]);
const roots=new Map([[A+'/'+joined,new Map(seed)]]),events=[],violations=[],sources=new Map([[A,new Map([['Shared.txt',content],['Only A.txt',Buffer.from('Only A exists here.')]])],[B,new Map([['Shared.txt',content],['Only B.txt',Buffer.from('Only B exists here.')]])]]);
sources.set(C,new Map(Array.from({length:18},(_,i)=>['Batch '+i+'.txt',Buffer.from('Batch book '+i+'. '+'Example content. '.repeat(30))])));
let offline=false,failSource=false,delaySource=0;
const bookTraffic=e=>e.k==='source-list'||e.k.startsWith('source/')||e.k==='books'||e.k.startsWith('books/');
function noBooks(since,label){const actual=events.slice(since).filter(bookTraffic);check(!actual.length,label+' (metadata requests '+(events.length-since)+')')}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<200;i++){if(await fn())return;await sleep(50)}throw Error('Timed out: '+label)}
let checks=0;
function check(v,label){assert.ok(v,label);console.log('PASS '+label);checks++}
const encoded=s=>s.split('/').map(encodeURIComponent).join('/'),xmlEscape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function xml(base,items){return '<d:multistatus xmlns:d="DAV:">'+[ ['',null],...items ].map(([n,b])=>'<d:response><d:href>'+xmlEscape(encoded(base)+encodeURIComponent(n)+(n&&b===null?'/':''))+'</d:href><d:propstat><d:prop><d:resourcetype>'+(b===null?'<d:collection/>':'')+'</d:resourcetype><d:getcontentlength>'+(b?.length||0)+'</d:getcontentlength><d:getetag>'+(b?etag(b):'""')+'</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')+'</d:multistatus>'}
function transport(){
 let saved=null;
 return async(cmd,a={})=>{
  const ret=(status,body,tag=null,p=null)=>({status,body:Buffer.from(body||'').toString('base64'),etag:tag,path:p});
  if(cmd==='reader_vault_status')return {available:true,configured:!!saved,...saved};
  if(cmd==='reader_vault_save'){saved={endpoint:a.endpoint,user:a.user};return}
  if(cmd==='reader_vault_clear'){saved=null;return}
  if(cmd==='reader_dav_probe')return {ok:true,status:401,message:'Synthetic HTTPS OK'};
  if(cmd==='reader_update_check'||cmd==='battery_percent'||cmd==='reader_vault_set_folder')return null;
  if(cmd!=='reader_dav'&&cmd!=='reader_dav_stored')throw Error('Unsupported mock command '+cmd);
  try{
   const {path:k,method,scope,sourceFolder,etag:expected}=a;
   const u=new URL(a.endpoint||a.expectedEndpoint);assert.equal(u.origin,new URL(endpoint).origin);
   const p=decodeURIComponent(u.pathname);assert.ok(p.startsWith(prefix));
   const parts=p.slice(prefix.length).split('/').filter(Boolean);if(sourceFolder!=='.'){assert.ok(sourceFolder);parts.push(...sourceFolder.split('/'))}
   const group=parts.join('/');assert.ok(sources.has(group),'unexpected account root or source: '+group);assert.ok(scope==null||scope==='selected-joined','account-level / unknown scope '+scope);
   const root=group+'/'+(scope==='selected-joined'?joined:preferred),base=prefix+group+'/',isSource=k==='source-list'||k.startsWith('source/'),loc=isSource?group:root;
   events.push({loc,scope:scope??null,method,k});if(offline)return ret(503);if(isSource&&method==='GET'&&delaySource)await sleep(delaySource);assert.ok(!['DELETE','MOVE','COPY'].includes(method),'destructive operation without explicit action');
   if(isSource){
    assert.ok(scope==null);const files=sources.get(group);
    if(k==='source-list'){if(offline||failSource)return ret(503);assert.equal(method,'PROPFIND');const dirs=[...roots.keys()].filter(x=>x.startsWith(group+'/')).map(x=>[x.slice(group.length+1),null]);return ret(207,xml(base,[...files,...dirs]),null,encoded(base))}
    assert.ok(method==='HEAD'||method==='GET');const name=decodeURIComponent(k.slice(7)),b=files.get(name);if(!b)return ret(404);if(expected&&expected!==etag(b))return ret(412);return ret(200,method==='GET'?b:null,etag(b),encoded(base+name))
   }
   if(!roots.has(root)){if(method==='MKCOL'&&k===''){roots.set(root,new Map([['',null]]));return ret(201)}return ret(404)}
   const tree=roots.get(root),b=tree.get(k),baseKey=prefix+root+'/'+(k?k+'/':'');
   if(method==='PROPFIND'){
    if(b===undefined)return ret(404);assert.equal(b,null);
    const pre=k?k+'/':'';return ret(207,xml(baseKey,[...tree].filter(([key])=>key!==k&&key.startsWith(pre)&&!key.slice(pre.length).includes('/')).map(([key,v])=>[key.slice(pre.length),v])),null,encoded(baseKey))
   }
   if(method==='MKCOL'){if(tree.has(k))return ret(405);assert.ok(tree.has(k.split('/').slice(0,-1).join('/')));tree.set(k,null);return ret(201)}
   if(method==='HEAD'||method==='GET'){if(!b)return ret(404);return ret(200,method==='GET'?b:null,etag(b),encoded(prefix+root+'/'+k))}
   if(method==='PUT'){if(expected&&(!b||expected!==etag(b))||a.immutable&&tree.has(k))return ret(412);assert.ok(tree.has(k.split('/').slice(0,-1).join('/')),'missing parent '+k);const out=Buffer.from(a.payload,'base64');tree.set(k,out);return ret(201,null,etag(out))}
   throw Error('Unsupported operation '+method)
  }catch(e){violations.push(e.message);throw e}
 }
}
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();
 res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))
}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
let browser;const rows=p=>p.locator('.tile-title strong').allTextContents();
const read=p=>p.evaluate(id=>new Promise((resolve,reject)=>{const name=localStorage.getItem('readerActiveLibrary');if(!name)return reject(Error('no active profile'));const r=indexedDB.open(name);r.onsuccess=()=>{const db=r.result,q=db.transaction('books').objectStore('books').get(id);q.onsuccess=()=>{resolve(q.result);db.close()};q.onerror=()=>reject(q.error)};r.onerror=()=>reject(r.error)}),id);
async function settings(p){await p.locator('.headmore summary').click();await p.locator('.syncnote button').click();await p.waitForSelector('#syncpanel[open]')}
async function finish(p){await p.locator('#davstart').click();await p.waitForFunction(()=>['success','error'].includes(document.querySelector('#davstatus')?.dataset.state)&&!document.querySelector('#davstart').disabled);assert.equal(await p.locator('#davstatus').getAttribute('data-state'),'success',await p.locator('#davstatus').textContent());await p.locator('#davclose').click()}
async function importBooks(p,{expectSuccess=true}={}){
 await settings(p);const from=events.length;await p.locator('#davimport').click();
 await p.waitForFunction(()=>['success','error'].includes(document.querySelector('#davimportstatus')?.dataset.state)&&document.querySelector('#davimport')?.textContent==='Импорт книг');
 assert.equal(await p.locator('#davimportstatus').getAttribute('data-state'),expectSuccess?'success':'error',await p.locator('#davimportstatus').textContent());
 await p.locator('#davclose').click();
 return events.slice(from)
}
async function choose(p,folder){await settings(p);await p.locator('#davfolder').fill(folder);await finish(p)}
async function launch(ep,folder){const c=await browser.newContext({viewport:{width:1180,height:800}});await c.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());await c.exposeFunction('fixtureNative',transport());await c.addInitScript(()=>window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0});const p=await c.newPage();p.setDefaultTimeout(13000);await p.goto(url);await p.waitForSelector('#library:not([hidden])');await settings(p);await p.locator('#davurl').fill(ep);await p.locator('#davuser').fill(user);await p.locator('#davpass').fill('synthetic-only');await p.locator('#davfolder').fill(folder);await finish(p);return {p,c}}
async function waitShelf(p,folder){await until(async()=>{const names=await rows(p);return names.length===2&&names.some(x=>x.includes('Only '+folder))&&names.some(x=>x.includes('Shared'))},'visible shelf '+folder)}
async function openShared(p){await p.locator('.tile-open').filter({hasText:'Shared'}).click();await p.waitForSelector('#reader:not([hidden]):not([inert])');await p.waitForFunction(()=>document.querySelector('#msg').textContent==='')}
async function back(p){await p.keyboard.press('Escape');await p.waitForFunction(()=>document.body.classList.contains('chrome-open'));await p.keyboard.press('Escape');await p.waitForSelector('#library:not([hidden])')}
try{
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
 let mark=events.length;const {p,c}=await launch(endpoint,A);await p.waitForTimeout(300);
 noBooks(mark,'fresh connection loads metadata only');check((await rows(p)).length===0,'new profile shelf empty until explicit import');
 check((await read(p)).tags.includes('A private tag'),'remote metadata preserved before binary import');
 let traffic=await importBooks(p);await waitShelf(p,'A');check(traffic.filter(e=>e.k==='source-list').length===1&&traffic.filter(e=>e.k.startsWith('source/')&&e.method==='GET').length===2,'first explicit import lists selected folder and downloads 2 sources only');check(!roots.has(A+'/'+preferred),'moved .18 joined-name folder reused; no empty sibling');
 await settings(p);for(const width of [320,390,1180]){
 await p.setViewportSize({width,height:width<500?690:800});await p.waitForTimeout(120);
 const fit=await p.evaluate(()=>{const d=document.querySelector('#syncpanel'),r=d.getBoundingClientRect(),footer=d.querySelector('.dav-footer'),b=[...footer.querySelectorAll('button:not([hidden])')].map(e=>e.getBoundingClientRect());return {ok:r.left>=0&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5&&b.every(x=>x.left>=r.left&&x.right<=r.right&&x.top>=r.top&&x.bottom<=r.bottom+.5)&&footer.scrollWidth<=footer.clientWidth+1,dialog:r.toJSON(),buttons:b.map(x=>x.toJSON()),scroll:footer.scrollWidth,client:footer.clientWidth,viewport:[innerWidth,innerHeight]}});if(!fit.ok)console.error('geometry',JSON.stringify(fit));check(fit.ok,'manual import/sync buttons fit '+width+'px');
}
await p.locator('#davclose').click();
const aProfile=await p.evaluate(()=>localStorage.readerActiveLibrary),old=await read(p);
 check(old.quotes.some(q=>q.comment==='A private comment')&&old.bookmarks.some(x=>x.label==='A bookmark')&&old.tags.includes('A private tag'),'moved .18 catalog restores comment, bookmark and tag');
 check(events.some(e=>e.loc===A+'/'+joined&&e.method==='GET'&&e.k==='devices/'+actor+'.v2.json')&&events.some(e=>e.k==='devices/'+actor+'.'+h+'.json'&&e.method==='GET'),'moved .18 index and immutable shard read');
 await openShared(p);await until(async()=>(await read(p)).readPct===37,'moved fast position');check(events.some(e=>e.loc===A+'/'+joined&&e.k==='positions/'+id+'.json'&&e.method==='GET'),'moved fast-position channel restores newer progress');await back(p);
 mark=events.length;await choose(p,B);await p.waitForTimeout(250);noBooks(mark,'folder switch only pulls metadata');check((await rows(p)).length===0,'new folder does not expose previous cached books');
 await importBooks(p);await waitShelf(p,'B');check(roots.has(B+'/'+preferred)&&!roots.has(B+'/'+joined),'new Unicode source folder gets one Mango Reader metadata folder');
 const bProfile=await p.evaluate(()=>localStorage.readerActiveLibrary),fresh=await read(p);
 check(aProfile!==bProfile&&fresh.id===old.id&&!fresh.readPct&&!fresh.quotes.length&&!fresh.bookmarks.length&&!(fresh.tags||[]).length,'same bytes, independent account profiles and zero contamination in B');
 await p.locator('.tile-open').filter({hasText:'Shared'}).click({button:'right'});await p.waitForSelector('#bookinfo[open]');await p.locator('#tags').fill('B only tag');await p.locator('#saveinfo').click();
 await openShared(p);await p.locator('#page').press('ArrowRight');await until(async()=>(await read(p)).syncPositionAt>0,'B page turn');await back(p);await choose(p,B);
 const bFinal=await read(p);check(bFinal.tags.includes('B only tag')&&!bFinal.tags.includes('A private tag')&&bFinal.syncPositionAt>0,'B annotations and position saved separately through real UI');
 check(events.some(e=>e.loc===B+'/'+preferred&&e.k==='positions/'+id+'.json'&&e.method==='PUT'),'fast position writes to B only');
 mark=events.length;await choose(p,A);await waitShelf(p,'A');noBooks(mark,'switch back uses cached A books and metadata only');const aFinal=await read(p);check(aFinal.readPct===37&&aFinal.tags.includes('A private tag')&&!aFinal.tags.includes('B only tag')&&aFinal.quotes.length===old.quotes.length,'switch B to A restores original A-only metadata');
 await choose(p,B);await waitShelf(p,'B');check((await read(p)).tags.includes('B only tag'),'switch back retains B data');
 mark=events.length;await p.reload();await p.waitForFunction(()=>document.querySelector('#davstatus')?.dataset.state==='success');await waitShelf(p,'B');noBooks(mark,'restart with cached books performs no source or managed blob access');
 sources.get(B).set('New B.txt',Buffer.from('New B source book after reload'));
 mark=events.length;await p.evaluate(()=>window.dispatchEvent(new Event('blur')));await p.waitForTimeout(250);await p.evaluate(()=>window.dispatchEvent(new Event('mango-native-foreground')));await until(()=>events.slice(mark).some(e=>e.k==='devices'&&e.method==='PROPFIND'),'actual resume metadata request');noBooks(mark,'foreground refresh never discovers a newly added source file');
 check((await rows(p)).length===2,'new file does not appear through automatic sync');
 let delta=await importBooks(p);await until(async()=>(await rows(p)).length===3,'delta import');check(delta.filter(e=>e.k.startsWith('source/')&&e.method==='GET').length===1,'manual delta import reuses unchanged book bytes');
 failSource=true;await importBooks(p,{expectSuccess:false});mark=events.length;await p.waitForTimeout(2600);noBooks(mark,'offline/failed manual import does not automatically retry source files');check((await rows(p)).length===3,'failed import leaves cached books usable');
 failSource=false;
 // Ordinary rename preserves hash and every annotation. Exact old path is
 // no longer offered for deletion; changing bytes is a different edition.
 await choose(p,A);const beforeRename=await read(p);
 sources.get(A).delete('Shared.txt');sources.get(A).set('Переименованная.txt',content);
 const renameTraffic=await importBooks(p);await waitShelf(p,'A');const renamed=await read(p);
 for(const key of ['readPct','syncPositionAt','quotes','bookmarks','tags'])assert.deepEqual(renamed[key],beforeRename[key]);
 check(renamed.id===id&&renameTraffic.some(e=>e.k==='source/'+encodeURIComponent('Переименованная.txt'))&&renameTraffic.filter(e=>e.method==='GET'&&e.k.startsWith('source/')).length===1&&(await rows(p)).filter(x=>x.includes('Shared')).length===1,'renaming source retains exact SHA, reading position, quotes, bookmarks, tags and one card');
 await p.locator('.tile-open').filter({hasText:'Shared'}).click({button:'right'});await p.locator('#deletebook').click();await p.waitForFunction(()=>!document.querySelector('#confirmdelete').disabled);
 const paths=await p.locator('#deleteconfirm').innerText();check(paths.includes('Переименованная.txt')&&!paths.includes('Shared.txt'),'explicit deletion preview uses only the renamed exact source path');await p.locator('#canceldelete').click();
 const newEdition=Buffer.from('A different edition. '.repeat(60)),editionId=digest(newEdition);sources.get(A).set('Переименованная.txt',newEdition);await importBooks(p);const edition=await p.evaluate(id=>new Promise((resolve,reject)=>{let r=indexedDB.open(localStorage.readerActiveLibrary,2);r.onsuccess=()=>{let q=r.result.transaction('books').objectStore('books').get(id);q.onsuccess=()=>resolve(q.result);q.onerror=reject}}),editionId);
 check(edition.id!==id&&!edition.readPct&&!(edition.quotes||[]).length&&(await read(p)).readPct===beforeRename.readPct,'changing content creates independent hash and preserves original history');
 // Restore original fixture for fresh-device compatibility check.
 sources.get(A).set('Переименованная.txt',content);await importBooks(p);
 offline=true;mark=events.length;await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(1000);noBooks(mark,'offline automatic attempts never access books');check((await rows(p)).length===2,'offline library retains cached original edition');
 offline=false;
 await choose(p,C);check((await rows(p)).length===0,'empty batch profile stays empty before import');
 traffic=await importBooks(p);await until(async()=>(await rows(p)).length===18,'complete 18-book manual import');
 check(traffic.filter(e=>e.k==='source-list').length===2&&traffic.filter(e=>e.k.startsWith('source/')&&e.method==='GET').length===18,'single manual action completes two bounded batches');
 sources.get(C).set('Cancelled test.txt',Buffer.from('Cancelled import test. '.repeat(30)));delaySource=1500;
 await settings(p);mark=events.length;await p.locator('#davimport').click();await until(()=>events.slice(mark).some(e=>e.method==='GET'&&e.k.startsWith('source/')),'in-flight import');await p.locator('#davimport').click();await p.locator('#davclose').click();await p.waitForTimeout(2300);delaySource=0;
 check((await rows(p)).length===18&&events.slice(mark).filter(e=>e.method==='GET'&&e.k.startsWith('source/')).length===1,'cancelled source download never commits or automatically restarts');
 await importBooks(p);await until(async()=>(await rows(p)).length===19,'explicit retry after cancellation');


 await c.close();
 const direct=await launch(endpoint+encodeURIComponent(A)+'/', '');await importBooks(direct.p);await waitShelf(direct.p,'A');check((await read(direct.p)).tags.includes('A private tag'),'fresh device / direct folder URL / empty folder uses same moved data');
 await direct.c.close();
 check(!events.some(e=>e.k==='books'||e.k.startsWith('books/')),'all operations avoid managed duplicate book blobs');
 check(!events.some(e=>['MOVE','DELETE','COPY'].includes(e.method))&&!violations.length,'no account-root fallback, destructive operations, or unexpected scope');
 check(!events.some(e=>e.loc===A+'/'+preferred&&!(e.method==='PROPFIND'&&e.k==='')),'A probes nonexistent preferred name read-only');
 check(!events.some(e=>e.loc===B+'/'+joined&&!(e.method==='PROPFIND'&&e.k==='')),'B never writes into legacy-name folder');
 for(const [k,v] of seed)if(v)assert.deepEqual(roots.get(A+'/'+joined).get(k),v,'original moved fixture modified: '+k);
 console.log('PASS original .18 snapshots, blob and fast-position bytes preserved');console.log('TOTAL '+(checks+1)+' checks, '+events.length+' synthetic DAV calls');
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
