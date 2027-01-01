// Render the original PDF sheets; extraction is an invisible selectable overlay.
function rangeFor(layer,q){
 const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),runs=[];let n,total=0;
 while(n=walker.nextNode()){runs.push({n,start:total});total+=n.length}
 const text=layer.textContent;let a=q.start;
 if(text.slice(a,q.end)!==q.text){a=text.indexOf(q.text);if(a<0)return null}
 const b=a+q.text.length,start=runs.find(x=>a>=x.start&&a<x.start+x.n.length),end=runs.find(x=>b>x.start&&b<=x.start+x.n.length);if(!start||!end)return null;
 const r=new Range();r.setStart(start.n,a-start.start);r.setEnd(end.n,b-end.start);return r
}
export function resizePdfPages(container,mode){
 const height=Math.max(50,container.clientHeight);
 for(const sheet of container.querySelectorAll('.pdf-sheet')){
  const w=Number(sheet.dataset.width),h=Number(sheet.dataset.height),available=sheet.parentElement.clientWidth;
  if(!w||!h||!available)continue;
  const scale=mode==='page'?Math.min(available/w,(height-8)/h):available/w*(mode==='fit'?1:Number(mode)||1);
  sheet.style.width=w*scale+'px';sheet.style.height=h*scale+'px';
  const layer=sheet.querySelector('.pdf-textlayer'),rot=Number(layer.dataset.mainRotation)||0;
  let rw=Number(layer.dataset.width),rh=Number(layer.dataset.height),offset=rot===90?[rh,0]:rot===180?[rw,rh]:rot===270?[0,rw]:[0,0];
  layer.style.transform='scale('+scale+') translate('+offset[0]+'px,'+offset[1]+'px) rotate('+rot+'deg)'
 }
}
export async function preparePdfPages({book,start,count,valid,quotes=[]}){
 const {TextLayer}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 if(!valid())return;
 const deck=document.createElement('div');deck.className='pdf-spread';deck.dataset.count=count;
 // Keep the currently visible spread and its highlights intact until every new sheet is ready.
 const highlights=[];
 const pages=[];
 for(let i=start;i<Math.min(book.pdf.numPages,start+count);i++){
  const wrap=document.createElement('section'),ch=document.createElement('div'),sheet=document.createElement('div'),cv=document.createElement('canvas'),layer=document.createElement('div');
  wrap.className='pdf-pane';wrap.dataset.pdfpage=i;ch.className='pdf-wrap';sheet.className='pdf-sheet';
  wrap.setAttribute('aria-label','Страница '+(i+1));cv.setAttribute('aria-label','Оригинал страницы '+(i+1));
  layer.className='pdf-textlayer textLayer';layer.dataset.p=0;sheet.append(cv,layer);ch.append(sheet);wrap.append(ch);deck.append(wrap);pages.push({i,cv,sheet,layer});
 }
 for(const {i,cv,sheet,layer} of pages){
  const pg=await book.pdf.getPage(i+1);if(!valid())return;
  const v=pg.getViewport({scale:1}),scale=Math.min(2,1800/Math.max(v.width,v.height)),vp=pg.getViewport({scale});
  cv.width=Math.ceil(vp.width);cv.height=Math.ceil(vp.height);sheet.dataset.width=vp.width;sheet.dataset.height=vp.height;
  const rw=vp.rawDims.pageWidth*vp.scale,rh=vp.rawDims.pageHeight*vp.scale;
  layer.dataset.width=rw;layer.dataset.height=rh;layer.style.setProperty('--total-scale-factor',String(vp.scale));layer.style.setProperty('--scale-factor',String(vp.scale));layer.style.setProperty('--user-unit',String(vp.userUnit||1));layer.style.setProperty('--scale-round-x','1px');layer.style.setProperty('--scale-round-y','1px');layer.style.width=rw+'px';layer.style.height=rh+'px';
  await pg.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise;if(!valid())return;
  try{
   const text=await pg.getTextContent();if(!valid())return;
   await new TextLayer({textContentSource:text,container:layer,viewport:vp}).render();if(!valid())return;layer.style.width=rw+'px';layer.style.height=rh+'px';
   for(const q of quotes.filter(x=>x.idx===i&&x.p===0)){const range=rangeFor(layer,q);if(range)highlights.push(range)}
  }catch{layer.replaceChildren()} // A scan or unsupported extraction must never obscure the original sheet.
 }
 if(valid())return {deck,highlights}
}
export function commitPdfPages(container,prepared){
 container.replaceChildren(prepared.deck);
 if(globalThis.CSS?.highlights&&globalThis.Highlight)CSS.highlights.set('mango-pdf-quotes',new Highlight(...prepared.highlights))
}
