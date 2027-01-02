/** Compact reading chrome. No library/sync settings or stored book data here. */
export function attachReadingMenu({prefs,book,index,go,columns,scrolling,annotations,savePrefs}){
 const $=id=>document.getElementById(id);
 const panels=['reader-menu','tools','reader-toc','finder','reader-timer'];
 let current=null,adjust=null,modeExpanded=false,brightnessEpoch=0,brightnessTail=Promise.resolve(),brightnessFrame=0;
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
  $('mode-summary').textContent=scrolling()?'Прокрутка':'Страницы · '+(columns()===2?'2':'1');
  for(const a of document.querySelectorAll('[data-reader-adjust]'))a.disabled=!!book()?.pdf&&a.dataset.readerAdjust!=='brightness';
  if(book()?.pdf&&adjust&&adjust!=='brightness')setAdjust(null);
 }
 function setAdjust(which){
  adjust=which;
  for(const k of ['margin','line','brightness']){
   $('adjust-'+k).hidden=k!==which;
   document.querySelector('[data-reader-adjust="'+k+'"]').setAttribute('aria-expanded',String(k===which))
  }
 }
 function toggleMode(force){
  modeExpanded=force??!modeExpanded;$('reader-mode-expanded').hidden=!modeExpanded;$('reading-mode').setAttribute('aria-expanded',String(modeExpanded))
 }
 function drawTOC(){
  const list=$('toc-list');list.replaceChildren();let active;
  for(const option of $('section').options){
   const b=document.createElement('button');b.type='button';b.textContent=option.textContent;b.dataset.chapter=option.value;
   if(+option.value===index()){b.setAttribute('aria-current','location');active=b}
   b.onclick=()=>void go(+option.value);list.append(b)
  }
  requestAnimationFrame(()=>active?.scrollIntoView({block:'nearest'}))
 }
 function show(which,{focus=false}={}){
  if(!book())return;
  current=panels.includes(which)?which:'reader-menu';getSelection()?.removeAllRanges();$('capture').hidden=true;
  document.body.classList.add('chrome-open');
  $('reader-menu-toggle').setAttribute('aria-expanded','true');
  $('reader-menu-toggle').setAttribute('aria-controls',current);$('reader-shade').hidden=current!=='tools';
  for(const p of panels)$(p).hidden=p!==current;
  if(current==='tools'){setAdjust(null);toggleMode(false);refresh()}
  if(current==='reader-toc')drawTOC();
  if(current==='finder')$('query').focus({preventScroll:true});else if(focus){const target=[...$(current).querySelectorAll('button:not(:disabled)')].find(x=>x.getClientRects().length&&getComputedStyle(x).visibility==='visible');target?.focus({preventScroll:true})}
 }
 function close(){
  const panelFocus=document.activeElement?.closest?.('.reader-ui-panel');current=null;document.body.classList.remove('chrome-open');$('reader-menu-toggle').setAttribute('aria-expanded','false');$('reader-menu-toggle').setAttribute('aria-controls','reader-menu');
  $('reader-shade').hidden=true;for(const p of panels)$(p).hidden=true;
  setAdjust(null);toggleMode(false);
  if(panelFocus)$('page').focus({preventScroll:true});
 }
 function toggle(e){current?close():show('reader-menu',{focus:e?.detail===0})}
 const on=(id,fn)=>$(id).onclick=fn;
 on('reader-menu-toggle',toggle);on('toc-open',e=>show('reader-toc',{focus:e.detail===0}));on('aa',e=>show('tools',{focus:e.detail===0}));on('find',()=>show('finder'));on('reader-timer-open',e=>show('reader-timer',{focus:e.detail===0}));on('annotations-open',()=>{close();annotations()});
 for(const b of document.querySelectorAll('[data-reader-paper]'))b.onclick=()=>{$('paper').value=b.dataset.readerPaper;$('paper').dispatchEvent(new Event('change',{bubbles:true}));refresh()};
 for(const [id,delta] of [['size-down',-1],['size-up',1]])on(id,()=>{const s=$('size');if(s.disabled)return;s.value=String(Math.max(+s.min,Math.min(+s.max,+s.value+delta)));s.dispatchEvent(new Event('input',{bubbles:true}));refresh()});
 for(const b of document.querySelectorAll('[data-reader-adjust]'))b.onclick=()=>setAdjust(adjust===b.dataset.readerAdjust?null:b.dataset.readerAdjust);
 on('reading-mode',()=>toggleMode());
 // The small handle also supports an intentional downward swipe.
 for(const h of document.querySelectorAll('.reader-drag')){
  let at=null;
  h.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;at={pointer:e.pointerId,x:e.clientX,y:e.clientY};h.setPointerCapture?.(e.pointerId)});
  h.addEventListener('pointerup',e=>{if(at?.pointer===e.pointerId&&e.clientY-at.y>38&&e.clientY-at.y>Math.abs(e.clientX-at.x)*1.5)close();at=null});
  h.addEventListener('pointercancel',()=>{at=null});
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
 return {show,close,toggle,refresh,applyBrightness,current:()=>current};
}
