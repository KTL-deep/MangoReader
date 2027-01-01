// A single position-sync status, deliberately separate from full library sync.
// The controller owns acknowledgements. This view never infers success from a timer.
const labels={
 pulling:'Синхронизация позиции…',pushing:'Синхронизация позиции…',
 pending:'Ожидает отправки',offline:'Ожидает сети',
 error:'Не удалось синхронизировать',saved:'Прогресс сохранён',updated:'Место чтения обновлено',
 current:'Позиция синхронизирована',checked:'Место чтения проверено',newer:'Есть новая позиция. Откройте книгу заново'
};
const isPersistent=state=>['pending','offline','error'].includes(state);
const isProgress=state=>state==='pulling'||state==='pushing';
const isSuccess=state=>['saved','updated','current','checked'].includes(state);
const icons={
 pulling:'<path d="M12 3a9 9 0 1 1-7.8 4.5"/>',
 pushing:'<path d="M12 3a9 9 0 1 1-7.8 4.5"/>',
 pending:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
 offline:'<path d="M4 8.5a12 12 0 0 1 16 0M7 12a7.5 7.5 0 0 1 10 0M10 15.5a3 3 0 0 1 4 0M12 19h.01M3 3l18 18"/>',
 error:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v6M12 16h.01"/>',
 saved:'<path d="m5 12 4 4 10-10"/>',
 updated:'<path d="M4 10a8 8 0 0 1 14-4l2 2M20 14a8 8 0 0 1-14 4l-2-2M20 3v5h-5M4 21v-5h5"/>',
 current:'<path d="m5 12 4 4 10-10"/>',
 checked:'<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4l2.5 2"/>',
 newer:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v6M12 16h.01"/>'
};
export function attachPositionStatus({retry=async()=>{},hideAfter=1800,newerAfter=2500}={}){
 const byId=id=>document.getElementById(id);
 const header=document.querySelector('header'),meta=document.querySelector('.reading-meta'),library=byId('library'),reader=byId('reader');
 if(!header||!meta||!library||!reader)return {set:()=>{},clear:()=>{},destroy:()=>{}};
 // Slots occupy already existing header/metadata space; the library slot is
 // normal flow, not an overlay that can obscure a cover or navigation.
 function slot(id,type,host,before=null){
  let node=byId(id);
  if(!node){node=document.createElement(type);node.id=id;node.className='position-sync-slot';node.hidden=true;host.insertBefore(node,before)}
  return node
 }
 const headSlot=slot('position-status-header','span',header,header.querySelector('.top-actions'));
 const readSlot=slot('position-status-reading','span',meta,byId('batt'));
 const libraryAnchor=byId('library-msg')?.nextSibling||library.firstChild;
 const libSlot=slot('position-status-library','div',library,libraryAnchor);
 const brand=header.querySelector('.brand');
 if(brand&&!brand.querySelector('.brand-name')){
  const textNodes=[...brand.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
  if(textNodes.length){const name=document.createElement('span');name.className='brand-name';name.textContent=textNodes.map(n=>n.textContent).join('').trim();textNodes.forEach(n=>n.remove());brand.append(name)}
 }
 const live=document.createElement('span');live.className='position-sync-live';live.id='position-status-live';live.setAttribute('role','status');live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');document.body.append(live);
 const box=document.createElement('span');box.id='position-status';box.className='position-sync';box.hidden=true;
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.65');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
 const text=document.createElement('span');text.className='position-sync-text';text.setAttribute('aria-hidden','true');
 const button=document.createElement('button');button.type='button';button.className='position-sync-retry';button.textContent='Повторить';button.setAttribute('aria-label','Повторить синхронизацию позиции');button.hidden=true;
 box.append(svg,text,button);libSlot.append(box);
 let activeSlot=null,state='idle',timer=0,retrying=false,lastAnnounced='',currentRetryable=true,destroyed=false;
 const allSlots=[headSlot,readSlot,libSlot];
 function place(){
  if(destroyed)return;
  const reading=document.body.classList.contains('reading');
  const target=reading?(document.body.classList.contains('chrome-open')?headSlot:readSlot):libSlot;
  if(activeSlot!==target){
   if(activeSlot){activeSlot.hidden=true;activeSlot.parentElement.classList.remove('position-sync-host')}
   activeSlot=target;
   if(box.parentElement!==target)target.append(box)
  }
  for(const s of allSlots){s.hidden=s!==target||box.hidden;if(s!==target)s.parentElement.classList.remove('position-sync-host')}
  target.parentElement.classList.toggle('position-sync-host',!box.hidden)
 }
 function announce(message){
  if(message===lastAnnounced)return;
  lastAnnounced=message;live.textContent=message
 }
 function clear(){
  clearTimeout(timer);timer=0;state='idle';box.hidden=true;button.hidden=true;box.removeAttribute('title');box.removeAttribute('data-state');
  announce('');place()
 }
 function set(next,{quiet=false,detail='',retryable=true,persistent=false}={}){
  if(destroyed)return;
  if(next==='idle'||!Object.hasOwn(labels,next)){clear();return}
  // Ordinary page-turn debounce deliberately emits no transient visual or
  // screen-reader noise. A quiet explicit ACK may clear a lingering error.
  if(quiet&&isSuccess(next)){if(isPersistent(state))clear();return}
  if(quiet&&(isProgress(next)||(next==='pending'&&!persistent&&!isPersistent(state))))return;
  const same=state===next&&!box.hidden;
  if(!same){clearTimeout(timer);timer=0;state=next;box.dataset.state=next;svg.innerHTML=icons[next];text.textContent=labels[next]}
  const safeDetail=typeof detail==='string'?detail.trim().slice(0,160):'';
  if(safeDetail)box.title=safeDetail;else box.removeAttribute('title');
  currentRetryable=retryable&&isPersistent(next);
  button.hidden=!currentRetryable;
  button.disabled=retrying;
  button.setAttribute('aria-busy',String(retrying));
  box.hidden=false;place();announce(labels[next]);
  // The repeated same acknowledgement doesn't prolong or re-announce.
  if((isSuccess(next)||next==='newer')&&!same)timer=setTimeout(clear,next==='newer'?newerAfter:hideAfter)
 }
 async function doRetry(){
  if(retrying||!currentRetryable||button.hidden)return;
  retrying=true;button.disabled=true;button.setAttribute('aria-busy','true');
  try{await retry()}
  catch{set('error')}
  finally{retrying=false;button.disabled=false;button.setAttribute('aria-busy','false')}
 }
 button.addEventListener('pointerdown',e=>e.stopPropagation());
 button.addEventListener('pointerup',e=>e.stopPropagation());
 button.addEventListener('click',e=>{e.stopPropagation();void doRetry()});
 const observer=new MutationObserver(place);
 observer.observe(document.body,{attributes:true,attributeFilter:['class']});
 observer.observe(reader,{attributes:true,attributeFilter:['hidden']});
 observer.observe(library,{attributes:true,attributeFilter:['hidden']});
 place();
 return {set,clear,destroy(){if(destroyed)return;clear();destroyed=true;observer.disconnect();box.remove();live.remove();for(const s of allSlots){s.parentElement?.classList.remove('position-sync-host');s.remove()}}}
}
