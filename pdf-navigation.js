// Native PDF destinations and a bounded, lazily rasterized thumbnail grid.
const CHUNK=48;
async function destinationPage(doc,dest){
 try{
  const d=typeof dest==='string'?await doc.getDestination(dest):dest;
  if(!Array.isArray(d)||!d.length)return null;
  const ref=d[0],n=Number.isInteger(ref)?ref:await doc.getPageIndex(ref);
  return Number.isInteger(n)&&n>=0&&n<doc.numPages?n:null
 }catch{return null}
}
export function attachPdfNavigation({current,go}){
 const $=id=>document.getElementById(id),root=$('pdf-navigation'),outline=$('pdf-outline'),grid=$('pdf-thumbnails'),pagesPanel=$('pdf-pages-panel'),jump=$('pdf-page-jump'),message=$('pdf-nav-message');
 let epoch=0,doc=null,idx=0,start=0,mode='pages',observer=null,busy=0,queue=[],rendering=new Set(),outlineReady=false,modeTouched=false;
 const valid=(token,d)=>epoch===token&&doc===d&&current()?.pdf===d&&!root.hidden;
 function clearThumbnails(){
  observer?.disconnect();observer=null;queue=[];for(const e of rendering){try{e.task?.cancel()}catch{}}rendering.clear();busy=0;
  for(const canvas of grid.querySelectorAll('canvas'))canvas.width=canvas.height=0;grid.replaceChildren()
 }
 function close(){epoch++;clearThumbnails();outline.replaceChildren();root.hidden=true;doc=null;message.hidden=true}
 function report(text){message.textContent=text;message.hidden=!text}
 function jumpPage(i){
  if(!doc||!Number.isInteger(i)||i<0||i>=doc.numPages){report('Укажите страницу от 1 до '+(doc?.numPages||1)+'.');return}
  report('');void go(i)
 }
 function pick(){const n=Number(jump.value);if(!jump.value||!Number.isInteger(n))return report('Введите номер страницы.');jumpPage(n-1)}
 $('pdf-jump-go').onclick=pick;jump.addEventListener('input',()=>report(''));jump.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();pick()}});
 function showMode(which){
  mode=which==='outline'&&outlineReady?'outline':'pages';$('pdf-outline-tab').setAttribute('aria-pressed',String(mode==='outline'));$('pdf-pages-tab').setAttribute('aria-pressed',String(mode==='pages'));
  outline.hidden=mode!=='outline';pagesPanel.hidden=mode!=='pages';
  if(mode==='pages')drawGrid();else clearThumbnails()
 }
 $('pdf-outline-tab').onclick=()=>{modeTouched=true;showMode('outline')};$('pdf-pages-tab').onclick=()=>{modeTouched=true;showMode('pages')};
 $('pdf-range-prev').onclick=()=>{start=Math.max(0,start-CHUNK);drawGrid()};$('pdf-range-next').onclick=()=>{if(start+CHUNK<doc.numPages){start+=CHUNK;drawGrid()}};
 function drawOutline(items,token,d){
  outline.replaceChildren();let total=0;
  function walk(nodes,depth){
   for(const item of nodes||[]){
    if(total>=1500)return;const b=document.createElement('button');b.type='button';b.textContent=String(item.title||'Раздел');b.style.paddingInlineStart=(10+Math.min(depth,5)*11)+'px';b.disabled=!item.dest;
    b.onclick=async()=>{const n=await destinationPage(d,item.dest);if(!valid(token,d))return;if(n==null){report('Переход в этом разделе недоступен.');return}jumpPage(n)};
    outline.append(b);total++;walk(item.items,depth+1)
   }
  }
  walk(items,0);outlineReady=total>0&&[...outline.children].some(b=>!b.disabled);
  $('pdf-outline-tab').hidden=!outlineReady
 }
 function renderThumb(entry,token,d){
  if(!valid(token,d)||!entry.button.isConnected||entry.done)return;
  entry.done=true;rendering.add(entry);busy++;
  (async()=>{try{
   const pg=await d.getPage(entry.index+1);if(!valid(token,d)||!entry.button.isConnected)return;
   const v=pg.getViewport({scale:1}),k=Math.min(170/v.width,220/v.height),vp=pg.getViewport({scale:k});
   const cv=document.createElement('canvas');cv.width=Math.max(1,Math.ceil(vp.width));cv.height=Math.max(1,Math.ceil(vp.height));cv.setAttribute('aria-hidden','true');entry.canvas=cv;
   entry.task=pg.render({canvasContext:cv.getContext('2d',{alpha:false}),viewport:vp,background:'#fff'});await entry.task.promise;
   if(valid(token,d)&&entry.button.isConnected)entry.slot.replaceChildren(cv);else cv.width=cv.height=0
  }catch{if(entry.canvas&&!entry.canvas.isConnected)entry.canvas.width=entry.canvas.height=0}
  finally{if(rendering.delete(entry))busy=Math.max(0,busy-1);if(valid(token,d))pump(token,d)}})()
 }
 function pump(token,d){while(busy<2&&queue.length){const e=queue.shift();if(!e.done&&e.button.isConnected)renderThumb(e,token,d)}}
 function drawGrid(){
  clearThumbnails();const token=epoch,d=doc;if(!d||mode!=='pages')return;
  const end=Math.min(d.numPages,start+CHUNK);$('pdf-range-prev').disabled=start===0;$('pdf-range-next').disabled=end>=d.numPages;$('pdf-range-label').textContent=(start+1)+'–'+end+' / '+d.numPages;
  const entries=[];
  for(let i=start;i<end;i++){
   const button=document.createElement('button'),slot=document.createElement('span'),label=document.createElement('small');button.type='button';button.className='pdf-thumb';button.dataset.pdfThumb=i;button.setAttribute('aria-label','Страница '+(i+1));slot.className='pdf-thumb-image';label.textContent=String(i+1);button.append(slot,label);if(i===idx)button.setAttribute('aria-current','location');button.onclick=()=>jumpPage(i);grid.append(button);entries.push({index:i,button,slot,done:false})
  }
  if(globalThis.IntersectionObserver){
   const map=new Map(entries.map(e=>[e.button,e]));
   observer=new IntersectionObserver(rows=>{if(!valid(token,d))return;for(const row of rows)if(row.isIntersecting){const e=map.get(row.target);if(e&&!e.done){queue.push(e);observer.unobserve(row.target)}}pump(token,d)},{root:grid,rootMargin:'100px'});
   entries.forEach(e=>observer.observe(e.button))
  }else{queue=entries.slice(0,12);pump(token,d)}
  grid.querySelector('[aria-current=location]')?.scrollIntoView({block:'nearest'})
 }
 function open(book,index){
  close();doc=book.pdf;idx=index;start=Math.floor(index/CHUNK)*CHUNK;outlineReady=false;modeTouched=false;root.hidden=false;jump.value=String(index+1);jump.max=String(doc.numPages);$('pdf-page-total').textContent='/ '+doc.numPages;$('pdf-outline-tab').hidden=true;const token=epoch,d=doc;
  showMode('pages');void d.getOutline().then(items=>{if(!valid(token,d))return;drawOutline(items,token,d);if(outlineReady&&!modeTouched)showMode('outline')}).catch(()=>{})
 }
 return {open,close}
}
