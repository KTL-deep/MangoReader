// PDF.js fixed sheets: native page geometry, independent raster density and
// an invisible text overlay. Never reflow PDF text or replace it with prose.
import {cleanPdfRects,capturePdfRects,pdfRectBounds} from './pdf-anchors.js';
const active=new WeakMap(),pending=new WeakMap(),geometryCache=new WeakMap();
const STREAM_GAP=12,BASE_STREAM_PIXELS=2_500_000,BASE_SPREAD_PIXELS=4_000_000,TILE_PIXELS=4_000_000;
const finite=(x,d)=>Number.isFinite(+x)?+x:d;
export function pdfRasterScale(width,height,displayScale,dpr=1,{maxPixels=8_000_000,maxSide=4096}={}){
 const w=Math.max(1,width),h=Math.max(1,height);
 return Math.max(.001,Math.min(displayScale*Math.max(1,Math.min(3,dpr)),maxSide/w,maxSide/h,Math.sqrt(maxPixels/(w*h))))
}
export function pdfDisplayScale(width,height,availableWidth,availableHeight,mode){
 const fit=Math.max(1,availableWidth)/Math.max(1,width);
 if(mode==='page')return Math.min(fit,Math.max(1,availableHeight-8)/Math.max(1,height));
 return fit*(mode==='fit'?1:Math.max(.35,Math.min(5,finite(mode,1))))
}
function rangeFor(layer,q){
 const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),runs=[];let n,total=0;
 while(n=walker.nextNode()){runs.push({n,start:total});total+=n.length}
 const text=layer.textContent;let a=q.start;
 if(text.slice(a,q.end)!==q.text){if(cleanPdfRects(q.pdfRects).length)return null;a=text.indexOf(q.text);if(a<0||a!==text.lastIndexOf(q.text))return null}
 const b=a+q.text.length,start=runs.find(x=>a>=x.start&&a<x.start+x.n.length),end=runs.find(x=>b>x.start&&b<=x.start+x.n.length);if(!start||!end)return null;
 const r=new Range();r.setStart(start.n,a-start.start);r.setEnd(end.n,b-end.start);return r
}
function paneWidth(container,count){const gap=Math.min(34,Math.max(12,innerWidth*.03));return Math.max(50,(container.clientWidth-gap*(count-1))/count)}
function layout(e,container,mode,count){
 const available=e.ch.clientWidth||paneWidth(container,count);
 const next=pdfDisplayScale(e.width,e.height,available,Math.max(50,container.clientHeight),mode);if(e.scale&&Math.abs(e.scale-next)>.0001)clearTile(e);e.scale=next;
 e.fit=available/e.width;
 e.sheet.style.width=(e.width*e.scale)+'px';e.sheet.style.height=(e.height*e.scale)+'px';
 e.sheet.dataset.displayScale=String(e.scale);
 const rot=e.rotation,rw=e.rawWidth,rh=e.rawHeight,offset=rot===90?[rh,0]:rot===180?[rw,rh]:rot===270?[0,rw]:[0,0];
 e.layer.style.transform='scale('+e.scale+') translate('+offset[0]+'px,'+offset[1]+'px) rotate('+rot+'deg)'
}
function cancelRaster(e){e.epoch++;try{e.task?.cancel()}catch{}e.task=null}
function clearTile(e){e.tileEpoch=(e.tileEpoch||0)+1;try{e.tileTask?.cancel()}catch{}e.tileTask=null;if(e.tile){e.tile.remove();e.tile.width=0;e.tile.height=0;e.tile=null}e.tileKey=null}
function disposeEntry(e){
 e.disposed=true;cancelRaster(e);clearTile(e);try{e.textTask?.cancel()}catch{}
 if(e.canvas){e.canvas.width=0;e.canvas.height=0}e.layer.replaceChildren();e.overlay.replaceChildren();e.highlights=[];try{e.pg?.cleanup()}catch{}
}
function disposeState(s){
 if(!s||s.disposed)return;s.disposed=true;clearTimeout(s.timer);clearTimeout(s.tileTimer);cancelAnimationFrame(s.scrollFrame||0);
 if(s.scrollHandler)s.container.removeEventListener('scroll',s.scrollHandler);if(s.tileScroll)s.container.removeEventListener('scroll',s.tileScroll,true);
 for(const e of s.entries)disposeEntry(e)
}
export function disposePdfPages(container){
 disposeState(pending.get(container));pending.delete(container);
 disposeState(active.get(container));active.delete(container);
 if(globalThis.CSS?.highlights)CSS.highlights.delete('mango-pdf-quotes')
}
function createEntry(i,deck){
 const wrap=document.createElement('section'),ch=document.createElement('div'),sheet=document.createElement('div'),layer=document.createElement('div'),overlay=document.createElement('div');
 wrap.className='pdf-pane';wrap.dataset.pdfpage=i;ch.className='pdf-wrap';sheet.className='pdf-sheet';
 wrap.setAttribute('aria-label','Страница '+(i+1));layer.className='pdf-textlayer textLayer';layer.dataset.p=0;
 overlay.className='pdf-quote-rects';overlay.setAttribute('aria-hidden','true');sheet.append(overlay,layer);ch.append(sheet);wrap.append(ch);deck.append(wrap);
 return {i,wrap,ch,sheet,layer,overlay,epoch:0,raster:0,canvas:null}
}
function setGeometry(e,pg){
 const vp=pg.getViewport({scale:1});e.pg=pg;e.width=vp.width;e.height=vp.height;e.rotation=vp.rotation;
 e.rawWidth=vp.rawDims.pageWidth*vp.userUnit;e.rawHeight=vp.rawDims.pageHeight*vp.userUnit;
 e.sheet.dataset.width=vp.width;e.sheet.dataset.height=vp.height;
 e.layer.dataset.width=e.rawWidth;e.layer.dataset.height=e.rawHeight;
 e.layer.style.setProperty('--total-scale-factor',String(vp.scale*vp.userUnit));e.layer.style.setProperty('--scale-factor',String(vp.scale));
 e.layer.style.setProperty('--user-unit',String(vp.userUnit||1));e.layer.style.setProperty('--scale-round-x','1px');e.layer.style.setProperty('--scale-round-y','1px');
 e.layer.style.width=e.rawWidth+'px';e.layer.style.height=e.rawHeight+'px';return vp
}
async function raster(e,s,valid){
 if(s.disposed||!valid())return false;
 const desired=pdfRasterScale(e.width,e.height,e.scale,window.devicePixelRatio||1,{maxPixels:s.continuous?BASE_STREAM_PIXELS:s.count>1?BASE_SPREAD_PIXELS:8_000_000,maxSide:4096});
 if(e.canvas&&e.raster&&Math.abs(desired-e.raster)/e.raster<.12)return true;
 cancelRaster(e);const epoch=e.epoch,cv=document.createElement('canvas'),vp=e.pg.getViewport({scale:desired});
 cv.width=Math.max(1,Math.ceil(vp.width));cv.height=Math.max(1,Math.ceil(vp.height));cv.setAttribute('aria-label','Оригинал страницы '+(e.i+1));
 cv.dataset.rasterScale=String(desired);
 try{
  e.task=e.pg.render({canvasContext:cv.getContext('2d',{alpha:false}),viewport:vp,background:'#ffffff'});
  await e.task.promise;
  if(s.disposed||e.epoch!==epoch||!valid()){cv.width=0;cv.height=0;return false}
  const before=e.canvas;if(before){before.replaceWith(cv);before.width=0;before.height=0}else e.sheet.prepend(cv);
  e.canvas=cv;e.raster=desired;if(!s.preparing)scheduleTiles(s);return true
 }catch(error){cv.width=0;cv.height=0;if(s.disposed||e.epoch!==epoch||error?.name==='RenderingCancelledException')return false;throw error}
 finally{if(e.epoch===epoch)e.task=null;if(e.disposed)try{e.pg?.cleanup()}catch{}}
}
function visibleTile(e,s){
 if(!e.canvas||!e.pg||e.disposed||e.task)return null;
 const r=e.sheet.getBoundingClientRect(),c=s.container.getBoundingClientRect(),w=e.ch.getBoundingClientRect(),pad=40;
 const x=Math.max(0,Math.floor(Math.max(c.left,w.left)-r.left-pad)),y=Math.max(0,Math.floor(Math.max(c.top,w.top)-r.top-pad));
 const right=Math.min(r.width,Math.ceil(Math.min(c.right,w.right)-r.left+pad)),bottom=Math.min(r.height,Math.ceil(Math.min(c.bottom,w.bottom)-r.top+pad));
 const width=right-x,height=bottom-y;if(width<3||height<3)return null;
 const d=Math.min(3,Math.max(1,window.devicePixelRatio||1),4096/width,4096/height,Math.sqrt(TILE_PIXELS/(width*height)));
 // The base already supplies sufficient native pixels; don't waste memory.
 if(e.scale*d<=e.raster*1.14)return null;
 const key=[e.scale,x,y,width,height,Math.round(d*1000)].join(':');return {x,y,width,height,d,key};
}
async function sharpTile(e,s,t){
 if(t.key===e.tileKey)return;
 const previous=e.tile;try{e.tileTask?.cancel()}catch{}e.tileTask=null;const epoch=e.tileEpoch=(e.tileEpoch||0)+1;
 const cv=document.createElement('canvas'),vp=e.pg.getViewport({scale:e.scale*t.d});cv.className='pdf-sharp-tile';cv.setAttribute('aria-hidden','true');cv.dataset.density=String(t.d);cv.width=Math.max(1,Math.ceil(t.width*t.d));cv.height=Math.max(1,Math.ceil(t.height*t.d));
 Object.assign(cv.style,{left:t.x+'px',top:t.y+'px',width:t.width+'px',height:t.height+'px'});
 e.tileKey=t.key;
 try{
  e.tileTask=e.pg.render({canvasContext:cv.getContext('2d',{alpha:false}),viewport:vp,transform:[1,0,0,1,-t.x*t.d,-t.y*t.d],background:'#fff'});await e.tileTask.promise;
  if(s.disposed||e.disposed||e.tileEpoch!==epoch||active.get(s.container)!==s){cv.width=cv.height=0;return}
  // The tile is positioned in the actual page, never over the selectable text layer.
  if(previous){previous.replaceWith(cv);previous.width=previous.height=0}else e.sheet.insertBefore(cv,e.overlay);e.tile=cv;
 }catch{cv.width=cv.height=0;if(e.tileEpoch===epoch)e.tileKey=null}finally{if(e.tileEpoch===epoch)e.tileTask=null;if(e.disposed)try{e.pg?.cleanup()}catch{}}
}
function scheduleTiles(s){
 if(!s||s.disposed||s.preparing)return;clearTimeout(s.tileTimer);
 s.tileTimer=setTimeout(()=>{
  if(s.disposed||active.get(s.container)!==s)return;
  let selected=0;for(const e of s.entries){const t=visibleTile(e,s);if(t&&selected<2){selected++;void sharpTile(e,s,t)}else if(e.tile||e.tileTask)clearTile(e)}
 },100)
}
async function textLayer(e,vp,TextLayer,s,valid,quotes){
 try{
  const text=await e.pg.getTextContent();if(s.disposed||!valid())return;
  e.textTask=new TextLayer({textContentSource:text,container:e.layer,viewport:vp});
  await e.textTask.render();if(s.disposed||!valid())return;
  // PDF.js internally sets the unrotated width/height. Keep the same physical
  // geometry as the canvas, including PDF UserUnit and rotated sheets.
  e.layer.style.width=e.rawWidth+'px';e.layer.style.height=e.rawHeight+'px';
  paintQuotes(e,quotes)
 }catch{if(!s.disposed)e.layer.replaceChildren()}finally{e.textTask=null}
}
function metric(e){return {width:e.width,height:e.height}}
function metricOf(s,i){return s.metrics.get(i)||s.estimate}
function metricHeight(s,i){const m=metricOf(s,i);return m.height*pdfDisplayScale(m.width,m.height,paneWidth(s.container,1),Math.max(50,s.container.clientHeight),s.mode)}
function recalcPrefix(s){
 const p=s.prefix;p[0]=0;
 for(let i=0;i<s.total;i++)p[i+1]=p[i]+metricHeight(s,i)+STREAM_GAP
}
function pageAt(s,y){
 let a=0,b=s.total;
 while(a+1<b){const m=(a+b)>>1;if(s.prefix[m]<=y)a=m;else b=m}
 return Math.min(s.total-1,a)
}
function streamPosition(s){
 if(!s?.continuous)return null;const top=s.container.scrollTop,box=s.container.getBoundingClientRect();
 // Prefer actual DOM geometry (including subpixel widths and rotated sheets).
 for(const e of s.entries){if(!e.sheet.isConnected)continue;const r=e.sheet.getBoundingClientRect();if(r.top<=box.top+1&&r.bottom>box.top+1)return {index:e.i,fraction:Math.max(0,Math.min(1,(box.top-r.top)/Math.max(1,r.height)))}}
 const i=pageAt(s,top);return {index:i,fraction:Math.max(0,Math.min(1,(top-s.prefix[i])/Math.max(1,metricHeight(s,i))))}
}
function setSpacers(s){
 if(!s.continuous||!s.entries.length)return;
 s.before.style.height=s.prefix[s.entries[0].i]+'px';
 s.after.style.height=Math.max(0,s.prefix[s.total]-s.prefix[s.entries.at(-1).i+1])+'px'
}
function restoreStreamPosition(s,pos){
 if(!pos)return;const e=s.entries.find(x=>x.i===pos.index);
 if(e?.sheet.isConnected){const r=e.sheet.getBoundingClientRect(),c=s.container.getBoundingClientRect();s.container.scrollTop+=r.top-c.top+r.height*pos.fraction}
 else s.container.scrollTop=s.prefix[pos.index]+metricHeight(s,pos.index)*pos.fraction
}
function estimateEntry(e,s){
 const m=metricOf(s,e.i);e.width=m.width;e.height=m.height;e.rawWidth=m.width;e.rawHeight=m.height;e.rotation=0;
 e.sheet.dataset.width=m.width;e.sheet.dataset.height=m.height;e.sheet.classList.add('pdf-placeholder');e.wrap.setAttribute('aria-busy','true');layout(e,s.container,s.mode,1)
}
function streamWindow(s,target=null){
 const pos=target??pageAt(s,s.container.scrollTop),last=pageAt(s,s.prefix[pos]+s.container.clientHeight+1);
 const first=Math.max(0,pos-1),end=Math.min(s.total-1,Math.min(first+9,Math.max(pos+2,last+1)));
 if(s.entries.length&&s.entries[0].i===first&&s.entries.at(-1).i===end)return;
 const old=new Map(s.entries.map(e=>[e.i,e])),next=[];
 for(let i=first;i<=end;i++){
  let e=old.get(i);if(e)old.delete(i);else{e=createEntry(i,s.deck);estimateEntry(e,s)}next.push(e)
 }
 for(const e of old.values()){disposeEntry(e);e.wrap.remove()}
 s.entries=next;
 // Don't detach retained sheets during a live pan/touch scroll.
 if(s.before.parentElement!==s.deck)s.deck.prepend(s.before);
 if(s.after.parentElement!==s.deck)s.deck.append(s.after);
 let at=s.before.nextSibling;
 for(const e of next){if(e.wrap!==at)s.deck.insertBefore(e.wrap,at||s.after);at=e.wrap.nextSibling}
 if(s.after!==at)s.deck.append(s.after);
 setSpacers(s)
}
function paintQuotes(e,quotes){
 e.highlights=[];e.overlay.replaceChildren();const native=!!(globalThis.CSS?.highlights&&globalThis.Highlight);
 for(const q of quotes.filter(x=>x.idx===e.i&&x.p===0)){
  const range=rangeFor(e.layer,q);if(range&&native){e.highlights.push(range);continue}
  const rects=cleanPdfRects(q.pdfRects);for(const [x,y,w,h] of rects.length?rects:capturePdfRects(e.sheet,range)){
   const span=document.createElement('span');Object.assign(span.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});e.overlay.append(span)
  }
 }
}
function shine(s){if(globalThis.CSS?.highlights&&globalThis.Highlight)CSS.highlights.set('mango-pdf-quotes',new Highlight(...s.entries.flatMap(e=>e.highlights||[])))}
async function ensureStreamEntry(s,e,valid,preloaded=null){
 if(!e||e.disposed||s.disposed||!valid())return false;
 if(e.canvas&&e.textReady)return true;if(e.loading)return e.loading;
 const alive=()=>!e.disposed&&!s.disposed&&valid();
 e.loading=(async()=>{
  try{
   const pg=preloaded||await s.book.pdf.getPage(e.i+1);if(!alive())return false;
   const pos=s.preparing?null:streamPosition(s),vp=setGeometry(e,pg);
   s.metrics.set(e.i,metric(e));recalcPrefix(s);layout(e,s.container,s.mode,1);setSpacers(s);
   if(pos)restoreStreamPosition(s,pos);
   if(!await raster(e,s,alive)||!alive())return false;
   await textLayer(e,vp,s.TextLayer,s,alive,s.quotes);if(!alive())return false;
   e.textReady=true;e.sheet.classList.remove('pdf-placeholder');e.wrap.removeAttribute('aria-busy');
   if(!s.preparing){shine(s);scheduleTiles(s);s.onRendered?.(e.i)}
   return true
  }catch{if(alive()){e.failed=true;e.wrap.removeAttribute('aria-busy');e.sheet.classList.add('pdf-page-error');e.sheet.title='Не удалось отобразить страницу'}return false}
  finally{e.loading=null}
 })();return e.loading
}
function pumpStream(s,priority){
 if(s.disposed||s.preparing)return;
 const valid=()=>active.get(s.container)===s&&!s.disposed;
 let used=s.entries.filter(e=>e.loading).length;
 const near=s.entries.filter(e=>!e.loading&&!e.canvas&&!e.failed).sort((a,b)=>Math.abs(a.i-priority)-Math.abs(b.i-priority));
 for(const e of near){
  if(used>=2)break;used++;
  void ensureStreamEntry(s,e,valid).finally(()=>{if(valid())pumpStream(s,pageAt(s,s.container.scrollTop))})
 }
}
function onStreamScroll(s){
 if(s.disposed||s.scrollFrame)return;
 s.scrollFrame=requestAnimationFrame(()=>{
  s.scrollFrame=0;if(s.disposed||active.get(s.container)!==s)return;
  const pos=streamPosition(s);streamWindow(s);shine(s);pumpStream(s,pos.index);s.onVisible?.(pos)
 })
}
export async function preparePdfPages({book,start,count,valid,quotes=[],container,mode='page',continuous=false,onVisible,onRendered}){
 const {TextLayer}=await import('pdfjs-dist/legacy/build/pdf.mjs');if(!valid())return;
 disposeState(pending.get(container));
 const deck=document.createElement('div');deck.className=continuous?'pdf-stream':'pdf-spread';deck.dataset.count=continuous?1:count;
 const s={deck,entries:[],count:continuous?1:count,mode,container,book,quotes,TextLayer,continuous,onVisible,onRendered,disposed:false,timer:null,preparing:true,start};
 pending.set(container,s);
 try{
  if(continuous){
   s.total=book.pdf.numPages;s.metrics=geometryCache.get(book.pdf)||new Map();geometryCache.set(book.pdf,s.metrics);
   const pg=await book.pdf.getPage(start+1);if(s.disposed||!valid())return;
   const v=pg.getViewport({scale:1});s.estimate={width:v.width,height:v.height};s.metrics.set(start,s.estimate);s.prefix=new Float64Array(s.total+1);
   s.before=document.createElement('div');s.after=document.createElement('div');s.before.className=s.after.className='pdf-spacer';s.before.setAttribute('aria-hidden','true');s.after.setAttribute('aria-hidden','true');
   recalcPrefix(s);streamWindow(s,start);
   if(!await ensureStreamEntry(s,s.entries.find(e=>e.i===start),valid,pg)||!valid())return
  }else{
   for(let i=start;i<Math.min(book.pdf.numPages,start+count);i++){
    const e=createEntry(i,deck);s.entries.push(e);const pg=await book.pdf.getPage(i+1);if(s.disposed||!valid())return;
    const vp=setGeometry(e,pg);layout(e,container,mode,count);
    if(!await raster(e,s,valid)||!valid())return;
    await textLayer(e,vp,TextLayer,s,valid,quotes);if(s.disposed||!valid())return;e.textReady=true
   }
  }
  if(valid()&&!s.disposed){s.ready=true;return s}
 }finally{if(!s.ready){disposeState(s);if(pending.get(container)===s)pending.delete(container)}}
}
export function commitPdfPages(container,prepared){
 if(!prepared?.ready||prepared.disposed)return false;
 disposeState(active.get(container));active.set(container,prepared);pending.delete(container);
 container.replaceChildren(prepared.deck);prepared.preparing=false;for(const e of prepared.entries)if(e.textReady)paintQuotes(e,prepared.quotes);shine(prepared);prepared.tileScroll=()=>scheduleTiles(prepared);container.addEventListener('scroll',prepared.tileScroll,{capture:true,passive:true});scheduleTiles(prepared);
 if(prepared.continuous){
  restoreStreamPosition(prepared,{index:prepared.start,fraction:0});prepared.scrollHandler=()=>onStreamScroll(prepared);
  container.addEventListener('scroll',prepared.scrollHandler,{passive:true});onStreamScroll(prepared)
 }
 return true
}
export function pdfVisiblePosition(container){return streamPosition(active.get(container))}
export async function goPdfPage(container,index,fraction=0){
 const s=active.get(container);if(!s?.continuous||s.disposed||index<0||index>=s.total)return false;
 streamWindow(s,index);restoreStreamPosition(s,{index,fraction:Math.max(0,Math.min(1,fraction))});
 const e=s.entries.find(e=>e.i===index),valid=()=>active.get(container)===s&&!s.disposed;
 const ok=await ensureStreamEntry(s,e,valid);
 if(!ok||!valid())return false;
 restoreStreamPosition(s,{index,fraction:Math.max(0,Math.min(1,fraction))});onStreamScroll(s);scheduleTiles(s);return true
}
export function refreshPdfQuotes(container,quotes){
 const s=active.get(container);if(!s)return;s.quotes=quotes;
 for(const e of s.entries)if(e.textReady)paintQuotes(e,quotes);shine(s)
}
export function revealPdfQuote(container,q){
 const s=active.get(container),e=s?.entries.find(x=>x.i===q.idx);if(!e?.textReady)return false;
 const range=rangeFor(e.layer,q),b=pdfRectBounds(range?capturePdfRects(e.sheet,range):q.pdfRects);if(!b)return false;
 const r=e.sheet.getBoundingClientRect(),c=container.getBoundingClientRect(),w=e.ch.getBoundingClientRect();
 container.scrollTop+=r.top+r.height*(b.y+b.bottom)/2-c.top-container.clientHeight*.35;
 if(r.left+r.width*b.x<w.left||r.left+r.width*b.right>w.right)e.ch.scrollLeft+=r.left+r.width*(b.x+b.right)/2-w.left-e.ch.clientWidth*.5;
 return true
}
function anchorAt(s,point){
 if(!point)return null;
 const x=point.x,y=point.y;let e=s.entries.find(e=>{
  const r=e.sheet.getBoundingClientRect();return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom
 })||s.entries.find(e=>e.wrap.getBoundingClientRect().right>x)||s.entries[0];
 if(!e)return null;const r=e.sheet.getBoundingClientRect();
 return {e,x,y,u:Math.max(0,Math.min(1,(x-r.left)/r.width)),v:Math.max(0,Math.min(1,(y-r.top)/r.height))}
}
export function resizePdfPages(container,mode,{point=null,deferRaster=false}={}){
 const s=active.get(container);if(!s||s.disposed)return;
 const a=anchorAt(s,point),logical=streamPosition(s);s.mode=mode;clearTimeout(s.timer);
 if(s.continuous)recalcPrefix(s);
 for(const e of s.entries){layout(e,container,mode,s.count);if(e.textReady)paintQuotes(e,s.quotes)}shine(s);
 if(s.continuous){setSpacers(s);restoreStreamPosition(s,logical)}
 if(a){const r=a.e.sheet.getBoundingClientRect();a.e.ch.scrollLeft+=r.left+r.width*a.u-a.x;container.scrollTop+=r.top+r.height*a.v-a.y}
 if(s.continuous)onStreamScroll(s);
 if(deferRaster){clearTimeout(s.tileTimer);for(const e of s.entries)if(e.tile||e.tileTask)clearTile(e)}else scheduleTiles(s);
 if(!deferRaster)s.timer=setTimeout(()=>{
  const valid=()=>active.get(container)===s&&!s.disposed;
  for(const e of s.entries)if(e.pg&&e.canvas&&!e.loading&&!e.disposed)void raster(e,s,()=>valid()&&!e.disposed).catch(()=>{})
 },90)
}
export function pdfZoomRatio(container,point){
 const s=active.get(container);if(!s)return 1;
 const e=anchorAt(s,point)?.e||(s.continuous?s.entries.find(x=>x.i===streamPosition(s)?.index):null)||s.entries[0];return e?.fit?e.scale/e.fit:1
}
export function pdfZoomed(container){
 const s=active.get(container);return !!s&&s.mode!=='page'&&s.mode!=='fit'&&Number(s.mode)>1.01
}

export function pdfVerticalOverflow(container){const s=active.get(container);return !!s&&!s.continuous&&container.scrollHeight>container.clientHeight+3}
