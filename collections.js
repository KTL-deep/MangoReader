// Collection suggestions are derived from visible books, never a second registry.
export const collectionKey=value=>String(value??'').normalize('NFC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru');
const clean=value=>String(value??'').normalize('NFC').trim().slice(0,100);
const collator=new Intl.Collator('ru',{sensitivity:'base',numeric:true});
const order=(a,b)=>collator.compare(a,b)||(a<b?-1:a>b?1:0);
export function collectionNames(books){
 const groups=new Map();
 for(const book of books){
  const name=clean(book?.collection),key=collectionKey(name);if(!key)continue;
  if(!groups.has(key))groups.set(key,new Map());
  const variants=groups.get(key);variants.set(name,(variants.get(name)||0)+1)
 }
 // Prefer the most-used existing spelling; ties have deterministic order.
 // No book is modified when old case/space variants are displayed together.
 return [...groups.values()].map(variants=>[...variants].sort((a,b)=>b[1]-a[1]||order(a[0],b[0]))[0][0]).sort(order)
}
export function resolveCollection(value,names){
 const name=clean(value),key=collectionKey(name);
 return names.find(x=>collectionKey(x)===key)??name
}
export function matchingCollections(value,names){
 const q=collectionKey(value);
 return names.filter(n=>collectionKey(n).includes(q)).sort((a,b)=>Number(!collectionKey(a).startsWith(q))-Number(!collectionKey(b).startsWith(q))||order(a,b))
}
export function attachCollectionSuggestions({input,list,dialog}){
 let names=[],items=[],active=-1;
 function hide(){list.hidden=true;list.replaceChildren();active=-1;items=[];input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant')}
 function highlight(i){
  if(!items.length)return;
  active=(i+items.length)%items.length;
  for(let n=0;n<items.length;n++)list.children[n].setAttribute('aria-selected',String(n===active));
  const option=list.children[active];input.setAttribute('aria-activedescendant',option.id);option.scrollIntoView({block:'nearest'})
 }
 function choose(i){if(i<0||i>=items.length)return;input.value=items[i];hide();input.focus({preventScroll:true})}
 function show(){
  if(!dialog.open){hide();return}
  items=matchingCollections(input.value,names);active=-1;input.removeAttribute('aria-activedescendant');list.replaceChildren();
  if(!items.length){hide();return}
  items.forEach((name,i)=>{
   const option=document.createElement('button');option.type='button';option.tabIndex=-1;option.id='collection-option-'+i;
   option.setAttribute('role','option');option.setAttribute('aria-selected','false');option.textContent=name;option.title=name;
   option.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')e.preventDefault()});
   option.addEventListener('click',()=>choose(i));list.append(option)
  });
  list.hidden=false;input.setAttribute('aria-expanded','true')
 }
 input.addEventListener('input',show);input.addEventListener('click',show);
 input.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   if(list.hidden)show();if(!items.length)return;
   e.preventDefault();e.stopPropagation();highlight(active===-1?(e.key==='ArrowDown'?0:items.length-1):active+(e.key==='ArrowDown'?1:-1))
  }else if(e.key==='Enter'&&!list.hidden&&active!==-1){e.preventDefault();e.stopPropagation();choose(active)}
  else if(e.key==='Escape'&&!list.hidden){e.preventDefault();e.stopPropagation();hide()}
  else if(e.key==='Tab')hide()
 });
 // The list is inline and changes dialog height. Dismiss after a click,
 // never on pointerdown/focus: otherwise a Save/Cancel button can move
 // out from beneath the finger before its click is dispatched.
 document.addEventListener('click',e=>{if(!list.hidden&&e.target!==input&&!list.contains(e.target))hide()});
 dialog.addEventListener('close',()=>{names=[];hide()});
 return {setBooks(books){names=collectionNames(books);hide()},hide}
}
