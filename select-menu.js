/** Accessible app-owned selections, with the original select retaining form semantics.
 * OS file/permission dialogs are deliberately unaffected.
 */
export function installSelectMenus(){
 const modal=document.createElement('dialog');modal.id='select-menu';modal.setAttribute('aria-labelledby','select-menu-title');
 const title=document.createElement('h2');title.id='select-menu-title';
 const list=document.createElement('div');list.className='select-options';list.setAttribute('role','listbox');list.setAttribute('aria-labelledby',title.id);
 modal.append(title,list);document.body.append(modal);
 let active=null,prevFocus=null;const controls=[];
 const labelOf=s=>s.getAttribute('aria-label')||s.closest('label')?.textContent?.split(s.options[0]?.textContent||'\u0000')[0].trim()||'Выберите вариант';
 function sync(c){let s=c.select,o=s.selectedOptions[0];let t=o?.textContent.trim()||'—';if(c.text.textContent!==t)c.text.textContent=t;c.trigger.disabled=s.disabled;c.trigger.title=t;c.trigger.setAttribute('aria-label',c.label+': '+t)}
 function syncAll(){for(const c of controls)sync(c)}
 function closeMenu(){if(modal.open)modal.close()}
 function choose(c,i){if(c.select.options[i]?.disabled)return;c.select.selectedIndex=i;sync(c);closeMenu();c.select.dispatchEvent(new Event('input',{bubbles:true}));c.select.dispatchEvent(new Event('change',{bubbles:true}));syncAll()}
 function openMenu(c){
  if(c.select.disabled)return;active=c;prevFocus=c.trigger;sync(c);title.textContent=c.label;list.replaceChildren();
  [...c.select.options].forEach((o,i)=>{let b=document.createElement('button');b.type='button';b.className='select-choice';b.dataset.index=i;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===c.select.selectedIndex));b.disabled=o.disabled;let name=document.createElement('span');name.textContent=o.textContent.trim();let ck=document.createElement('span');ck.className='choice-mark';ck.textContent=i===c.select.selectedIndex?'✓':'';ck.setAttribute('aria-hidden','true');b.append(name,ck);b.onclick=()=>choose(c,i);list.append(b)});
  c.trigger.setAttribute('aria-expanded','true');modal.showModal();
  const r=c.trigger.getBoundingClientRect();modal.style.setProperty('--select-left',Math.max(12,Math.min(r.left,innerWidth-Math.min(350,innerWidth-24)-12))+'px');modal.style.setProperty('--select-top',Math.max(12,Math.min(r.bottom+6,innerHeight-modal.offsetHeight-12))+'px');
  let chosen=list.querySelector('[aria-selected="true"]:not(:disabled)')||list.querySelector('button:not(:disabled)');chosen?.focus({preventScroll:true});chosen?.scrollIntoView({block:'nearest'});
 }
 for(const s of document.querySelectorAll('select')){
  const label=labelOf(s),shell=document.createElement('span');shell.className='select-shell';shell.dataset.select=s.id;
  const trigger=document.createElement('button');trigger.type='button';trigger.className='select-trigger';trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
  const text=document.createElement('span');text.className='select-current';
  const arrow=document.createElement('span');arrow.className='select-chevron';arrow.setAttribute('aria-hidden','true');trigger.append(text,arrow);
  s.before(shell);shell.append(trigger,s);s.classList.add('app-select-native');s.tabIndex=-1;s.setAttribute('aria-hidden','true');
  let c={select:s,trigger,text,label};controls.push(c);sync(c);
  trigger.onclick=e=>{e.preventDefault();e.stopPropagation();openMenu(c)};
  s.addEventListener('pointerdown',e=>e.preventDefault());s.addEventListener('click',e=>e.preventDefault());
  s.addEventListener('change',()=>sync(c));s.addEventListener('input',()=>sync(c));new MutationObserver(()=>sync(c)).observe(s,{childList:true,subtree:true,attributes:true,characterData:true});
  if(s.closest('label'))s.closest('label').addEventListener('click',e=>{if(e.target===s.closest('label')&&!e.target.closest('button')){e.preventDefault();e.stopPropagation();openMenu(c)}});
 }
 modal.addEventListener('close',()=>{active?.trigger.setAttribute('aria-expanded','false');let p=prevFocus;active=null;prevFocus=null;if(p?.getClientRects().length)p.focus({preventScroll:true})});
 modal.addEventListener('click',e=>{if(e.target===modal){let r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeMenu()}});
 modal.addEventListener('keydown',e=>{let items=[...list.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Home'||e.key==='End'){e.preventDefault();let next=e.key==='Home'?0:e.key==='End'?items.length-1:e.key==='ArrowDown'?Math.min(items.length-1,i+1):Math.max(0,i-1);items[next]?.focus();}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu()}});
 // Programmatic form assignments do not emit a change event. Refresh their display
 // whenever a relevant panel becomes visible, plus after user interactions.
 const watch=new MutationObserver(()=>queueMicrotask(syncAll));
 for(let el of [document.body,...document.querySelectorAll('dialog,#tools,.headmore,#library,#reader')])watch.observe(el,{attributes:true,attributeFilter:['class','hidden','open']});
 document.addEventListener('click',()=>requestAnimationFrame(syncAll));document.addEventListener('change',()=>requestAnimationFrame(syncAll));
 return {syncAll};
}
