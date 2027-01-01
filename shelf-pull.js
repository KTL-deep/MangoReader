import './shelf-pull.css';

// Touch uses a release threshold; mouse/trackpad uses a deliberate burst at
// the top edge, released when wheel events pause. Never claim normal scrolling,
// side navigation, book text selection or the native system back gesture.
export function installShelfPull({enabled,refresh}){
 const host=document.createElement('div'),ring=document.createElement('i'),label=document.createElement('span');
 host.id='shelf-pull';host.hidden=true;host.setAttribute('role','status');host.setAttribute('aria-live','polite');host.setAttribute('aria-atomic','true');
 ring.setAttribute('aria-hidden','true');host.append(ring,label);document.body.append(host);
 let start=null,tracking=false,dy=0,busy=false,timer=0,wheel=null,wheelTimer=0;
 const threshold=72,wheelThreshold=100,wheelIdle=210;
 const atTop=()=>Math.max(window.scrollY||0,document.scrollingElement?.scrollTop||0)<=1;
 const visible=()=>!document.hidden&&!document.body.classList.contains('reading')&&!document.getElementById('library')?.hidden&&!document.querySelector('dialog[open],details.headmore[open]')&&enabled();
 const validTarget=target=>target instanceof Element&&!target.closest('dialog,.headpopover,.select-pop,textarea,input,select,[contenteditable="true"]');
 const set=(state,text,progress=1)=>{
  clearTimeout(timer);host.hidden=false;host.dataset.phase=state;
  if(label.textContent!==text)label.textContent=text;
  host.style.setProperty('--reveal',String(progress));
 };
 const hide=()=>{clearTimeout(timer);host.hidden=true;host.removeAttribute('data-phase');label.textContent=''};
 const hidePreview=()=>{if(!busy&&['pull','armed'].includes(host.dataset.phase))hide()};
 const reset=()=>{start=null;tracking=false;dy=0};
 const resetWheel=()=>{clearTimeout(wheelTimer);wheel=null};
 const cancel=()=>{reset();resetWheel();hidePreview()};
 const showPull=(armed,text,progress)=>set(armed?'armed':'pull',text,Math.max(0,Math.min(1,progress)));
 async function perform(){
  if(busy||!visible()||!atTop())return;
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
 function begin(e){
  if(e.touches.length!==1){if(start)cancel();return}
  if(wheel){resetWheel();hidePreview()}
  if(busy||!visible()||!atTop()||(window.visualViewport?.scale||1)>1.01)return;
  if(!validTarget(e.target))return;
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
  showPull(dy>=threshold,dy>=threshold?'Отпустите для синхронизации':'Потяните для синхронизации',dy/threshold);
 }
 function end(e){
  if(!start)return;
  const fire=tracking&&dy>=threshold&&!e.touches.length&&visible()&&atTop();
  reset();if(!fire){hidePreview();return}
  void perform();
 }
 function finishWheel(){
  const fire=wheel&&!wheel.blocked&&wheel.count>=3&&wheel.amount>=wheelThreshold&&visible()&&atTop()&&!start&&!busy;
  resetWheel();if(fire)void perform();else if(!start)hidePreview();
 }
 function blockWheel(){
  if(wheel)wheel.blocked=true;else wheel={blocked:true,count:0,amount:0};
  if(!start)hidePreview();
 }
 function scrollableControl(target){
  for(let el=target;el&&el!==document.body&&el!==document.documentElement;el=el.parentElement){
   if(el.scrollHeight>el.clientHeight+1&&/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY))return true;
  }
  return false;
 }
 function onWheel(e){
  // Treat consecutive events as one gesture, even if a normal scroll reaches
  // the top meanwhile. A fresh gesture must start there. A large single mouse
  // notch or horizontal/zoom gesture is not consent to sync.
  clearTimeout(wheelTimer);wheelTimer=setTimeout(finishWheel,wheelIdle);
  if(wheel?.blocked)return;
  if(start||busy||!visible()||!atTop()||!validTarget(e.target)||scrollableControl(e.target)||e.ctrlKey||e.metaKey||e.shiftKey||e.deltaY>=0||Math.abs(e.deltaX)>=Math.abs(e.deltaY)) {blockWheel();return}
  if((window.visualViewport?.scale||1)>1.01){blockWheel();return}
  wheel??={blocked:false,count:0,amount:0};
  const px=-e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?window.innerHeight:1);
  if(!Number.isFinite(px)||px<=0){blockWheel();return}
  // Normalize line/page deltas and cap each contribution: at least three
  // distinct events are required even on high-resolution mice.
  wheel.count++;wheel.amount+=Math.min(36,px);
  if(wheel.count<2)return;
  const armed=wheel.count>=3&&wheel.amount>=wheelThreshold;
  showPull(armed,armed?'Синхронизация…':'Прокрутите вверх для синхронизации',wheel.amount/wheelThreshold);
 }
 document.addEventListener('touchmove',move,{passive:true,capture:true});
 document.addEventListener('touchstart',begin,{passive:true,capture:true});
 document.addEventListener('touchend',end,{passive:true,capture:true});
 document.addEventListener('touchcancel',()=>{if(start)cancel()},{passive:true,capture:true});
 document.addEventListener('wheel',onWheel,{passive:true,capture:true});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()});
 window.addEventListener('resize',()=>{if(start||wheel)cancel()});
 window.addEventListener('blur',()=>{if(start||wheel)cancel()});
}
