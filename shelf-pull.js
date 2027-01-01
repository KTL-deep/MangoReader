import './shelf-pull.css';

// Touch-only: never claim trackpad/wheel, side navigation, book text selection,
// native back gestures or ordinary scrolling. Wait for release past threshold.
export function installShelfPull({enabled,refresh}){
 const host=document.createElement('div'),ring=document.createElement('i'),label=document.createElement('span');
 host.id='shelf-pull';host.hidden=true;host.setAttribute('role','status');host.setAttribute('aria-live','polite');host.setAttribute('aria-atomic','true');
 ring.setAttribute('aria-hidden','true');host.append(ring,label);document.body.append(host);
 let start=null,tracking=false,dy=0,busy=false,timer=0;
 const threshold=72,atTop=()=>Math.max(window.scrollY||0,document.scrollingElement?.scrollTop||0)<=1;
 const visible=()=>!document.hidden&&!document.body.classList.contains('reading')&&!document.getElementById('library')?.hidden&&!document.querySelector('dialog[open],details.headmore[open]')&&enabled();
 const set=(state,text,progress=1)=>{
  clearTimeout(timer);host.hidden=false;host.dataset.phase=state;
  if(label.textContent!==text)label.textContent=text;
  host.style.setProperty('--reveal',String(progress));
 };
 const hide=()=>{clearTimeout(timer);host.hidden=true;host.removeAttribute('data-phase');label.textContent=''};
 const reset=()=>{start=null;tracking=false;dy=0};
 const cancel=()=>{reset();if(!busy)hide()};
 function begin(e){
  if(e.touches.length!==1){if(start)cancel();return}
  if(busy||!visible()||!atTop()||(visualViewport?.scale||1)>1.01)return;
  const target=e.target;
  if(!(target instanceof Element)||target.closest('dialog,.headpopover,.select-pop,textarea,input,select,[contenteditable="true"]'))return;
  const t=e.touches[0];start={id:t.identifier,x:t.clientX,y:t.clientY};tracking=false;dy=0;

 }
 function move(e){
  if(!start)return;
  if(e.touches.length!==1||!visible()||!atTop()){cancel();return}
  const t=e.touches[0];if(t.identifier!==start.id){cancel();return}
  const dx=Math.abs(t.clientX-start.x);dy=t.clientY-start.y;
  if(!tracking){
   if(dx>7&&dx>=dy||dy< -3){cancel();return}
   if(dy<=3||dy<dx*1.35)return;
   // Chromium may label a top-edge drag non-cancelable; overscroll is disabled by CSS/native.
   tracking=true;
  }

  set(dy>=threshold?'armed':'pull',dy>=threshold?'Отпустите для синхронизации':'Потяните для синхронизации',Math.max(0,Math.min(1,dy/threshold)));
 }
 async function end(e){
  if(!start)return;
  const fire=tracking&&dy>=threshold&&!e.touches.length&&visible()&&atTop();
  reset();if(!fire){hide();return}
  busy=true;
  try{
   if(navigator.onLine===false)throw Error('offline');
   set('busy','Синхронизация…');
   if(!await refresh())throw Error('retry');
   hide(); // Do not announce success merely because a background job was queued.
  }catch{
   if(visible()){set('error',navigator.onLine===false?'Нет соединения':'Синхронизация не завершена');timer=setTimeout(hide,1800)}else hide();
  }finally{busy=false}
 }
 document.addEventListener('touchmove',move,{passive:true,capture:true});
 document.addEventListener('touchstart',begin,{passive:true,capture:true});
 document.addEventListener('touchend',end,{passive:true,capture:true});
 document.addEventListener('touchcancel',cancel,{passive:true,capture:true});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()});
 window.addEventListener('resize',()=>{if(start)cancel()});
}
