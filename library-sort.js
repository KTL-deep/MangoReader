// Shelf presentation only. The order never changes selected source, filters or sync metadata.
export const shelfSortOptions={
 title:{label:'Название',direction:'asc',asc:'А → Я',desc:'Я → А'},
 author:{label:'Автор',direction:'asc',asc:'А → Я',desc:'Я → А'},
 addedAt:{label:'Дата добавления',direction:'desc',asc:'Сначала старые',desc:'Сначала новые'},
 lastRead:{label:'Последнее чтение',direction:'desc',asc:'Сначала давние',desc:'Сначала недавние'},
 readPct:{label:'Прогресс',direction:'desc',asc:'От меньшего',desc:'От большего'}
};
const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'}),idCompare=(a,b)=>a<b?-1:a>b?1:0;
const text=v=>typeof v==='string'?v.normalize('NFC').trim():'';
function value(m,field){
 if(field==='title'||field==='author')return text(m[field])||null;
 let v=m[field];if(field==='readPct')return Number.isFinite(v)?Math.min(100,Math.max(0,v)):0;
 return Number.isSafeInteger(v)&&v>0?v:null;
}
export function normalizeShelfSort(v){
 let field=v&&Object.hasOwn(shelfSortOptions,v.field)?v.field:'title';
 return {field,direction:v?.direction==='desc'?'desc':v?.direction==='asc'?'asc':shelfSortOptions[field].direction};
}
function compareValue(a,b,direction){
 // Unknown historical addition/reading dates and missing authors are always last.
 if(a==null||b==null)return a==null?(b==null?0:1):-1;
 return (typeof a==='number'&&typeof b==='number'?a-b:collator.compare(a,b))*(direction==='desc'?-1:1);
}
export function sortedShelf(books,selection){
 let {field,direction}=normalizeShelfSort(selection);
 return [...books].sort((a,b)=>compareValue(value(a,field),value(b,field),direction)||compareValue(value(a,'title'),value(b,'title'),'asc')||compareValue(value(a,'author'),value(b,'author'),'asc')||idCompare(String(a.id),String(b.id)));
}
export function setupShelfSort({button,dialog,onchange,storage=localStorage}){
 let state;try{state=normalizeShelfSort(JSON.parse(storage.getItem('reader-shelf-sort-v1')||'null'))}catch{state=normalizeShelfSort(null)}
 const choices=dialog.querySelector('.sort-options'),asc=dialog.querySelector('[data-dir=asc]'),desc=dialog.querySelector('[data-dir=desc]'),hint=dialog.querySelector('.sort-hint');
 const optionNodes=new Map();
 function redrawn(){let opt=shelfSortOptions[state.field];button.title='Сортировка: '+opt.label+', '+opt[state.direction];button.setAttribute('aria-label',button.title);
  for(const [f,n] of optionNodes){let selected=f===state.field;n.setAttribute('aria-pressed',String(selected));n.querySelector('.sort-check').textContent=selected?'✓':''}
  for(const n of [asc,desc]){n.textContent=opt[n.dataset.dir];n.setAttribute('aria-pressed',String(n.dataset.dir===state.direction))}
  hint.hidden=state.field!=='addedAt';button.dataset.direction=state.direction;
 }
 function choose(next){state=normalizeShelfSort(next);try{storage.setItem('reader-shelf-sort-v1',JSON.stringify(state))}catch{}redrawn();onchange?.()}
 for(const [field,opt] of Object.entries(shelfSortOptions)){let n=document.createElement('button');n.type='button';n.dataset.field=field;let label=document.createElement('span');label.textContent=opt.label;let check=document.createElement('span');check.className='sort-check';check.setAttribute('aria-hidden','true');n.append(label,check);n.onclick=()=>choose({field,direction:field===state.field?state.direction:opt.direction});optionNodes.set(field,n);choices.append(n)}
 asc.onclick=desc.onclick=e=>choose({...state,direction:e.currentTarget.dataset.dir});
 button.onclick=()=>{let r=button.getBoundingClientRect();dialog.style.setProperty('--sort-top',Math.max(12,r.bottom+6)+'px');dialog.style.setProperty('--sort-left',Math.max(12,Math.min(innerWidth-300-12,r.right-300))+'px');redrawn();dialog.showModal();dialog.focus({preventScroll:true})};
 dialog.querySelector('.sort-close').onclick=()=>dialog.close();
 dialog.addEventListener('click',e=>{if(e.target===dialog){let r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
 dialog.addEventListener('close',()=>button.focus({preventScroll:true}));
 redrawn();return {sort:books=>sortedShelf(books,state),get state(){return {...state}}}
}
