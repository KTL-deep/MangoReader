import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';let dir=path.resolve('dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':'application/octet-stream');if(f.endsWith('.html'))res.setHeader('content-type','text/html');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;let browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});const check=(x,s)=>{assert.ok(x,s);console.log('PASS '+s)};
const endpoint='https://synthetic.invalid/remote.php/dav/files/demo/',secret='fixture-saved-secret',newSecret='fixture-replacement-secret';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(stored){
 let saved=stored?secret:null,probe={ok:true,status:401},calls=[],failVault=false;const tree=new Map([['',null],['devices',null],['positions',null]]);
 const ret=(status,body='',etag=null)=>({status,body:Buffer.from(body).toString('base64'),etag});
 const xml=base=>'<d:multistatus xmlns:d="DAV:"><d:response><d:href>'+base+'</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
 const bridge=async(cmd,a={})=>{calls.push({cmd,a});
  if(cmd==='reader_vault_status')return saved?{available:true,configured:true,endpoint,user:'demo'}:{available:true,configured:false};
  if(cmd==='reader_dav_probe'){assert.deepEqual(Object.keys(a).sort(),['askLocal','endpoint']);if(a.endpoint.includes('old.synthetic')){await sleep(1300);return {ok:false,kind:'tls'}}return probe}
  if(cmd==='reader_vault_save'){assert.equal(a.endpoint,endpoint);assert.equal(a.user,'demo');if(failVault)throw Error('fixture vault failure');saved=a.password;return null}
  if(cmd==='reader_vault_clear'){saved=null;return null}
  if(['reader_update_check','battery_percent','reader_brightness','reader_keep_awake'].includes(cmd))return null;
  if(cmd!=='reader_dav'&&cmd!=='reader_dav_stored')throw Error('Unexpected '+cmd);
  assert.equal(a.endpoint||a.expectedEndpoint,endpoint);
  if(cmd==='reader_dav_stored'){assert(!Object.hasOwn(a,'password'));if(!saved)return ret(401)}else{if(a.password==='fixture-rejected')return ret(401);if(a.password==='fixture-404')return ret(404)}
  if(a.method==='PROPFIND')return ret(207,xml('/remote.php/dav/files/demo/Mango%20Reader/'+a.path+'/'));
  if(a.method==='GET'||a.method==='HEAD'){const b=tree.get(a.path);return b?ret(200,b,'"fixture"'):ret(404)}
  if(a.method==='MKCOL'){tree.set(a.path,null);return ret(201)}
  if(a.method==='PUT'){tree.set(a.path,Buffer.from(a.payload,'base64'));return ret(201,'','"fixture"')}
  throw Error('Unexpected DAV method '+a.method)
 };
 return {bridge,calls,get saved(){return saved},probe:r=>probe=r,failVault:b=>failVault=b}
}
async function setup({w=390,h=857,dark=false,stored=false}={}){
 const mobile=w<600,ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:mobile,isMobile:mobile}),p=await ctx.newPage(),f=fixture(stored);p.setDefaultTimeout(10000);
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());await p.exposeFunction('fixtureNative',f.bridge);
 await p.addInitScript(dark=>{localStorage.setItem('prefs',JSON.stringify({uiTheme:dark?'dark':'light'}));window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0}},dark);await p.goto(url);await p.waitForSelector('#library:not([hidden])');
 await p.evaluate(()=>document.documentElement.style.setProperty('--android-safe-top','28px'));await p.locator('.headmore summary').click();await p.locator('.syncnote button').click();await p.locator('#syncpanel[open]').waitFor();if(stored)await p.waitForFunction(()=>document.querySelector('#davurl').disabled&&document.querySelector('#davpassedit:not([hidden])'));return {ctx,p,f,mobile}
}
const status=(p,id,state,phrase='')=>p.waitForFunction(({id,state,phrase})=>document.querySelector('#'+id)?.dataset.state===state&&document.querySelector('#'+id).textContent.includes(phrase),{id,state,phrase});
const geometry=p=>p.evaluate(()=>{const d=document.querySelector('#syncpanel'),r=d.getBoundingClientRect(),footer=d.querySelector('.dav-footer').getBoundingClientRect(),fields=[...d.querySelectorAll('input,button:not([hidden])')].filter(e=>e.getClientRects().length);return {w:r.width,h:r.height,inside:r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=visualViewport.height+.5&&footer.bottom<=r.bottom+1,noOverflow:d.scrollWidth<=d.clientWidth+1,targets:fields.every(e=>e.getBoundingClientRect().height>=44),scroll:d.querySelector('.dav-body').scrollHeight>d.querySelector('.dav-body').clientHeight}});
const passive=f=>f.calls.filter(x=>x.cmd==='reader_dav_probe'&&x.a.askLocal===false);
const shot=async(p,n)=>{if(process.env.READER_SHOTS)await p.screenshot({path:path.join(process.env.READER_SHOTS,n+'.png'),animations:'disabled'})};
try{
 for(const w of [320,390,1180])for(const dark of [false,true]){
  const {ctx,p,f,mobile}=await setup({w,h:w===320?640:857,dark,stored:true});const lab=w+' '+(dark?'dark':'light');check(await p.locator('#davpassrow').isVisible()&&await p.locator('#davpass').getAttribute('readonly')!==null&&await p.locator('#davpass').inputValue()===''&&/Пароль сохранён/.test(await p.locator('#davpass').getAttribute('placeholder')),lab+' saved password always visible but never represented as value');
  check(!(await p.locator('#davcheck').count())&&!(await p.locator('.dav-intro').count())&&!(await p.locator('#davdisclosure').count()),lab+' no manual probe or redundant description');
  const g=await geometry(p);check(g.inside&&g.noOverflow&&g.targets,lab+' compact and accessible '+JSON.stringify(g));
  check(!(await p.locator('#syncpanel').innerHTML()).includes(secret)&&!JSON.stringify(await p.evaluate(()=>({...localStorage}))).includes(secret),lab+' no persisted credential crosses into DOM or storage');
  check(await p.locator('#davfolder').isEnabled()&&await p.locator('#davimport').isEnabled(),lab+' folder selection and import retained');
  if(w===390)await shot(p,'sync-settings-stored-'+(dark?'dark':'light'));
  if(mobile)await p.locator('#davpassedit').tap();else await p.locator('#davpassedit').press('Enter');check(await p.locator('#davpass').isEditable()&&await p.locator('#davpass').inputValue()==='',lab+' explicit password replacement keyboard/touch');
  await p.locator('#davpass').fill('fixture-unsaved');await p.locator('#davpassedit').click();check(await p.locator('#davpass').inputValue()===''&&f.saved===secret&&!f.calls.some(c=>c.cmd==='reader_vault_save'),lab+' cancel clears draft and preserves vault');
  await p.locator('#davpassedit').click();await p.locator('#davpass').fill('fixture-hidden-draft');await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#syncpanel').open);check(await p.locator('#davpass').inputValue()===''&&f.saved===secret,lab+' Esc removes draft and closes dialog');await ctx.close()
 }
 const {ctx,p,f}=await setup();check(await p.locator('#davpass').isEditable(),'new connection has editable password field');
 await p.locator('#davurl').fill('http://synthetic.invalid/');await p.waitForTimeout(850);check(!passive(f).length,'insecure scheme never probes');await p.locator('#davurl').fill('https://user:secret@synthetic.invalid/');await p.waitForTimeout(800);check(!passive(f).length,'embedded credentials never probe');
 await p.locator('#davurl').fill('https://old.synthetic.invalid/');await p.waitForTimeout(760);await p.locator('#davurl').fill(endpoint);await p.locator('#davuser').fill('demo');await status(p,'davaddressstatus','success','HTTPS');await p.waitForTimeout(800);check((await p.locator('#davaddressstatus').getAttribute('data-state'))==='success'&&passive(f).length===2,'debounce + blur + stale response ignored');
 await p.locator('#davpass').fill('fixture-draft');await p.waitForTimeout(800);check(!f.calls.some(c=>c.cmd==='reader_dav'||c.cmd==='reader_vault_save'),'passive HTTPS never sends credentials');await shot(p,'sync-settings-new');
 for(const kind of ['dns','tls','permission','timeout','redirect']){f.probe({ok:false,kind});await p.locator('#davurl').fill(endpoint+kind+'/');await p.locator('#davurl').press('Tab');await status(p,'davaddressstatus','error');check(true,'compact diagnostic '+kind)}
 f.probe({ok:false,kind:'tls'});await p.locator('#davurl').fill(endpoint);await p.locator('#davstart').click();await status(p,'davstatus','error','Подключение');check(!f.calls.some(c=>c.cmd==='reader_dav'||c.cmd==='reader_vault_save')&&f.calls.some(c=>c.cmd==='reader_dav_probe'&&c.a.askLocal===true),'explicit failed HTTPS check prevents credentials and requests LAN permission only on connect');
 await p.locator('#davpass').fill('••••••••');await p.locator('#davstart').click();check(!f.calls.some(c=>c.cmd==='reader_vault_save'),'mask sentinel never accepted as password');
 await p.locator('.dav-paths summary').click();await p.setViewportSize({width:390,height:345});await p.waitForTimeout(150);const short=await geometry(p);check(short.inside&&short.scroll,'keyboard reduced viewport keeps footer and body scroll '+JSON.stringify(short));await p.locator('#davclose').click();await ctx.close();
 const r=await setup({stored:true});const b=r.p,t=r.f;await b.locator('#davpassedit').click();await b.locator('#davpass').fill('fixture-rejected');await b.locator('#davstart').click();await status(b,'davstatus','error','заменить');check(t.saved===secret&&!t.calls.some(c=>c.cmd==='reader_vault_save'),'authentication rejected: previous credential retained');
 await b.locator('#davpass').fill('fixture-404');await b.locator('#davstart').click();await status(b,'davstatus','error','заменить');check(t.saved===secret&&!t.calls.some(c=>c.cmd==='reader_vault_save'),'404 cannot validate replacement credentials');
 t.failVault(true);await b.locator('#davpass').fill(newSecret);await b.locator('#davstart').click();await status(b,'davstatus','error','заменить');check(t.saved===secret,'vault failure retains previous credential');t.failVault(false);
 await b.locator('#davpass').fill(newSecret);await b.locator('#davstart').click();await b.waitForFunction(()=>document.querySelector('#davpass').readOnly&&!document.querySelector('#davstart').disabled);check(t.saved===newSecret&&await b.locator('#davpass').inputValue()===''&&!(await b.locator('#syncpanel').innerHTML()).includes(newSecret),'successful replacement stores only actual explicit new password');
 await b.locator('#davdisconnect').click();await b.waitForFunction(()=>!document.querySelector('#davurl').disabled);check(t.saved===null&&t.calls.some(c=>c.cmd==='reader_vault_clear'),'explicit disconnect clears saved credential');await r.ctx.close();
 console.log('Sync dialog UX, automatic HTTPS probe and credential replacement verified.');
}finally{await browser.close();server.close()}
