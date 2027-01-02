// Verify request ordering independently and through the real compiled UI.
import assert from 'node:assert/strict';import {createReadingWakeLock} from './reading-wake-lock.js';import {chromium} from 'playwright-core';import fs from 'node:fs/promises';import {createServer} from 'node:http';import path from 'node:path';
let checks=0;function check(v,s){assert.ok(v,s);checks++;console.log('PASS '+s)}
let calls=[],wake=createReadingWakeLock({native:async x=>{calls.push(x);return true}});
await Promise.all([wake.set(true),wake.set(true),wake.set(true)]);check(calls.join()==='true','one native acquire for duplicate book-ready/foreground events');
await Promise.all([wake.set(false),wake.set(false)]);check(calls.join()==='true,false','one native release for duplicate leave/background');
let resolve;calls=[];wake=createReadingWakeLock({native:x=>{calls.push(x);return x?new Promise(r=>resolve=r):Promise.resolve(true)}});
const acquiring=wake.set(true);await new Promise(r=>setTimeout(r,10));const releasing=wake.set(false);resolve(true);await Promise.all([acquiring,releasing]);check(calls.join()==='true,false','late native acquire released after leaving');
function sentinel(){const s=new EventTarget();s.released=false;s.release=async()=>{if(!s.released){s.released=true;s.dispatchEvent(new Event('release'))}};return s}
let held=[],requests=0;wake=createReadingWakeLock({native:async()=>false,requestScreen:async()=>{requests++;const s=sentinel();held.push(s);return s}});
await wake.set(true);await wake.set(true);check(requests===1,'native failure falls back to one web Screen Wake Lock');
await held[0].release();await wake.set(true);check(requests===2&&!held[1].released,'browser automatic release allows reacquire on foreground');
await wake.set(false);check(held.every(x=>x.released),'all fallback wake locks released');
let supply;wake=createReadingWakeLock({requestScreen:()=>new Promise(r=>supply=r)});let q=wake.set(true);await new Promise(r=>setTimeout(r,10));let z=wake.set(false),late=sentinel();supply(late);await Promise.all([q,z]);check(late.released,'late browser permission result cannot leak wake lock');
const dir=path.resolve(process.env.READER_QA_DIST||'dist'),server=createServer(async(req,res)=>{try{let u=new URL(req.url,'http://localhost'),f=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(dir+path.sep))throw Error();res.setHeader('content-type',f.endsWith('.mjs')||f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wasm')?'application/wasm':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(await fs.readFile(f))}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-crash-reporter','--disable-background-networking']});
try{
 for(const native of [true,false]){
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'}),p=await ctx.newPage(),events=[],errors=[];p.on('pageerror',e=>errors.push(e.message));const label=native?'Android native bridge':'browser fallback';
 await p.exposeFunction('fixtureNative',async(cmd,args)=>{if(cmd==='reader_keep_awake'){events.push(args.enabled);return true}if(cmd==='reader_brightness')return true;if(cmd==='reader_vault_status')return {available:true,configured:false};if(cmd==='reader_update_check'||cmd==='battery_percent')return null;throw Error('Unsupported mock '+cmd)});
 await p.exposeFunction('fixtureWake',enabled=>{events.push(enabled)});
 await p.addInitScript(native=>{if(native)window.__TAURI_INTERNALS__={invoke:(c,a)=>window.fixtureNative(c,a),transformCallback:()=>0};else Object.defineProperty(navigator,'wakeLock',{value:{request:async()=>{const t=new EventTarget();t.released=false;await window.fixtureWake(true);t.release=async()=>{if(!t.released){t.released=true;await window.fixtureWake(false);t.dispatchEvent(new Event('release'))}};return t}}})},native);
 const expect=async values=>{for(let i=0;i<60;i++){if(events.join(',')===values.join(','))return;await p.waitForTimeout(80)}throw Error(label+' expected '+values+' got '+events)};
 await p.goto(url);await p.waitForSelector('#library:not([hidden])');await p.waitForTimeout(250);check(events.length===0,label+' library does not hold display');
 await p.locator('#file').setInputFiles({name:'Test.txt',mimeType:'text/plain',buffer:Buffer.from('A synthetic passage. '.repeat(400))});await p.waitForSelector('#reader:not([hidden])');await p.waitForFunction(()=>!document.querySelector('#reader').inert);await expect([true]);check(true,label+' open book acquires once');
 await p.evaluate(()=>{window.dispatchEvent(new Event('mango-native-background'));window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('mango-native-background'))});await expect([true,false]);check(true,label+' background releases, duplicate signals do not hold');
 await p.evaluate(()=>{window.dispatchEvent(new Event('mango-native-foreground'));window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('mango-native-foreground'))});await expect([true,false,true]);check(true,label+' returning to the book reacquires once');
 await p.evaluate(()=>{localStorage.setItem('reading-timer',String(Date.now()-1000))});await p.waitForTimeout(1200);check(events.at(-1)===true&&await p.locator('#reader').isVisible(),label+' timer ending while still reading does not release early');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');await expect([true,false,true,false]);check(true,label+' exit to library releases');
 await p.locator('#catalog .tile-open').first().click();await p.waitForFunction(()=>!document.querySelector('#reader').hidden&&!document.querySelector('#reader').inert);await expect([true,false,true,false,true]);check(true,label+' repeat open holds display only once');
 await p.evaluate(()=>window.mangoAndroidBack());await p.waitForSelector('#library:not([hidden])');await expect([true,false,true,false,true,false]);check(!errors.length,label+' final exit releases with no runtime error');await ctx.close()
 }
 console.log(checks+' wake-lock checks passed');
}finally{await browser.close();server.close()}
