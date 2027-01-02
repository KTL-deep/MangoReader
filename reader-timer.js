// Reading timer UI and deadline storage, independent of book position/sync.
const pad=n=>String(n).padStart(2,'0');
export const clampDuration=n=>Number.isFinite(Number(n))?Math.max(0,Math.min(1440,Math.trunc(Number(n)))):0;
export function clockText(now=new Date()){return pad(now.getHours())+':'+pad(now.getMinutes())}
export function countdownText(seconds){const s=Math.max(0,Math.ceil(seconds)),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return (h?h+':'+pad(m):String(m))+':'+pad(s%60)}
export function timerState(storage=localStorage,now=Date.now()){
 const paused=Number(storage.getItem('reading-timer-paused')),end=Number(storage.getItem('reading-timer'));
 const remaining=Number.isFinite(paused)&&paused>0?paused:Number.isFinite(end)&&end>0?Math.max(0,end-now):0;
 return {remaining,paused:paused>0,active:remaining>0,expired:!!(end>0&&end<=now&&!(paused>0)),minutes:clampDuration(storage.getItem('reading-timer-minutes'))};
}
export function clearTimer(storage=localStorage){for(const k of ['reading-timer','reading-timer-paused','reading-timer-minutes'])storage.removeItem(k)}
export function startTimer(minutes,storage=localStorage,now=Date.now()){
 const n=clampDuration(minutes);if(n<1)return false;
 storage.removeItem('reading-timer-paused');storage.setItem('reading-timer',String(now+n*60000));storage.setItem('reading-timer-minutes',String(n));return true
}
export function toggleTimer(storage=localStorage,now=Date.now()){
 const s=timerState(storage,now);if(!s.active)return false;
 if(s.paused){storage.setItem('reading-timer',String(now+s.remaining));storage.removeItem('reading-timer-paused')}
 else{storage.setItem('reading-timer-paused',String(s.remaining));storage.removeItem('reading-timer')}
 return true
}
function createReel(root,{unit,label,max,onChange}){
 const track=root.querySelector('.timer-track'),editor=root.querySelector('input'),wheel=root.querySelector('.timer-wheel');
 let limit=max,value=0,visual=0,drag=null,edit=false,dragSuppress=0,wheelSum=0,wheelAt=0;
 const rowHeight=()=>parseFloat(getComputedStyle(root).getPropertyValue('--timer-row'))||43;
 const render=()=>{
  track.replaceChildren();for(let i=0;i<=limit;i++){let row=document.createElement('div');row.className='timer-option';row.dataset.value=String(i);row.setAttribute('aria-hidden','true');
   let n=document.createElement('span'),u=document.createElement('small');n.textContent=pad(i);u.textContent=unit;row.append(n,u);track.append(row)}
  wheel.setAttribute('aria-valuemax',String(limit));wheel.setAttribute('aria-disabled',String(limit===0));wheel.tabIndex=limit===0?-1:0;
 };
 const position=(v,animated=false,show=v)=>{
  visual=Math.max(0,Math.min(limit,v));track.classList.toggle('rolling',animated&&!matchMedia('(prefers-reduced-motion: reduce)').matches);
  track.style.transform='translate3d(0,'+((1-visual)*rowHeight())+'px,0)';
  const closest=Math.max(0,Math.min(limit,Math.round(show)));for(const row of track.children)row.classList.toggle('selected',+row.dataset.value===closest);
 };
 const set=(n,{animate=false,notify=false}={})=>{
  const v=Math.max(0,Math.min(limit,Math.trunc(Number(n)||0)));const changed=v!==value;value=v;
  wheel.setAttribute('aria-valuenow',String(v));wheel.setAttribute('aria-valuetext',pad(v)+' '+unit);
  if(!edit)editor.value=pad(v);position(v,animate);
  if(changed&&notify)onChange(v)
 };
 function beginEdit(first=''){
  if(limit===0||edit)return;edit=true;root.classList.add('editing');editor.hidden=false;editor.value=first||pad(value);editor.focus({preventScroll:true});if(first)editor.setSelectionRange(first.length,first.length);else editor.select()
 }
 function endEdit(commit=true){
  if(!edit)return;const s=editor.value.trim();edit=false;root.classList.remove('editing');editor.hidden=true;
  if(commit&&/^\d+$/.test(s))set(Number(s),{animate:true,notify:true});else set(value);
 }
 editor.addEventListener('input',()=>{editor.value=editor.value.replace(/[^0-9]/g,'').slice(0,2)});
 editor.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();endEdit(e.key==='Enter');wheel.focus({preventScroll:true})}});
 editor.addEventListener('blur',()=>endEdit(true));
 wheel.addEventListener('keydown',e=>{
  if(limit===0||edit)return;let next;
  if(e.key==='ArrowUp')next=value+1;else if(e.key==='ArrowDown')next=value-1;else if(e.key==='PageUp')next=value+5;else if(e.key==='PageDown')next=value-5;else if(e.key==='Home')next=0;else if(e.key==='End')next=limit;else if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();beginEdit();return}else if(/^\d$/.test(e.key)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();e.stopPropagation();beginEdit(e.key);return}else return;
  e.preventDefault();e.stopPropagation();set(next,{animate:true,notify:true})
 });
 wheel.addEventListener('wheel',e=>{
  if(!limit||edit||e.ctrlKey||e.metaKey)return;e.preventDefault();e.stopPropagation();
  const d=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?rowHeight()*3:1),now=performance.now();if(now-wheelAt>180||Math.sign(d)!==Math.sign(wheelSum))wheelSum=0;wheelAt=now;wheelSum+=d;
  let steps=Math.trunc(wheelSum/32);if(!steps&&Math.abs(d)>=16)steps=Math.sign(d);if(steps){steps=Math.max(-8,Math.min(8,steps));wheelSum-=Math.sign(steps)*Math.min(Math.abs(wheelSum),Math.abs(steps)*32);set(value+steps,{animate:true,notify:true})}
 },{passive:false});
 wheel.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0||!limit||edit)return;
  wheel.setPointerCapture?.(e.pointerId);drag={id:e.pointerId,y:e.clientY,lastY:e.clientY,at:performance.now(),lastAt:performance.now(),v:value,velocity:0,moved:false};track.classList.remove('rolling')
 });
 wheel.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return;const now=performance.now(),dy=e.clientY-drag.y;drag.moved||=Math.abs(dy)>5;if(!drag.moved)return;
  const dt=Math.max(12,now-drag.lastAt);drag.velocity=(drag.lastY-e.clientY)/dt;drag.lastY=e.clientY;drag.lastAt=now;
  position(drag.v-dy/rowHeight(),false)
 });
 const end=(e,cancelled=false)=>{
  if(drag?.id!==e.pointerId)return;const d=drag;drag=null;
  if(cancelled){set(value,{animate:true});return}
  if(d.moved){
   const f=performance.now()-d.lastAt<100?Math.max(-5,Math.min(5,d.velocity*95/rowHeight())):0;
   dragSuppress=Date.now()+320;set(Math.round(visual+f),{animate:true,notify:true});return
  }
  const r=wheel.getBoundingClientRect(),at=Math.floor((e.clientY-r.top)/rowHeight());
  if(at===1)beginEdit();else set(value+(at<1?-1:1),{animate:true,notify:true})
 };
 wheel.addEventListener('pointerup',e=>end(e));wheel.addEventListener('pointercancel',e=>end(e,true));wheel.addEventListener('lostpointercapture',e=>end(e,true));
 wheel.addEventListener('click',e=>{if(Date.now()<dragSuppress||e.detail!==0)return;beginEdit()});
 editor.setAttribute('aria-label',label+' — точный ввод');
 render();set(0);
 return {get:()=>value,set,setLimit(n){const next=Math.max(0,n);if(next===limit)return;endEdit(false);limit=next;render();set(Math.min(value,limit))},finish:()=>endEdit(true),cancel:()=>endEdit(false),align:()=>position(value,false)};
}
export function attachTimerPicker({panel,start,stop,state,close}){
 const apply=panel.querySelector('#timer-apply'),stopButton=panel.querySelector('#timer-stop'),presets=[...panel.querySelectorAll('[data-timer-preset]')];
 let duration=30,showing=false;
 // When Android's keyboard shrinks only the visual viewport, keep the exact
 // input and start button above it without disturbing the book underneath.
 function keyboardSpace(){
  const vv=window.visualViewport,editing=showing&&!!panel.querySelector('.timer-reel.editing');
  if(!vv||!editing){panel.style.removeProperty('--timer-keyboard-inset');panel.style.removeProperty('--timer-available-height');return}
  const inset=Math.max(0,window.innerHeight-vv.offsetTop-vv.height);
  panel.style.setProperty('--timer-keyboard-inset',inset+'px');
  panel.style.setProperty('--timer-available-height',Math.max(100,vv.height-14)+'px');
 }
 window.visualViewport?.addEventListener('resize',keyboardSpace);window.visualViewport?.addEventListener('scroll',keyboardSpace);
 panel.addEventListener('focusin',()=>requestAnimationFrame(keyboardSpace));panel.addEventListener('focusout',()=>requestAnimationFrame(keyboardSpace));
 const update=()=>{
  apply.disabled=duration<1;apply.setAttribute('aria-label',(state().active?'Перезапустить':'Запустить')+' таймер на '+duration+' мин');
  apply.querySelector('span').textContent=state().active?'Перезапустить':'Запустить';stopButton.hidden=!state().active;
  for(const p of presets)p.setAttribute('aria-pressed',String(+p.dataset.timerPreset===duration))
 };
 const fromReels=()=>{
  const h=hours.get();minutes.setLimit(h===24?0:59);duration=clampDuration(h*60+minutes.get());update()
 };
 const hours=createReel(panel.querySelector('#timer-hours-reel'),{unit:'ч',label:'Часы',max:24,onChange:fromReels});
 const minutes=createReel(panel.querySelector('#timer-minutes-reel'),{unit:'мин',label:'Минуты',max:59,onChange:fromReels});
 function choose(n,animate=false){duration=clampDuration(n);hours.set(Math.floor(duration/60),{animate});minutes.setLimit(duration===1440?0:59);minutes.set(duration%60,{animate});update()}
 for(const p of presets)p.onclick=()=>{hours.cancel();minutes.cancel();choose(+p.dataset.timerPreset,true)};
 apply.onclick=()=>{hours.finish();minutes.finish();fromReels();if(duration>0&&start(duration)){showing=false;close()}};
 stopButton.onclick=()=>{stop();showing=false;close()};
 function show(){showing=true;const s=state();choose(s.active&&s.minutes?s.minutes:duration||30);requestAnimationFrame(()=>{if(showing){hours.align();minutes.align()}})}
 function hide(){showing=false;hours.cancel();minutes.cancel();keyboardSpace()}
 function refresh(){if(showing)update()}
 return {show,hide,refresh}
}
