// Launch-only, manual-consent updater. Network/publisher/asset verification and
// OS installer handoff are exclusively native; this UI never opens server URLs.
import {invoke} from '@tauri-apps/api/core';
import pkg from './package.json';
const currentVersion=pkg.version;
const parseVersion=s=>typeof s==='string'&&/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(s)?s.split('.').map(Number):null;
export function isNewStableVersion(candidate,current=currentVersion){
 const a=parseVersion(candidate),b=parseVersion(current);if(!a||!b)return false;
 for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i]}return false
}
function candidateFrom(value){
 if(!value||!isNewStableVersion(value.version))return null;
 let notes=Array.isArray(value.notes)?value.notes:typeof value.notes==='string'?value.notes.split(/\r?\n/):[];
 notes=notes.filter(x=>typeof x==='string').slice(0,40).map(x=>x.trim().slice(0,2000)).filter(Boolean);
 return {version:value.version,notes,publishedAt:typeof value.publishedAt==='string'?value.publishedAt.slice(0,70):''}
}
function safeDetail(error){return String(error?.message||error||'Не удалось выполнить обновление.').replace(/https?:\/\/[^\s]+/gi,'[адрес скрыт]').slice(0,300)}
export function attachReaderUpdater({canShow=()=>true,beforeInstall=async()=>()=>{},native=()=>!!window.__TAURI_INTERNALS__,request=invoke,delay=5000}={}){
 const panel=document.createElement('dialog');panel.id='reader-update';panel.tabIndex=-1;panel.style.outline='none';panel.setAttribute('aria-labelledby','reader-update-title');
 panel.innerHTML='<div class="update-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3"/></svg></div><h2 id="reader-update-title">Доступно обновление</h2><div class="update-version-line"><span id="reader-update-version"></span><span>Новая версия Mango Reader</span></div><section class="update-changelog"><div class="update-changelog-heading"><strong>Что нового</strong><button id="reader-update-more" type="button" aria-expanded="false" aria-controls="reader-update-notes" hidden>Подробнее <span aria-hidden="true">⌄</span></button></div><ul id="reader-update-notes"></ul></section><div id="reader-update-progress" hidden><progress aria-label="Подготовка обновления"></progress></div><p id="reader-update-status" role="status" aria-live="polite" hidden></p><div class="update-actions"><button id="reader-update-later" type="button">Позже</button><button id="reader-update-apply" type="button">Обновить</button></div>';
 document.body.append(panel);
 const $=id=>panel.querySelector('#reader-update-'+id),primary=$('apply'),later=$('later'),feedback=$('status'),progress=$('progress');
 let started=false,checked=false,checking=false,retryOnline=false,release=null,showTimer=0,launchTimer=0,expanded=false,state='idle',busy=false,cancelRequested=false,nativeInFlight=false,closed=false;
 function updateStatus(text,kind='idle'){feedback.hidden=!text;feedback.textContent=text;panel.dataset.state=kind}
 function renderNotes(){const lines=release?.notes||[];const items=lines.length?lines:['Доступна новая стабильная версия.'];$('notes').replaceChildren();for(const line of expanded?items:items.slice(0,3)){const li=document.createElement('li');li.textContent=line;$('notes').append(li)}
  $('notes').classList.toggle('compact',!expanded);$('more').hidden=!(items.length>3||items.some(x=>x.length>85));$('more').ariaExpanded=String(expanded);$('more').firstChild.textContent=expanded?'Свернуть ':'Подробнее '
 }
 function show(){if(closed||!release||panel.open)return;if(document.hidden||!canShow()||document.querySelector('dialog[open]')){showTimer=setTimeout(show,400);return}
  $('version').textContent='v'+release.version;renderNotes();panel.showModal();panel.focus({preventScroll:true})
 }
 function dismiss(){if(busy)return;closed=true;clearTimeout(showTimer);panel.close()}
 function controls(){
  progress.hidden=!busy;primary.disabled=busy;later.disabled=busy&&cancelRequested;
  primary.textContent=state==='permission'?'Разрешить установку':state==='error'?'Повторить':state==='handoff'?'Готово':'Обновить';
  later.textContent=busy?'Отмена':state==='handoff'?'Закрыть':'Позже';later.hidden=state==='handoff';
 }
 async function cancel(){if(!busy){dismiss();return}if(cancelRequested)return;cancelRequested=true;controls();updateStatus('Отменяем загрузку…','cancelling');
  try{if(nativeInFlight)await request('reader_update_cancel')}catch{updateStatus('Не удалось отменить немедленно. Дождитесь окончания операции.','cancelling')}
 }
 function back(){if(panel.open){void cancel();return true}return false}
 async function update(){
  if(!release||busy)return;if(state==='handoff'){dismiss();return}
  if(state==='permission'){
   busy=true;cancelRequested=true;controls();updateStatus('Открываем системные настройки…','permission');
   try{await request('reader_update_open_install_settings');state='error';updateStatus('После разрешения установки нажмите «Повторить».','permission')}
   catch(e){state='permission';updateStatus('Не удалось открыть системные настройки: '+safeDetail(e),'error')}
   finally{busy=false;cancelRequested=false;controls()}return
  }
  busy=true;state='busy';cancelRequested=false;controls();updateStatus('Сохраняем изменения…','preparing');
  let unlock=()=>{};
  try{
   unlock=await beforeInstall();
   // User may cancel before native install/download was invoked. Do not start it.
   if(cancelRequested){state='idle';updateStatus('Обновление отменено.','idle');return}
   updateStatus('Скачиваем и проверяем обновление…','downloading');
   nativeInFlight=true;const result=await request('reader_update_download_install',{version:release.version});
   if(result?.status==='cancelled'){state='idle';updateStatus('Обновление отменено.','idle')}
   else if(result?.status==='permission-required'){state='permission';updateStatus('Android требует разрешение на установку приложений из этого источника.','permission')}
   else if(result?.status==='installer-opened'){state='handoff';updateStatus('Проверенное обновление передано установщику Android. Подтвердите установку в системном окне.','success')}
   else if(result?.status==='downloaded'){state='handoff';updateStatus('Проверенное обновление скачано. Откройте показанный файл после закрытия этой версии программы.','success')}
   else throw Error('Установщик не подтвердил подготовку файла. Повторите попытку.')
  }catch(e){if(cancelRequested){state='idle';updateStatus('Обновление отменено.','idle')}else {state='error';updateStatus('Не удалось обновить приложение. '+safeDetail(e),'error')}}
  finally{nativeInFlight=false;try{unlock?.()}catch{}busy=false;cancelRequested=false;controls()}
 }
 async function check(){
  if(closed||checked||checking||!native())return;checking=true;
  try {const value=await request('reader_update_check');checked=true;release=candidateFrom(value);if(release)show()}
  catch{retryOnline=true} // No launch-blocking warning when offline or server verifies nothing.
  finally{checking=false}
 }
 $('more').onclick=()=>{expanded=!expanded;renderNotes()};
 later.onclick=()=>void cancel();primary.onclick=()=>void update();
 panel.addEventListener('cancel',e=>{e.preventDefault();back()});
 panel.addEventListener('close',()=>{if(!busy){closed=true;clearTimeout(showTimer)}});
 window.addEventListener('online',()=>{if(started&&retryOnline&&!checking&&!checked&&!closed){retryOnline=false;void check()}});
 function start(){if(started||!native())return;started=true;launchTimer=setTimeout(()=>void check(),delay)}
 window.addEventListener('pagehide',()=>{clearTimeout(launchTimer);clearTimeout(showTimer)},{once:true});
 return {start,back}
}
