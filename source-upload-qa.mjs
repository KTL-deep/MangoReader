// Explicit plus source uploads: compiled UI, real IndexedDB, strict synthetic DAV IPC.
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
let offline=false,failSource=false,delaySource=0,lostAck=false,collision=false,badPath=false;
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
   const group=parts.join('/');assert.ok(sources.has(group),'unexpected account root or source: '+group);assert.ok(scope==null||scope==='selected-joined'||scope==='source-upload','account-level / unknown scope '+scope);
   const root=group+'/'+(scope==='selected-joined'?joined:preferred),base=prefix+group+'/',isSource=k==='source-list'||k.startsWith('source/'),loc=isSource?group:root;
   events.push({loc,scope:scope??null,method,k,immutable:a.immutable,etag:expected});if(offline)return ret(503);if(isSource&&method==='GET'&&delaySource)await sleep(delaySource);assert.ok(!['DELETE','MOVE','COPY'].includes(method),'destructive operation without explicit action');
   if(isSource){
    assert.ok(scope==null||scope==='source-upload');const files=sources.get(group);
    if(k==='source-list'){if(offline||failSource)return ret(503);assert.equal(method,'PROPFIND');const dirs=[...roots.keys()].filter(x=>x.startsWith(group+'/')).map(x=>[x.slice(group.length+1),null]);return ret(207,xml(base,[...files,...dirs]),null,badPath?encoded(prefix+'Wrong/'):encoded(base))}
    const name=decodeURIComponent(k.slice(7));if(method==='PUT'){assert.equal(scope,'source-upload');assert.equal(a.immutable,true);assert.equal(expected,null);if(collision){collision=false;files.set(name,Buffer.from('Racing writer owns this exact name'));return ret(412)}if(files.has(name))return ret(412);const body=Buffer.from(a.payload,'base64');files.set(name,body);if(lostAck){lostAck=false;return ret(503)}return ret(201,null,etag(body),encoded(base+name))}assert.ok(method==='HEAD'||method==='GET');assert.equal(scope,null);const b=files.get(name);if(!b)return ret(404);if(expected&&expected!==etag(b))return ret(412);return ret(200,method==='GET'?b:null,etag(b),encoded(base+name))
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
async function launch(ep,folder,mobile=false,dark=false){const c=await browser.newContext({viewport:{width:mobile?390:1180,height:mobile?844:800},isMobile:mobile,hasTouch:mobile});await c.addInitScript(d=>{if(!localStorage.getItem('prefs'))localStorage.setItem('prefs',JSON.stringify({uiTheme:d?'dark':'light'}))},dark);await c.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());await c.exposeFunction('fixtureNative',transport());await c.addInitScript(()=>window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0});const p=await c.newPage();p.setDefaultTimeout(13000);await p.goto(url);await p.waitForSelector('#library:not([hidden])');await settings(p);await p.locator('#davurl').fill(ep);await p.locator('#davuser').fill(user);await p.locator('#davpass').fill('synthetic-only');await p.locator('#davfolder').fill(folder);await finish(p);return {p,c}}
async function waitShelf(p,folder){await until(async()=>{const names=await rows(p);return names.length===2&&names.some(x=>x.includes('Only '+folder))&&names.some(x=>x.includes('Shared'))},'visible shelf '+folder)}
async function openShared(p){await p.locator('.tile-open').filter({hasText:'Shared'}).click();await p.waitForSelector('#reader:not([hidden]):not([inert])');await p.waitForFunction(()=>document.querySelector('#msg').textContent==='')}
async function back(p){await p.keyboard.press('Escape');await p.waitForFunction(()=>document.body.classList.contains('chrome-open'));await p.keyboard.press('Escape');await p.waitForSelector('#library:not([hidden])')}

const puts=since=>events.slice(since).filter(x=>x.method==='PUT'&&x.k.startsWith('source/'));
const filesIn=(group,bytes)=>[...sources.get(group)].filter(([n,b])=>b.equals(bytes));
const uploadRows=p=>p.locator('#source-uploads .source-upload-row');
async function add(p,name,buffer){const picker=p.waitForEvent('filechooser');await p.locator('#importbtn').click();await (await picker).setFiles({name,mimeType:'text/plain',buffer});}
async function waitUploaded(p,group,b){await until(()=>filesIn(group,b).length===1,'source present exactly once');await until(async()=>await uploadRows(p).count()===0,'queue completed');await p.waitForTimeout(100)}
async function waitPending(p){await p.waitForSelector('#source-uploads .source-upload-row');await p.waitForFunction(()=>{const row=document.querySelector('#source-uploads .source-upload-row');return row&&![...row.querySelectorAll('button')].every(b=>b.disabled)&&!row.querySelector('[role=status]').textContent.includes('Проверяем совпадения')&&!row.querySelector('[role=status]').textContent.includes('Отправляем')})}
const shot=async(p,n)=>{if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,n+'.png'),animations:'disabled'})};
try{
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
 let mark=events.length;const {p,c}=await launch(endpoint,A,true,true);await p.waitForTimeout(300);noBooks(mark,'fresh connection is metadata-only');
 let b1=Buffer.from('New explicit imported synthetic book. '.repeat(5));mark=events.length;await add(p,'Новая #1.txt',b1);await waitUploaded(p,A,b1);check(puts(mark).length===1&&puts(mark)[0].scope==='source-upload'&&puts(mark)[0].immutable===true&&puts(mark)[0].loc===A,'plus uploads only selected file with immutable precondition into chosen folder');check(sources.get(A).get('Новая #1.txt').equals(b1)&&await p.locator('.tile-open').count()===1,'exact uploaded byte identity and immediately visible local book');check(events.slice(mark).some(e=>e.method==='GET'&&e.k==='source/'+encodeURIComponent('Новая #1.txt')),'read-back SHA confirmation precedes local acceptance');await p.locator('.tile-more').first().click();await p.locator('#deletebook').click();await p.waitForFunction(()=>!document.querySelector('#confirmdelete').disabled);check((await p.locator('#deletepaths').textContent()).includes('Новая #1.txt'),'new upload has verified exact deletion plan without another full import');await p.locator('#canceldelete').click();
 mark=events.length;await add(p,'Different alias.txt',b1);await waitUploaded(p,A,b1);check(puts(mark).length===0&&filesIn(A,b1).length===1&&await p.locator('.tile-open').count()===1,'same SHA and different name deduplicate without reupload');
 const conflict=Buffer.from('A different book with the same requested filename.');mark=events.length;await add(p,'Новая #1.txt',conflict);await waitUploaded(p,A,conflict);check(puts(mark).length===1&&sources.get(A).get('Новая #1.txt').equals(b1)&&filesIn(A,conflict)[0][0]!=='Новая #1.txt','collision gets safe unique file name, original bytes preserved');
 // Shared source existed remotely before import. Same-hash upload obtains local
 // copy without another original-file PUT, preserving synced annotations.
 mark=events.length;await add(p,'Shared alias.txt',content);await waitUploaded(p,A,content);check(puts(mark).length===0&&(await read(p)).tags.includes('A private tag'),'remote duplicate matches SHA, retains previous annotations and metadata');
 const aliases=Buffer.from('Identical bytes already present under two exact aliases.');sources.get(A).set('Alias A.txt',aliases);sources.get(A).set('Alias B.txt',aliases);mark=events.length;await add(p,'Alias selected.txt',aliases);await until(async()=>await p.locator('.tile-open').filter({hasText:'Alias selected'}).count()===1,'existing aliases accepted');await until(async()=>await uploadRows(p).count()===0,'alias queue complete');check(puts(mark).length===0&&filesIn(A,aliases).length===2,'multiple exact existing aliases are resolved without another PUT');await p.locator('.shelf-tile').filter({hasText:'Alias selected'}).locator('.tile-more').click();await p.waitForSelector('#bookinfo[open]');await p.locator('#deletebook').click();await p.waitForSelector('#deleteconfirm[open]');await p.waitForFunction(()=>document.querySelector('#deletetitle').textContent==='Alias selected'&&!document.querySelector('#confirmdelete').disabled);const targets=await p.locator('#deletepaths li').allTextContents();check(targets.length===2&&targets.some(x=>x.includes('Alias A.txt'))&&targets.some(x=>x.includes('Alias B.txt')),'targeted deletion proof lists both exact verified aliases and nothing else');await p.locator('#canceldelete').click();
 const off=Buffer.from('Offline durable explicit fixture.');offline=true;mark=events.length;await add(p,'Offline queue.txt',off);await waitPending(p);await shot(p,'upload-pending-390-dark');await p.setViewportSize({width:320,height:700});await p.waitForTimeout(100);check(await p.locator('#source-uploads').evaluate(x=>x.scrollWidth<=x.clientWidth+1&&x.getBoundingClientRect().right<=innerWidth),'320px queue wraps without overflow');await p.setViewportSize({width:390,height:844});check(filesIn(A,off).length===0&&await uploadRows(p).count()===1,'offline chosen file stored in durable queue, remote unchanged');
 await p.reload();await p.waitForSelector('#library:not([hidden])');await p.waitForSelector('#source-uploads .source-upload-row');check(await uploadRows(p).count()===1,'queue survives reload');offline=false;await p.locator('#source-uploads button').filter({hasText:'Повторить'}).click();await waitUploaded(p,A,off);check(puts(mark).length===1&&filesIn(A,off).length===1,'retry sends exact pending file once');
 const uncertain=Buffer.from('Server accepted file but connection lost before response.');lostAck=true;mark=events.length;await add(p,'Lost ack.txt',uncertain);await waitPending(p);check(filesIn(A,uncertain).length===1&&puts(mark).length===1,'ambiguous accepted PUT leaves queue pending verification');await p.locator('#source-uploads button').filter({hasText:'Повторить'}).click();await waitUploaded(p,A,uncertain);check(puts(mark).length===1,'retry after lost response deduplicates already accepted file without second PUT');
 const cancel=Buffer.from('Cancelled offline selected file.');offline=true;mark=events.length;await add(p,'Cancel queue.txt',cancel);await waitPending(p);await p.locator('#source-uploads button').filter({hasText:'Отменить'}).click();await until(async()=>await uploadRows(p).count()===0,'cancelled');offline=false;await p.reload();await p.waitForSelector('#library:not([hidden])');await p.waitForTimeout(450);check(!filesIn(A,cancel).length&&!puts(mark).length,'cancel removes pending upload durably; reconnection never sends cancelled book');
 const scoped=Buffer.from('Only intended for Shelf A.');offline=true;mark=events.length;await add(p,'Scoped queue.txt',scoped);await waitPending(p);offline=false;await choose(p,B);await p.waitForTimeout(400);check(await uploadRows(p).count()===0&&filesIn(B,scoped).length===0&&!puts(mark).some(x=>x.loc===B),'switch to B isolates pending A queue and does not upload to new folder');await choose(p,A);await p.waitForSelector('#source-uploads .source-upload-row');await p.locator('#source-uploads button').filter({hasText:'Повторить'}).click();await waitUploaded(p,A,scoped);check(filesIn(A,scoped).length===1&&filesIn(B,scoped).length===0,'return to original folder safely completes explicit pending upload');
 const concurrent=Buffer.from('Chosen content collides just before PUT.');collision=true;mark=events.length;await add(p,'Concurrent.txt',concurrent);await waitUploaded(p,A,concurrent);check(puts(mark).length===2&&sources.get(A).get('Concurrent.txt').toString()==='Racing writer owns this exact name'&&filesIn(A,concurrent)[0][0]!=='Concurrent.txt','simultaneous name creation returns 412; safe retry never overwrites other writer');
 badPath=true;const bad=Buffer.from('Wrong listing path must never authorize writes.');mark=events.length;await add(p,'Wrong path.txt',bad);await waitPending(p);check(!puts(mark).length&&filesIn(A,bad).length===0,'mismatched server listing path blocks upload');badPath=false;await p.locator('#source-uploads button').filter({hasText:'Повторить'}).click();await waitUploaded(p,A,bad);check(puts(mark).length===1,'verified folder path allows pending upload');
 mark=events.length;await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(500);noBooks(mark,'regular resume after queue complete continues data-only synchronization');
 await settings(p);await p.locator('#davdisconnect').click();await p.waitForFunction(()=>!document.querySelector('#davdisconnect').disabled&&document.querySelector('#davdisconnect').hidden);await p.locator('#davclose').click();mark=events.length;await add(p,'Local only.txt',Buffer.from('Local synthetic only.'));await p.waitForSelector('#reader:not([hidden])');check(puts(mark).length===0,'when sync off plus opens local file and never uploads');
 await c.close();const pc=await launch(endpoint,B,false,false);const desk=Buffer.from('Desktop explicit local selection.');mark=events.length;await add(pc.p,'Desktop original.txt',desk);await waitUploaded(pc.p,B,desk);check(puts(mark).length===1&&puts(mark)[0].loc===B,'desktop plus uses exact chosen folder');offline=true;await add(pc.p,'Desktop pending.txt',Buffer.from('Desktop pending only.'));await waitPending(pc.p);await shot(pc.p,'upload-pending-1180-light');check(await pc.p.locator('#source-uploads').evaluate(x=>x.scrollWidth<=x.clientWidth+1&&[...x.querySelectorAll('button')].every(b=>b.getBoundingClientRect().height>=44)),'desktop queue compact with reachable actions');await pc.p.locator('#source-uploads button').filter({hasText:'Отменить'}).click();offline=false;await pc.c.close();check(violations.length===0,'no forbidden raw source mutations or cross-scope requests '+violations.join('; '));console.log(checks+' explicit source upload checks passed')
}finally{await browser?.close();server.close()}
