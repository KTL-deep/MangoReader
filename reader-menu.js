/** Compact reading chrome. No library/sync settings or stored book data here. */
export function attachReadingMenu({prefs,book,index,go,columns,scrolling,spreadAvailable,format,annotations,savePrefs,timerOpened,timerClosed,pdfTocOpened,pdfTocClosed}){
 const $=id=>document.getElementById(id);
 const panels=['reader-menu','tools','reader-toc','finder','reader-timer'];
 let current=null,adjust=null,brightnessEpoch=0,brightnessTail=Promise.resolve(),brightnessFrame=0,drag=null,dragAnimation=null;
 const nativeAndroid=!!window.__TAURI_INTERNALS__&&/Android/i.test(navigator.userAgent);
 let nativeBrightness=nativeAndroid;
 function refresh(){
  const p=$('paper').value;for(const b of document.querySelectorAll('[data-reader-paper]'))b.setAttribute('aria-pressed',String(b.dataset.readerPaper===p));
  const size=$('size');$('size-down').disabled=size.disabled||+size.value<=+size.min;$('size-up').disabled=size.disabled||+size.value>=+size.max;
  $('margin-summary').textContent=$('margin').value+'%';$('line-summary').textContent=Number($('line').value).toFixed(1).replace('.',',')+'×';
  const b=prefs.brightness==null?null:Math.max(nativeBrightness?5:30,Math.min(100,Math.round(Number(prefs.brightness)||100)));
  $('brightness-summary').textContent=$('brightness-value').textContent=b==null?'Авто':b+'%';
  $('brightness-auto').setAttribute('aria-pressed',String(b==null));$('brightness').value=b??(nativeBrightness?65:100);
  $('brightness-label').textContent=nativeBrightness?'Яркость экрана':'Яркость страницы';
  $('brightness').setAttribute('aria-label',$('brightness-label').textContent);$('brightness').setAttribute('aria-valuetext',b==null?'Авто':b+'%');
  const pdf=!!book()?.pdf,comic=String(format()).toLowerCase()==='cbz',canSpread=!!book()&&spreadAvailable()&&!scrolling();
  $('reading-mode').hidden=false;$('reader-spread').hidden=!canSpread;
  $('spreadpref').disabled=!canSpread;
  document.querySelector('.reader-type-row').hidden=pdf||comic;
  $('reader-paper-caption').hidden=pdf;document.querySelector('.reader-themes').hidden=pdf;
  for(const b of document.querySelectorAll('[data-reader-flow]'))b.setAttribute('aria-pressed',String(b.dataset.readerFlow===(scrolling()?'scroll':'page')));
  for(const b of document.querySelectorAll('[data-reader-spread]'))b.setAttribute('aria-pressed',String(b.dataset.readerSpread===($('spreadpref').value||'auto')));
  const adjustments=document.querySelector('.reader-adjustments');
  for(const a of document.querySelectorAll('[data-reader-adjust]')){
   const disabled=(pdf&&a.dataset.readerAdjust!=='brightness')||(comic&&a.dataset.readerAdjust==='line');a.hidden=disabled;a.disabled=disabled;
  }
  adjustments.dataset.count=pdf?'1':comic?'2':'3';
  if(adjust&&document.querySelector('[data-reader-adjust="'+adjust+'"]').disabled)setAdjust(null);
 }
 function setAdjust(which){
  adjust=which;
  for(const k of ['margin','line','brightness']){
   $('adjust-'+k).hidden=k!==which;
   document.querySelector('[data-reader-adjust="'+k+'"]').setAttribute('aria-expanded',String(k===which))
  }
 }
 function drawTOC(){
  const list=$('toc-list');list.replaceChildren();list.hidden=!!book()?.pdf;
  if(book()?.pdf){pdfTocOpened?.();return}let active;
  for(const option of $('section').options){
   const b=document.createElement('button');b.type='button';b.textContent=option.textContent;b.dataset.chapter=option.value;
   if(+option.value===index()){b.setAttribute('aria-current','location');active=b}
   b.onclick=()=>void go(+option.value);list.append(b)
  }
  requestAnimationFrame(()=>active?.scrollIntoView({block:'nearest'}))
 }
 function resetDrag(){
  dragAnimation?.cancel();dragAnimation=null;if(drag?.panel){drag.panel.style.removeProperty('transform');drag.panel.style.removeProperty('animation');drag.panel.style.removeProperty('will-change')}drag=null;
 }
 function show(which,{focus=false}={}){
  if(!book())return;if(current==='reader-toc'&&which!=='reader-toc')pdfTocClosed?.();if(current==='reader-timer'&&which!=='reader-timer')timerClosed?.();resetDrag();for(const id of panels)$(id).style.removeProperty('animation');
  current=panels.includes(which)?which:'reader-menu';getSelection()?.removeAllRanges();$('capture').hidden=true;
  document.body.classList.add('chrome-open');
  $('reader-menu-toggle').setAttribute('aria-expanded','true');
  $('reader-menu-toggle').setAttribute('aria-controls',current);$('reader-shade').hidden=current!=='tools'&&current!=='reader-timer';
  for(const p of panels)$(p).hidden=p!==current;
  if(current==='tools'){setAdjust(null);refresh()}
  if(current==='reader-toc')drawTOC();if(current==='reader-timer')timerOpened?.();
  if(current==='finder')$('query').focus({preventScroll:true});else if(current==='reader-timer'&&focus)$('timer-hours-reel').querySelector('.timer-wheel').focus({preventScroll:true});else if(focus){const target=[...$(current).querySelectorAll('button:not(:disabled)')].find(x=>x.getClientRects().length&&getComputedStyle(x).visibility==='visible');target?.focus({preventScroll:true})}
 }
 function close(){
  if(current==='reader-toc')pdfTocClosed?.();if(current==='reader-timer')timerClosed?.();resetDrag();const panelFocus=document.activeElement?.closest?.('.reader-ui-panel');current=null;document.body.classList.remove('chrome-open');$('reader-menu-toggle').setAttribute('aria-expanded','false');$('reader-menu-toggle').setAttribute('aria-controls','reader-menu');
  $('reader-shade').hidden=true;for(const p of panels)$(p).hidden=true;
  setAdjust(null);
  if(panelFocus)$('page').focus({preventScroll:true});
 }
 function closeAnimated(){
  if(!current)return;const id=current,panel=$(id);resetDrag();
  if(!panel.animate||matchMedia('(prefers-reduced-motion: reduce)').matches){close();return}
  const mobile=document.documentElement.dataset.readerPlatform==='mobile';
  const anim=panel.animate(mobile?[{transform:'translateY(0)'},{transform:'translateY('+(panel.offsetHeight+24)+'px)'}]:[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-7px)'}],{duration:mobile?180:130,easing:'cubic-bezier(.27,.75,.35,1)',fill:'forwards'});
  dragAnimation=anim;anim.finished.then(()=>{if(current===id&&dragAnimation===anim)close()},()=>{})
 }
 function toggle(e){current?close():show('reader-menu',{focus:e?.detail===0})}
 const on=(id,fn)=>$(id).onclick=fn;
 on('reader-menu-toggle',toggle);on('toc-open',e=>show('reader-toc',{focus:e.detail===0}));on('aa',e=>show('tools',{focus:e.detail===0}));on('find',()=>show('finder'));on('reader-timer-open',e=>show('reader-timer',{focus:e.detail===0}));on('annotations-open',()=>{close();annotations()});
 for(const b of document.querySelectorAll('[data-reader-paper]'))b.onclick=()=>{$('paper').value=b.dataset.readerPaper;$('paper').dispatchEvent(new Event('change',{bubbles:true}));refresh()};
 for(const [id,delta] of [['size-down',-1],['size-up',1]])on(id,()=>{const s=$('size');if(s.disabled)return;s.value=String(Math.max(+s.min,Math.min(+s.max,+s.value+delta)));s.dispatchEvent(new Event('input',{bubbles:true}));refresh()});
 for(const b of document.querySelectorAll('[data-reader-adjust]'))b.onclick=()=>setAdjust(adjust===b.dataset.readerAdjust?null:b.dataset.readerAdjust);
 for(const b of document.querySelectorAll('[data-reader-flow]'))b.onclick=()=>{const s=$('flow');if(!s.disabled&&s.value!==b.dataset.readerFlow){s.value=b.dataset.readerFlow;s.dispatchEvent(new Event('change',{bubbles:true}))}};
 for(const b of document.querySelectorAll('[data-reader-spread]'))b.onclick=()=>{const s=$('spreadpref');if(!s.disabled&&s.value!==b.dataset.readerSpread){s.value=b.dataset.readerSpread;s.dispatchEvent(new Event('change',{bubbles:true}));refresh()}};
 // Native pointer capture, a generous hit target, and panel motion that
 // follows the finger. A short pull springs back; a deliberate pull dismisses.
 for(const h of document.querySelectorAll('.reader-drag')){
  const panel=h.closest('.reader-ui-panel'),reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish=(e,cancelled=false)=>{
   const d=drag;if(!d||d.pointer!==e.pointerId||d.panel!==panel||d.finishing)return;
   d.finishing=true;const distance=d.distance,elapsed=Math.max(16,performance.now()-d.at);
   const dismiss=!cancelled&&(distance>=64||(distance>=31&&distance/elapsed>.65));
   const settle=()=>{resetDrag();panel.style.animation='none'};
   if(reduced()||!panel.animate){dismiss?close():settle();return}
   const destination=dismiss?Math.max(panel.offsetHeight+24,distance+80):0;
   const anim=panel.animate([{transform:'translateY('+distance+'px)'},{transform:'translateY('+destination+'px)'}],{duration:dismiss?160:185,easing:dismiss?'cubic-bezier(.27,.75,.35,1)':'cubic-bezier(.2,.8,.25,1)',fill:'forwards'});
   dragAnimation=anim;
   anim.finished.then(()=>{if(drag!==d)return;dismiss?close():settle()},()=>{})
  };
  h.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||current!==panel.id)return;resetDrag();
   drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,at:performance.now(),distance:0,panel,finishing:false};
   panel.style.animation='none';panel.style.willChange='transform';h.setPointerCapture?.(e.pointerId)
  });
  h.addEventListener('pointermove',e=>{const d=drag;if(!d||d.pointer!==e.pointerId||d.panel!==panel||d.finishing)return;
   const dy=e.clientY-d.y,dx=e.clientX-d.x;if(Math.abs(dx)>Math.max(14,Math.abs(dy)*1.5))return;
   d.distance=Math.max(0,dy);panel.style.transform='translateY('+d.distance+'px)';
  });
  h.addEventListener('pointerup',e=>finish(e));h.addEventListener('pointercancel',e=>finish(e,true));h.addEventListener('lostpointercapture',e=>finish(e,true))
 }
 for(const key of ['size','line','margin','spreadpref','flow','paper'])for(const event of ['change','input'])$(key).addEventListener(event,()=>requestAnimationFrame(refresh));
 function visualBrightness(value){document.body.style.setProperty('--reading-dim',String(value==null?0:1-value/100))}
 function applyBrightness(open=!!book()){
  const epoch=++brightnessEpoch,value=open&&prefs.brightness!=null?Math.max(nativeBrightness?5:30,Math.min(100,Math.round(Number(prefs.brightness)||100))):null;
  if(!nativeAndroid){visualBrightness(value);return}
  // Coalesce drag updates and serialize on the native UI thread. A queued
  // open/drag can never win after leaving the reading window.
  cancelAnimationFrame(brightnessFrame);brightnessFrame=requestAnimationFrame(()=>{
   brightnessTail=brightnessTail.catch(()=>{}).then(async()=>{
    if(epoch!==brightnessEpoch)return;
    try{const {invoke}=await import('@tauri-apps/api/core');const ok=await invoke('reader_brightness',{percent:value});if(epoch!==brightnessEpoch)return;
     nativeBrightness=ok===true;$('brightness').min=nativeBrightness?'5':'30';visualBrightness(nativeBrightness?null:value==null?null:Math.max(30,value));
    }catch{if(epoch!==brightnessEpoch)return;nativeBrightness=false;$('brightness').min='30';visualBrightness(value==null?null:Math.max(30,value))}
    refresh()
   })
  });
 }
 $('brightness').min=nativeBrightness?'5':'30';
 $('brightness').oninput=e=>{prefs.brightness=+e.target.value;savePrefs();refresh();applyBrightness()};
 on('brightness-auto',()=>{prefs.brightness=null;savePrefs();refresh();applyBrightness()});
 return {show,close,closeAnimated,toggle,refresh,applyBrightness,current:()=>current};
}
