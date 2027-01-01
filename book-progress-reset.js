import {bumpPosition} from './sync-merge.js';
import {sourceVisible} from './local-library.js';
import './book-card-0119.css';

// Keep the book lifecycle, annotations, collection, status, history and file intact.
// A zero position is an explicit new revision, not a local deletion or an empty sync.
export function resetPosition(record){
 Object.assign(record,{idx:0,y:0,anchor:null,dy:0,readPct:0,leaf:null});
 return bumpPosition(record);
}

export function attachBookProgressReset({getTarget,isCurrent,changed,refresh,report}){
 const card=document.getElementById('bookinfo');
 if(!card||card.querySelector('#resetprogress'))return;
 const button=(id,label)=>{const b=document.createElement('button');b.type='button';b.id=id;b.textContent=label;return b};
 const reset=button('resetprogress','Сбросить прогресс чтения');
 const secondary=document.createElement('div');secondary.className='card-secondary';
 const footer=card.querySelector('.row');footer.before(secondary);
 secondary.append(reset,card.querySelector('#deletebook'));
 const dialog=document.createElement('dialog');dialog.id='resetprogressconfirm';
 dialog.setAttribute('aria-labelledby','resetprogress-title');
 const h=document.createElement('h2');h.id='resetprogress-title';h.textContent='Сбросить прогресс чтения?';
 const detail=document.createElement('p');detail.id='resetprogress-description';dialog.setAttribute('aria-describedby',detail.id);
 const row=document.createElement('div');row.className='row';
 const cancel=button('cancelresetprogress','Отмена'),confirm=button('confirmresetprogress','Сбросить');
 cancel.autofocus=true;row.append(cancel,confirm);dialog.append(h,detail,row);
 document.body.append(dialog);
 let target,busy=false;
 const valid=t=>t&&isCurrent(t.binding)&&getTarget()?.id===t.id;
 reset.onclick=()=>{const t=getTarget();if(!valid(t)||busy)return;target=t;
  detail.textContent='«'+t.title+'» откроется с начала. Цитаты, комментарии и закладки сохранятся.';
  dialog.showModal();cancel.focus({preventScroll:true});
 };
 cancel.onclick=()=>{if(!busy)dialog.close()};
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 dialog.addEventListener('close',()=>{if(!busy)target=null});
 confirm.onclick=async()=>{
  const t=target;if(!valid(t)||busy){if(!busy)dialog.close();return}
  busy=true;confirm.disabled=cancel.disabled=true;
  try{
   const updated=await t.binding.store.patch(t.id,m=>valid(t)&&sourceVisible(m,t.binding.scope)?resetPosition(m):undefined);
   if(!updated||!valid(t)){if(dialog.open)dialog.close();return}
   changed(t.id);if(dialog.open)dialog.close();if(card.open)card.close();await refresh();
  }catch(e){if(dialog.open)dialog.close();report('Не удалось сбросить прогресс: '+(e?.message||String(e)))}
  finally{busy=false;target=null;confirm.disabled=cancel.disabled=false}
 };
}
