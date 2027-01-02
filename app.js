import {attachQuoteCapture} from './quote-capture.js';
import {createReadingWakeLock} from './reading-wake-lock.js';
import {attachTimerPicker,timerState,startTimer,clearTimer,toggleTimer,countdownText,clockText} from './reader-timer.js';
import {attachReadingMenu} from './reader-menu.js';import './reader-menu.css';
import {attachBookSearch} from './book-search.js';
import {attachBookProgressReset} from './book-progress-reset.js';
import {installShelfPull} from './shelf-pull.js';
import {requestPagination,cancelPagination} from './pagination.js';
import {attachReaderFonts} from './reader-fonts.js';
import {installSelectMenus} from './select-menu.js';
import {attachAutoSync} from './sync-auto.js';
import {attachReaderUpdater} from './reader-update.js';
import {setupShelfSort} from './library-sort.js';
import {matchesReadingFilter,pdfReadingProgress,pdfPositionLeaf,pdfPositionFraction,displayedProgress,makeProgressGeometry,cacheableGeometry,textProgressAt,preciseReadingProgress,progressAnchorKey} from './reading-progress.js';
import {markQuote,reviseQuote,bumpPosition,patchMetadata,toggleBookmark,deleteRecord,restoreRecord,positionToken,positionProjection} from './sync-merge.js';
import {libraryDb,activeLibraryName,profileName,activateLibraryName,localOp,storeForDb,sourceVisible} from './local-library.js';
import {attachCollectionSuggestions,collectionNames,resolveCollection} from './collections.js';
import {setFilter,matches,tagsOf,tagChips,key as tagKey} from './tags.js';import {paintShelf} from './shelf.js';import {preparePdfPages,commitPdfPages,resizePdfPages,disposePdfPages,pdfZoomed,pdfVerticalOverflow,pdfZoomRatio,pdfVisiblePosition,goPdfPage,refreshPdfQuotes,revealPdfQuote} from './pdf-pages.js';import {attachPdfGestures} from './pdf-gestures.js';import {attachPdfNavigation} from './pdf-navigation.js';import './pdf-view.css';import './source-uploads.css';import {capturePdfRects} from './pdf-anchors.js';import '@fontsource/inter/400.css';import '@fontsource/inter/600.css';import {renderRich} from './rich.js';import {readFile} from './books.js';
const $=id=>document.getElementById(id),el=(tag,s)=>Object.assign(document.createElement(tag),{textContent:s}),on=(id,fn)=>$(id).onclick=fn,msg=s=>{$('msg').textContent=s;let el=$('library-msg');if(el){el.textContent=s;el.hidden=!s}};
const readingWake=createReadingWakeLock({native:window.__TAURI_INTERNALS__?async enabled=>{const {invoke}=await import('@tauri-apps/api/core');return invoke('reader_keep_awake',{enabled})}:null,requestScreen:()=>navigator.wakeLock?.request('screen')});
let readerMenu,timerPicker;let openingBook=false,positionIntent=false,autoStartPromise=null,manualPick=null;let db,book,meta,idx=0,gen=0,selected,opening=0,prefs={};try{prefs=JSON.parse(localStorage.getItem('prefs')||'{}')}catch{}
let fontDb,localStore,profileSwitching=false,lastClosedBook=null,readingSession=null,renderedShelfScope,renderedShelfDb,editBinding=null;
const IMPORT_SCOPE_MESSAGE='Дождитесь подключения к выбранной папке Nextcloud. Без синхронизации книги добавляются локально.';
const currentScope=()=>autoSync.sourceScopeKey?.()||null;
function clearShelf(){ $('catalog').replaceChildren();$('continue').replaceChildren();$('continue').hidden=true;$('shelfcount').textContent='0'; }
function currentBinding(b){return !!b&&db===b.db&&localStore===b.store&&currentScope()===b.scope&&!profileSwitching;}
function refreshShelf(){if(!book&&!$('library').hidden&&(!openingBook||readingSession?.scope!==currentScope()))return library()}
async function initializeLibrary(){try{
 fontDb=await libraryDb();const name=await activeLibraryName();db=name===fontDb.name?fontDb:await libraryDb(name);localStore=storeForDb(db);await customFonts.init();await library();autoStartPromise=autoSync.start().catch(()=>{});readerUpdater.start();
}catch(e){msg('Не удалось открыть локальную библиотеку: '+e.message)}}
function op(s,fn,write=false){return localOp(s==='fonts'?fontDb:db,s,fn,write)}
function putBookRecord(m,file){return localStore.put(m,file)}
async function selectLibraryProfile(key,options){
 const name=await profileName(key,options);if(db?.name===name){await activateLibraryName(name);return localStore}
 if(book||leavingReader)throw Error('Закройте книгу перед сменой аккаунта.');
 // Never allow a pending import or a stale card to commit into the new account.
 profileSwitching=true;endReadingSession();opening++;openingBook=false;lastClosedBook=null;editTarget=deleteTarget=editBinding=null;clearShelf();
 try{
  for(const id of ['resetprogressconfirm','bookinfo','deleteconfirm'])if($(id)?.open)$(id).close();
  let next=name===fontDb?.name?fontDb:await libraryDb(name);await activateLibraryName(name);
  db=next;localStore=storeForDb(next);$('search').value='';$('group').value='';for(const chip of document.querySelectorAll('.chips button'))chip.classList.toggle('sel',!chip.dataset.state);
  await library();return localStore
 }finally{profileSwitching=false}
}
const shelfSort=setupShelfSort({button:$('sortbtn'),dialog:$('shelf-sort'),onchange:()=>refreshShelf()});
void initializeLibrary();
async function inspectSourceBook(file,id){
 const b=await readFile(file);try{
  const ext=b.pdf?'pdf':file.name.toLowerCase().endsWith('.fb2.zip')?'fb2.zip':file.name.split('.').pop().toLowerCase();
  return {id,title:b.title||file.name,author:b.author||'',ext,fileName:file.name,restoredAt:0,parts:b.pdf?b.pdf.numPages:b.chap.length,cover:b.cover||null,progressGeometry:cacheableGeometry(makeProgressGeometry(b)),idx:0,y:0,readPct:0,quotes:[],bookmarks:[],syncPositionAt:0,state:'Читаю'}
 }finally{b.dispose?.();if(b.pdf)await b.pdf.destroy()}
}
const autoSync=attachAutoSync({store:{all:()=>localStore.all(),get:id=>localStore.get(id),file:id=>localStore.file(id),put:putBookRecord,add:putBookRecord,addSource:(m,f,scope)=>localStore.addSource(m,f,scope),setSourcePresence:(id,present,scope)=>localStore.setSourcePresence(id,present,scope)},profile:selectLibraryProfile,importSource:inspectSourceBook,reportUpload:msg,scopeForStore:()=>db?.name,refresh:refreshShelf,flushLocal:flushReadingLocally,isActive:id=>!!book&&meta?.id===id});
installShelfPull({enabled:()=>!openingBook&&!profileSwitching&&autoSync.configured(),refresh:()=>autoSync.refreshShelfNow()});
function save(){let m=meta,store=localStore,session=readingSession;if(!m)return Promise.resolve();
 const token=positionToken(m),positionChanged=!!session&&session.positionMark!==token;
 const measurement={key:progressAnchorKey(m),value:preciseReadingProgress(m,book?.progressGeometry)};
 return store.put(m,undefined,{measurement}).then(v=>{
  if(store===localStore){if(positionChanged){if(readingSession===session)session.positionMark=token;autoSync.changed(m.id)}else autoSync.changed()}
  return v
 }).catch(e=>{msg('Не удалось сохранить: '+e.message);throw e})
}
let libraryScroll=0,screenMotion=null;
function animateScreen(el,direction){
 screenMotion?.cancel();screenMotion=null;
 if(matchMedia('(prefers-reduced-motion: reduce)').matches||!el.animate)return;
 const target=el===$('reader')?$('page'):el;
 const animation=target.animate([{opacity:.88,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.2,.65,.3,1)'});
 screenMotion=animation;const clear=()=>{if(screenMotion===animation)screenMotion=null};animation.finished.then(clear,clear);
}
async function library(){void readingWake.set(false);endReadingSession();openingBook=false;positionIntent=false;let returning=!!book,existingScroll=window.scrollY;if(returning)screenMotion?.cancel();let libSeq=++opening;const binding={db,store:localStore,scope:currentScope()};
if(renderedShelfDb!==binding.db||renderedShelfScope!==binding.scope){
 clearShelf();renderedShelfDb=binding.db;renderedShelfScope=binding.scope;
 editTarget=deleteTarget=editBinding=null;for(const id of ['resetprogressconfirm','bookinfo','deleteconfirm'])if($(id)?.open)$(id).close();
 $('group').value='';$('search').value='';for(const chip of document.querySelectorAll('.chips button'))chip.classList.toggle('sel',!chip.dataset.state);
}
$('importbtn').setAttribute('aria-label','Добавить книгу');$('importbtn').title=binding.scope?'Добавить книгу в выбранную папку Nextcloud':'Добавить книгу';
let all=(await binding.store.all()).filter(m=>sourceVisible(m,binding.scope));
// In explicit local mode show real cached/local files, not metadata-only
// account catalog rows retained solely to merge future source imports.
if(!binding.scope){const files=new Set(await binding.store.fileIds());all=all.filter(m=>files.has(m.id))}
if(libSeq!==opening||db!==binding.db||currentScope()!==binding.scope)return;cancelPagination();resetExitBack();gen++;bookSearch.reset(true);readerMenu?.close();readerMenu?.applyBrightness(false);document.body.classList.remove('reading','chrome-open','spread-mode','scroll-mode','two-pages','pdf-reading','pdf-continuous');pdfGestures?.reset();disposePdfPages($('page'));window.speechSynthesis?.cancel();book?.dispose?.();book?.pdf?.destroy();book=meta=null;document.body.classList.remove('focused');$('reader').hidden=true;$('page').replaceChildren();pageRevision++;if(globalThis.CSS?.highlights)CSS.highlights.delete('mango-pdf-quotes');$('capture').hidden=true;$('library').hidden=false;setFilter($('group'),all);let q=$('search').value.toLocaleLowerCase();let state=document.querySelector('.chips .sel')?.dataset.state||'';let filtered=shelfSort.sort(all.filter(x=>matchesReadingFilter(x,state)&&matches(x,$('group').value)&&(x.title+' '+x.author+' '+(x.collection||'')+' '+(x.tags||[]).join(' ')).toLocaleLowerCase().includes(q)));let take=async m=>{if(openingBook||leavingReader||!currentBinding(binding))return;try{
 const latest=await binding.store.get(m.id);if(!currentBinding(binding)||!sourceVisible(latest,binding.scope))return;
 const file=await binding.store.file(m.id);if(!currentBinding(binding)||!sourceVisible(await binding.store.get(m.id),binding.scope)||!currentBinding(binding))return;
 if(!file){msg(binding.scope?'Файл книги ещё не загружен. В настройках синхронизации нажмите «Импорт книг».':'Локальный файл книги недоступен.');return}
 await open(file,latest,binding)
}catch(e){msg(e.message)}};paintShelf({all,filtered,showContinue:state!=='Отложено',open:take,edit:m=>{if(currentBinding(binding))return editInfo(m,binding)}});if(!all.length&&binding.scope)$('catalog').querySelector('.empty').textContent='Добавьте книгу кнопкой «+» или загрузите книги из папки через «Импорт книг».';decoratePending(all,filtered);if(returning){window.scrollTo(0,libraryScroll);animateScreen($('library'),-1)}else window.scrollTo(0,existingScroll)}
function deadlineWait(p,deadline){
 let timer;const left=Math.max(0,deadline-Date.now());if(!left)return Promise.resolve(false);
 return Promise.race([Promise.resolve(p).catch(()=>false),new Promise(r=>{timer=setTimeout(()=>r(false),left)})]).finally(()=>clearTimeout(timer))
}
// The late-position ticket belongs to a single local profile, book opening and
// interaction epoch. Changing any of these invalidates it. A late server
// revision is never allowed to move the reader after user intent.
function sameSession(s){return !!s&&readingSession===s&&s.seq===opening&&s.store===localStore&&s.scope===currentScope()&&!profileSwitching&&!leavingReader}
function endReadingSession(s=readingSession){if(s&&readingSession===s){s.interaction++;s.ticket=null;readingSession=null;autoSync.setReading(false)}}
function markReadingInteraction(){if(readingSession&&!openingBook)readingSession.interaction++}
function ticketCurrent(t){return sameSession(t.session)&&t.session.ticket===t&&t.session.interaction===t.epoch&&(!meta||(meta.id===t.id&&positionToken(meta)===t.baselineToken))}
function deferTicket(t){if(sameSession(t.session)&&t.session.ticket===t)autoSync.deferPosition(t.id)}
const positionFields=['idx','leaf','readPct','positionRev','syncPositionAt','anchor','y','dy','restoredAt','lifeRev'];
function setLivePosition(record,session,ticket,newIndex){
 bookSearch.dismiss();
 for(const key of positionFields){if(Object.hasOwn(record,key))meta[key]=structuredClone(record[key]);else delete meta[key]}
 idx=meta.idx=newIndex;
 if(newIndex!==record.idx){meta.leaf=null;meta.anchor=null;meta.y=0}
 session.positionMark=positionToken(meta);ticket.baselineToken=session.positionMark;
}
async function applyLiveLate(ticket,record){
 if(!ticketCurrent(ticket)){if(meta?.id!==record?.id||positionToken(meta)!==positionToken(record))deferTicket(ticket);return}
 const s=ticket.session;if(s.phase!=='ready'){s.pendingLate={ticket,record};return}
 if(record.deletedAt||!sourceVisible(record,autoSync.sourceScopeKey?.())){
  await library();msg(record.deletedAt?'Книга удалена на другом устройстве.':'Книга больше не находится в выбранной папке Nextcloud.');return
 }
 if(!book||!meta||record.id!==meta.id)return;
 if(positionToken(meta)===positionToken(record))return;
 const max=(book.pdf?book.pdf.numPages:book.chap.length)-1,newIndex=Math.max(0,Math.min(max,Number.isFinite(record.idx)?Math.trunc(record.idx):0));
 // Build the next chapter/PDF spread offscreen first. A pointer/scroll/input
 // after the response but before the asynchronous render completes still wins.
 const prepared=!scrollMode()&&newIndex!==idx?await prepareSpread(newIndex):null;
 if(!ticketCurrent(ticket)){deferTicket(ticket);return}
 if(!scrollMode()&&newIndex!==idx&&!prepared?.valid()){deferTicket(ticket);return}
 setLivePosition(record,s,ticket,newIndex);if(prepared&&!commitSpread(prepared)){deferTicket(ticket);return}
 if(book.pdf){if(pdfScrollMode()){await goPdfPage($('page'),newIndex,pdfPositionFraction(meta))}else $('page').scrollTop=0;applyZoom();adjustCounter()}
 else{if(scrollMode())$('section').value=idx;restoreLeafNow()}
}
function makeTicket(session,id,baselineToken){
 const t={session,id,baselineToken,epoch:session.interaction};session.ticket=t;session.id=id;return t
}
async function receiveLate(ticket,{apply}){
 if(!ticketCurrent(ticket)){deferTicket(ticket);return}
 const originalBaseline=ticket.baselineToken;
 let result;try{result=await apply({guard:()=>ticketCurrent(ticket)&&ticket.baselineToken===originalBaseline,baselineToken:originalBaseline})}catch{deferTicket(ticket);return}
 if(result?.state==='deferred'){deferTicket(ticket);return}
 if(result?.state!=='updated'||!result.record)return;
 // The store may have committed while readFile was still parsing. If the
 // reader has not appeared, its final read will see the committed record.
 if(!ticketCurrent(ticket)){if(meta?.id!==result.record.id||positionToken(meta)!==positionToken(result.record))deferTicket(ticket);return}
 if(ticket.session.phase==='loading'){ticket.session.pendingLate={ticket,record:result.record};return}
 await applyLiveLate(ticket,result.record)
}
async function prioritizedOpen(ticket,deadline){
 const overallDeadline=deadline;
 try{
   // Vault/profile initialization may itself exceed the initial UI budget.
   // Keep the task alive, never beyond the original eight-second window.
   if(autoStartPromise)await deadlineWait(autoStartPromise,overallDeadline);
   if(!ticketCurrent(ticket))return false;
   const remainingOverall=Math.max(0,overallDeadline-Date.now());if(!remainingOverall)return false;
   const waitMs=Math.max(0,deadline-Date.now());
   return await autoSync.beforeOpen(ticket.id,{waitMs,lateMs:remainingOverall,guard:()=>sameSession(ticket.session)&&ticket.session.ticket===ticket,onLate:data=>receiveLate(ticket,data),onRetry:()=>resumeReadingPosition({force:true})})
 }catch{return false}
}
function resumeReadingPosition({force=false,nativeForeground=false}={}){
 const s=readingSession;if(!sameSession(s)||s.phase!=='ready'||openingBook||!meta||(document.hidden&&!nativeForeground))return;
 const now=Date.now();if(!force&&now-(s.lastResume||0)<150)return;s.lastResume=now;
 const t=makeTicket(s,meta.id,positionToken(meta));
 return autoSync.beforeOpen(t.id,{waitMs:0,lateMs:8000,guard:()=>sameSession(t.session)&&t.session.ticket===t,onLate:data=>receiveLate(t,data),onRetry:()=>resumeReadingPosition({force:true})}).catch(()=>{})
}
let gateOwner=null,gateDelay;
function closeOpeningGate(s){
 if(gateOwner!==s)return;gateOwner=null;clearTimeout(gateDelay);$('reader').inert=false;
 if($('opening-position').open)$('opening-position').close();
}
function cancelOpening(){
 const s=gateOwner;if(!s||readingSession!==s)return false;
 closeOpeningGate(s);endReadingSession(s);opening++;openingBook=false;msg('');
 if(s.assigned)void library();return true
}
function startOpeningGate(s){
 gateOwner=s;$('reader').inert=true;
 gateDelay=setTimeout(()=>{if(gateOwner!==s)return;
 $('opening-message').textContent=s.scope||autoSync.configured?.()?'Проверяем место чтения в Nextcloud…':'Открываем книгу…';
 $('opening-position').showModal()
 },120)
}
on('opening-cancel',cancelOpening);$('opening-position').addEventListener('cancel',e=>{e.preventDefault();cancelOpening()});
async function open(f,m,binding){
 if(profileSwitching||openingBook||leavingReader||(binding&&!currentBinding(binding)))return;
 if(!m&&currentScope()){msg(IMPORT_SCOPE_MESSAGE);return}
 if(!f){msg('Файл книги ещё не загружен. Синхронизируйте библиотеку.');return}
 const openingStore=localStore,seq=++opening,session={store:openingStore,scope:currentScope(),seq,id:m?.id||null,phase:'loading',interaction:0,positionMark:null,ticket:null,pendingLate:null,assigned:false};
 readingSession=session;openingBook=true;startOpeningGate(session);positionIntent=false;autoSync.setReading(true);
 let syncDeadline=m?.id?Date.now()+8000:0,fastPull=m?.id?prioritizedOpen(makeTicket(session,m.id,positionToken(m)),syncDeadline):null,b,opened=false;
 try{
  msg('Открываю книгу…');b=await readFile(f);if(!sameSession(session))return;
  if(!m){
   let hash=await crypto.subtle.digest('SHA-256',await f.arrayBuffer()),id=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');if(!sameSession(session))return;
   m=await openingStore.get(id);if(!sameSession(session))return;
   if(!m||m.deletedAt){const previous=m;m={id,title:b.title,author:b.author,ext:b.pdf?'pdf':f.name.toLowerCase().endsWith('.fb2.zip')?'fb2.zip':f.name.split('.').pop(),fileName:f.name,restoredAt:0,idx:0,y:0,quotes:[],bookmarks:[],tags:[],parts:b.pdf?b.pdf.numPages:b.chap.length,syncPositionAt:0};if(previous?.deletedAt)m=restoreRecord(m,previous);await openingStore.addManual(m,f)}
   else await openingStore.addManual(m,await openingStore.file(m.id)?undefined:f);
   m=await openingStore.get(id)||m
  }
  if(!sameSession(session))return;
  if(!fastPull){syncDeadline=Date.now()+8000;fastPull=prioritizedOpen(makeTicket(session,m.id,positionToken(m)),syncDeadline)}
  const pullResult=await deadlineWait(fastPull,syncDeadline);
  if(!sameSession(session))return;
  // No result from this opening may move the reader after local fallback.
  session.ticket=null;
  const localFallback=(!pullResult||['pending','offline','error','deferred'].includes(pullResult.state))&&(session.scope||autoSync.configured?.());
  if(!sameSession(session))return;
  m=await openingStore.get(m.id)||m;
  if(m.deletedAt||!sourceVisible(m,autoSync.sourceScopeKey?.()))throw Error(m.deletedAt?'Книга удалена на другом устройстве.':'Книга больше не находится в выбранной папке Nextcloud.');
  if(!sameSession(session))return;
  if(!$('library').hidden)libraryScroll=window.scrollY;screenMotion?.cancel();cancelPagination();resetExitBack();book=b;meta=m;session.assigned=true;const actualParts=b.pdf?b.pdf.numPages:b.chap.length;
  const safeIndex=Math.max(0,Math.min(actualParts-1,Number.isFinite(m.idx)?Math.trunc(m.idx):0));if(safeIndex!==m.idx){m.idx=safeIndex;m.leaf=null;m.anchor=null;m.y=0;m.readPct=0;m.parts=actualParts}m.parts=actualParts;m.quotes=Array.isArray(m.quotes)?m.quotes:[];m.bookmarks=Array.isArray(m.bookmarks)?m.bookmarks:[];
  const projection=positionProjection(m);m.positionRev=projection.positionRev;m.lifeRev=projection.lifeRev;session.phase='rendering';session.positionMark=positionToken(m);if(session.ticket)session.ticket.baselineToken=session.positionMark;
  setupWeights();if(cacheableGeometry(book.progressGeometry)&&!m.progressGeometry){m.progressGeometry=book.progressGeometry;await openingStore.rememberProgressGeometry(m.id,m.progressGeometry);if(!sameSession(session)||book!==b)return}m.lastRead=Date.now();if(b.cover)m.cover=b.cover;await save();if(!sameSession(session)||book!==b)return;idx=m.idx;for(let key of ['font','size','line','margin'])$(key).disabled=!!b.pdf;document.body.classList.toggle('scroll-mode',scrollMode());$('flow').value=b.pdf?(prefs.pdfFlow||'page'):(prefs.flow||'page');$('flow').disabled=false;$('flow').title='';$('spreadpref').disabled=b.pdf?pdfScrollMode():prefs.flow==='scroll';document.body.classList.add('reading');readerMenu.close();document.body.classList.toggle('spread-mode',!b.pdf);$('bm').hidden=true;$('finder').hidden=true;$('results').replaceChildren();$('tools').hidden=true;$('pdfzoom').hidden=!b.pdf;$('reader').classList.toggle('pdf-book',!!b.pdf);document.body.classList.toggle('pdf-reading',!!b.pdf);document.body.classList.toggle('pdf-continuous',pdfScrollMode());if(b.pdf){pdfZoomValue=prefs.pdfZoom||'page';selectPdfZoom(pdfZoomValue)}$('library').hidden=true;$('reader').hidden=false;$('page').setAttribute('aria-label',mobileReader()?'Текст книги. Меню по нажатию в центре.':'Текст книги. Esc открывает меню, стрелки листают страницы.');$('section').replaceChildren();let n=b.pdf?b.pdf.numPages:b.chap.length;m.parts=n;for(let i=0;i<n;i++)$('section').add(new Option(b.pdf?'Страница '+(i+1):b.chap[i].name,i));
  await render();if(!sameSession(session)||book!==b)return;readerMenu.refresh();readerMenu.applyBrightness();restoreLeaf();updateBattery();tickClock();msg('');animateScreen($('reader'),1);
  await new Promise(r=>requestAnimationFrame(r));if(!sameSession(session))return;
  session.phase='ready';opened=true;openingBook=false;closeOpeningGate(session);if(!document.hidden&&!lifecycleAway)void readingWake.set(true);
  if(localFallback)autoSync.showOpenFallback?.(m.id,()=>resumeReadingPosition({force:true}));
  const late=session.pendingLate;session.pendingLate=null;if(late)await applyLiveLate(late.ticket,late.record)
 }finally{
  closeOpeningGate(session);if(!opened){
   if(readingSession===session){endReadingSession(session);if(book===b&&b)await library()}
   if(b&&!session.assigned){b.dispose?.();b.pdf?.destroy()}
  }
  if(seq===opening)openingBook=false
 }
}
function paragraph(text,j,sourceIdx=idx){let p=el('p','');p.dataset.p=j;if(typeof text==='object')return renderRich(text,j,meta.quotes.filter(q=>q.idx===sourceIdx&&q.p===j));let ranges=meta.quotes.filter(q=>q.idx===sourceIdx&&q.p===j&&q.end>q.start).sort((a,b)=>a.start-b.start),at=0;for(let q of ranges){if(q.start<at||q.end>text.length||text.slice(q.start,q.end)!==q.text)continue;p.append(text.slice(at,q.start),el('mark',q.text));at=q.end}p.append(text.slice(at));return p}
let pageRevision=0;
async function prepareSpread(i){
 const b=book,m=meta,seq=++gen,valid=()=>seq===gen&&book===b&&meta===m;
 if(b.pdf){const pdf=await preparePdfPages({book:b,start:i,count:numCols(),valid,quotes:m.quotes,container:$('page'),mode:pdfZoomValue,continuous:pdfScrollMode(),onRendered:()=>{if(book===b)bookSearch.paint($('page'),idx,false)}});return valid()&&pdf?{valid,pdf}:null}
 const fragment=document.createDocumentFragment();for(let j=0;j<b.chap[i].p.length;j++)fragment.append(paragraph(b.chap[i].p[j],j,i));
 // Book images use local object URLs, not network sources. Decode before swapping so their
 // intrinsic sizes are known in the first visible frame. Bad images use their ordinary alt fallback.
 const images=[...fragment.querySelectorAll('img')];if(images.length){
  for(const image of images)image.loading='eager';
  await Promise.all(images.map(async image=>{try{await image.decode();if(image.naturalWidth&&image.naturalHeight){image.width=image.naturalWidth;image.height=image.naturalHeight}}catch{}}))
 }
 return valid()?{valid,fragment}:null
}
function commitSpread(prepared){
 if(!prepared?.valid())return false;
 $('section').value=idx;$('capture').hidden=true;const page=$('page');
 if(prepared.pdf){if(!commitPdfPages(page,prepared.pdf))return false}
 else{if(globalThis.CSS?.highlights)CSS.highlights.delete('mango-pdf-quotes');page.replaceChildren(prepared.fragment)}
 pageRevision++;bookSearch.paint(page,idx,false);return true
}
async function render(){
 if(!book||!meta)return false;
 if(scrollMode()){
  ++gen;pageRevision++;$('section').value=idx;$('capture').hidden=true;if(globalThis.CSS?.highlights)CSS.highlights.delete('mango-pdf-quotes');renderScroll();bookSearch.paint($('page'),idx,true);return true
 }
 const prepared=await prepareSpread(idx);if(!commitSpread(prepared))return false;
 if(book.pdf){applyZoom();if(pdfScrollMode()&&pdfPositionFraction(meta)>0)await goPdfPage($('page'),idx,pdfPositionFraction(meta));adjustCounter()}
 else restoreLeafNow();
 return true
}
// Serialize intentional navigation, including chapter/PDF renders and durable positions.
let navTail=Promise.resolve(),navPending=0,navExecuting=false,layoutDeferred=false,navEpoch=0;
function queueNavigation(run,{close=true}={}){
 const b=book,m=meta,epoch=navEpoch;
 if(!b||!m||openingBook||leavingReader||document.querySelector('dialog[open]'))return Promise.resolve(false);
 markReadingInteraction();if(close)chrome(false);
 navPending++;
 const job=navTail.then(async()=>{
  if(epoch!==navEpoch||book!==b||meta!==m)return false;
  if(close&&screenMotion){screenMotion.cancel();screenMotion=null}
  if(textAdjustFrame){cancelAnimationFrame(textAdjustFrame);textAdjustFrame=0;layoutDeferred=true}
  if(leafRAF){cancelAnimationFrame(leafRAF);leafRAF=0;layoutDeferred=true}
  if(layoutDeferred){layoutDeferred=false;restoreLeafNow()}
  navExecuting=true;
  try{return await run()}finally{if(epoch===navEpoch)navExecuting=false}
 });
 navTail=job.catch(e=>{if(epoch===navEpoch)msg('Не удалось перейти к странице: '+(e?.message||String(e)));return false}).finally(()=>{
  if(epoch!==navEpoch)return;
  navPending--;
  if(!navPending&&layoutDeferred){layoutDeferred=false;restoreLeafNow()}
 });
 return navTail
}
function go(i){bookSearch.dismiss();if(book?.pdf)pdfGestures.reset();return queueNavigation(()=>goNow(i))}
async function goNow(i,last=false){
 bookSearch.dismiss();if(!meta||i<0||i>=$('section').length)return false;
 if(pdfScrollMode()){
  clearTimeout(stimer);positionIntent=false;
  if(!await goPdfPage($('page'),i))return false;
  idx=meta.idx=i;meta.leaf=pdfPositionLeaf(i);meta.y=0;meta.anchor=null;meta.readPct=pdfReadingProgress(i,book.pdf.numPages);
  $('section').value=idx;bumpPosition(meta);adjustCounter();await save();return true
 }
 const scroll=scrollMode();
 // Preparation cannot mutate the old page, its current number, or its saved position.
 const prepared=scroll?null:await prepareSpread(i);
 if(!scroll&&!prepared?.valid())return false;
 idx=meta.idx=i;meta.leaf=null;meta.readPct=book.pdf?pdfReadingProgress(i,book.pdf.numPages):progressAt(i,null);meta.y=0;meta.anchor=null;bumpPosition(meta);
 if(scroll){await render();await recordScrollPosition(meta);adjustCounter();return true}
 if(!commitSpread(prepared))return false;
 if(book.pdf){$('page').scrollTop=0;applyZoom();adjustCounter();await save()}
 else{
  padSpread();let {p,step}=dims();p.scrollLeft=(last?pages().total-1:0)*step;
  const saved=recordLeaf();adjustCounter();await saved
 }
 return true
}

$('section').onchange=e=>{document.querySelector('.headmore').open=false;go(+e.target.value)};$('file').onchange=async e=>{try{const file=e.target.files[0],binding=manualPick;manualPick=null;if(!file)return;if(autoStartPromise)await autoStartPromise;if(binding&&!currentBinding(binding))throw Error('Выбранная папка изменилась. Выберите книгу повторно.');if(currentScope()){const result=await autoSync.addManualFile?.(file);if(result?.message)msg(result.message)}else await open(file)}catch(err){msg(err?.message||String(err))}finally{e.target.value=''}};on('shelf',()=>{document.querySelector('.headmore').open=false;leaveReader()});$('search').oninput=library;

function rangeValue(k,i){let v=k==='line'?Number(i.value).toFixed(1)+'×':i.value+(k==='size'?' px':'%');let o=$(k+'-value');if(o)o.textContent=v;i.setAttribute('aria-valuetext',v);i.style.setProperty('--filled',((Number(i.value)-Number(i.min))/(Number(i.max)-Number(i.min))*100)+'%')}
function style(){for(let k of ['font','size','line','margin']){let i=$(k);if(prefs[k])i.value=prefs[k];if(k==='font'&&!i.value)i.value='Georgia';if(i.type==='range')rangeValue(k,i);if(k==='margin')document.body.style.setProperty('--margin',i.value+'vw');document.body.style.setProperty('--'+(k==='margin'?'pad':k),i.value+(k==='size'?'px':k==='margin'?'%':''))}syncPalette();readerMenu?.refresh()};let textAdjustFrame=0;for(let k of ['font','size','line','margin'])$(k).oninput=e=>{if(k==='font'&&['__import__','__manage__'].includes(e.target.value)){customFonts.action(e.target.value);return}if(meta&&!book.pdf&&!meta.leaf){let a=topAnchor();if(a)meta.leaf=a;}prefs[k]=e.target.value;localStorage.setItem('prefs',JSON.stringify(prefs));style();if(meta&&!book.pdf){cancelAnimationFrame(textAdjustFrame);textAdjustFrame=requestAnimationFrame(()=>{textAdjustFrame=0;restoreLeaf()})}};style();
const quoteCapture=attachQuoteCapture({capture:$('capture'),page:$('page'),available:()=>!!selected&&!!book&&!openingBook&&!leavingReader&&!readerMenu?.current()&&!document.querySelector('dialog[open]')});
document.onselectionchange=()=>{
 const sel=getSelection(),capture=$('capture');
 if(!sel?.rangeCount||sel.isCollapsed||!book||!meta||openingBook||leavingReader||readerMenu?.current()||document.querySelector('dialog[open]')){
  if(sel?.isCollapsed&&capture.contains(document.activeElement)&&selected)return;
  selected=null;quoteCapture.hide();return
 }
 const r=sel.getRangeAt(0),ancestor=n=>(n.nodeType===1?n:n.parentElement)?.closest('[data-p]'),p=ancestor(r.startContainer);
 if(!p||!$('page').contains(p)||p!==ancestor(r.endContainer)){selected=null;quoteCapture.hide();return}
 const pre=document.createRange();pre.selectNodeContents(p);pre.setEnd(r.startContainer,r.startOffset);
 const start=pre.toString().length,t=r.toString();if(!t.trim()){selected=null;quoteCapture.hide();return}
 markReadingInteraction();selected={id:crypto.randomUUID(),idx:book.pdf?+(p.closest('[data-pdfpage]')?.dataset.pdfpage??idx):+(p.closest('[data-chapter]')?.dataset.chapter??idx),p:+p.dataset.p,start,end:start+t.length,text:t,comment:''};
 if(book.pdf){const rects=capturePdfRects(p.closest('.pdf-sheet'),r);if(rects.length)selected.pdfRects=rects}
 quoteCapture.queue()
};
$('quote').onpointerdown=e=>e.preventDefault();
on('quote',async()=>{if(!selected||!meta||!book)return;meta.quotes.push(markQuote(selected));selected=null;quoteCapture.hide();bookSearch.dismiss();await save();getSelection().removeAllRanges();if(book?.pdf)refreshPdfQuotes($('page'),meta.quotes);else await render();msg('')});
function showAnnotationTab(kind){$('bm').hidden=kind!=='bookmarks';$('quotes-pane').hidden=kind!=='quotes';$('bookmarks').setAttribute('aria-selected',String(kind==='bookmarks'));$('notes').setAttribute('aria-selected',String(kind==='quotes'));if(!$('dialog').open)$('dialog').showModal();}
on('notes',()=>{$('items').replaceChildren();for(let q of meta.quotes){let b=el('blockquote',q.text),t=document.createElement('textarea');t.placeholder='Добавить комментарий';t.value=q.comment;t.oninput=()=>{reviseQuote(q,t.value);save()};let jump=el('button','К месту в книге');jump.onclick=async()=>{chrome(false);$('dialog').close();if(!await go(q.idx))return;if(book?.pdf){if(revealPdfQuote($('page'),q)&&pdfScrollMode()){const pos=pdfVisiblePosition($('page'));if(pos?.index===q.idx&&pos.fraction>.0005)await recordPdfPosition(meta)}return}let hit=$( 'page').querySelector((scrollMode()?'[data-chapter="'+q.idx+'"] ':'')+'[data-p="'+q.p+'"]');if(hit){hit.closest('details')?.setAttribute('open','');revealNode(hit,q.start||0,true)}};$('items').append(b,t,jump)}if(!meta.quotes.length)$('items').append(el('p','Выделите фразу в одном абзаце и нажмите «Сохранить цитату».'));showAnnotationTab('quotes')});on('close',()=>{chrome(false);$('dialog').close()});on('export',async()=>{let text='# '+meta.title+'\n\n'+(meta.author?meta.author+'\n\n':'')+meta.quotes.map(q=>'## '+(book.pdf?'Страница '+(q.idx+1):(book.chap[q.idx]?.name||'Раздел '+(q.idx+1)))+'\n\n'+q.text.split('\n').map(l=>'> '+l).join('\n')+(q.comment?'\n\n'+q.comment:'')).join('\n\n');let ext=$('etype').value;if(ext==='txt')text=[meta.title,meta.author,...meta.quotes.map(q=>(book.pdf?'Страница '+(q.idx+1):(book.chap[q.idx]?.name||'Раздел '+(q.idx+1)))+'\n«'+q.text+'»'+(q.comment?'\n'+q.comment:''))].filter(Boolean).join('\n\n');if(window.__TAURI_INTERNALS__){try{let {save:pick}=await import('@tauri-apps/plugin-dialog'),{writeTextFile}=await import('@tauri-apps/plugin-fs'),dest=await pick({defaultPath:meta.title.replace(/[<>:"/\\|?*]/g,'_')+'.'+ext,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});if(dest){await writeTextFile(dest,text);msg('Заметка сохранена.')}}catch(e){msg('Не удалось сохранить заметку: '+String(e))}return}let a=document.createElement('a'),u=URL.createObjectURL(new Blob([text],{type:(ext==='md'?'text/markdown':'text/plain')+';charset=utf-8'}));a.href=u;a.download=meta.title.replace(/[<>:"/\\|?*]/g,'_')+'.'+ext;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)});document.querySelector('.headmore').addEventListener('click',e=>{if(e.target instanceof HTMLButtonElement)e.currentTarget.open=false});let pdfZoomValue='page';
function selectPdfZoom(value){
 const select=$('zoom'),v=String(value);for(const option of [...select.options])if(option.dataset.pdfCustom&&option.value!==v)option.remove();
 if(![...select.options].some(o=>o.value===v)){const o=new Option(Math.round(Number(v)*100)+'%',v);o.dataset.pdfCustom='1';select.add(o)}
 select.value=v;refreshPdfZoomControls()
}
function setPdfZoom(value,options={}){
 if(!book?.pdf)return;clearTimeout(stimer);positionIntent=false;pdfZoomValue=String(value);
 resizePdfPages($('page'),pdfZoomValue,options);refreshPdfZoomControls();
 if(!options.deferRaster){selectPdfZoom(pdfZoomValue);prefs.pdfZoom=pdfZoomValue;localStorage.setItem('prefs',JSON.stringify(prefs))}
}
function refreshPdfZoomControls(){
 const ratio=pdfZoomRatio($('page'));$('pdf-zoom-value').textContent=Math.round(ratio*100)+'%';
 $('pdf-fit-page').setAttribute('aria-pressed',String(pdfZoomValue==='page'));$('pdf-fit-width').setAttribute('aria-pressed',String(pdfZoomValue==='fit'));
 $('pdf-zoom-out').disabled=ratio<=.351;$('pdf-zoom-in').disabled=ratio>=4.999;
}
function applyZoom(){resizePdfPages($('page'),pdfZoomValue);refreshPdfZoomControls()}
$('zoom').onchange=e=>setPdfZoom(e.target.value);
on('pdf-fit-page',()=>setPdfZoom('page'));on('pdf-fit-width',()=>setPdfZoom('fit'));
function stepPdfZoom(dir){const ratio=pdfZoomRatio($('page')),next=dir>0?Math.ceil(ratio*4+.001)/4:Math.floor(ratio*4-.001)/4;setPdfZoom(Math.max(.35,Math.min(5,next)))}
on('pdf-zoom-out',()=>stepPdfZoom(-1));on('pdf-zoom-in',()=>stepPdfZoom(1));
function layout(){let isList=prefs.layout==='list';$('catalog').classList.toggle('as-list',isList);$('layout').innerHTML=isList?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12"/><path d="M3 6h1M3 12h1M3 18h1"/></svg>';$('layout').setAttribute('aria-label',isList?'Показать сеткой':'Показать списком')}on('layout',()=>{prefs.layout=prefs.layout==='list'?'grid':'list';localStorage.setItem('prefs',JSON.stringify(prefs));layout()});layout();

const bookSearch=attachBookSearch({field:$('query'),submit:$('runfind'),results:$('results'),current:()=>book,message:msg,
 onSelect:(h,activate)=>queueNavigation(async()=>{
  // The navigation gate and durable save are shared with normal reading.
  // Never publish the start of the chapter before landing on the result.
  const flow=scrollMode(),pdf=!!book.pdf,previous=idx,previousPdfFraction=pdf?pdfPositionFraction(meta):0;
  const continuous=pdf&&pdfScrollMode(),prepare=!flow&&(idx!==h.chapter||pdf&&(continuous||!$('page').querySelector('[data-pdfpage="'+h.chapter+'"] canvas')));
  const ready=prepare?await prepareSpread(h.chapter):null;
  if((prepare&&!ready?.valid())||!activate())return false;
  if(!flow){idx=meta.idx=h.chapter;$('section').value=idx}
  if(prepare&&!commitSpread(ready))return false;
  if(pdf)applyZoom();else if(!flow)padSpread();
  const match=bookSearch.paint($('page'),idx,flow);if(!match)return false;
  const {node,range,start}=match;
  if(pdf){
   const b=range.getClientRects()[0],p=$('page'),wrap=node.closest('.pdf-wrap');
   if(b){const r=p.getBoundingClientRect();p.scrollTop+=b.top-r.top-p.clientHeight*.35;
    if(wrap){const w=wrap.getBoundingClientRect();if(b.left<w.left||b.right>w.right)wrap.scrollLeft+=b.left-w.left-wrap.clientWidth*.3}}
   const oldFraction=previousPdfFraction,pos=continuous?pdfVisiblePosition(p):null,leaf=pdfPositionLeaf(idx,pos?.index===idx?pos.fraction:0);
   meta.y=0;meta.anchor=null;meta.leaf=continuous?leaf:null;meta.readPct=pdfReadingProgress(idx,book.pdf.numPages,leaf.r);
   if(previous!==idx||Math.abs(oldFraction-leaf.r)>.0005)bumpPosition(meta);adjustCounter();await save();
  }else if(flow){
   clearTimeout(stimer);positionIntent=false;revealNode(node,start,false);await recordScrollPosition(meta);
  }else{
   if(previous!==idx)bumpPosition(meta);revealNode(node,start,false);await recordLeaf();adjustCounter();
  }
  return true
 })});
function deletionPendingMessage(p){
 return p?.error||p?.message||p?.note||(p?.stage==='blocked'||p?.state==='failed'||p?.state==='error'||p?.state==='conflict'?'Удаление не завершено. Проверьте синхронизацию или отмените запрос.':'Ожидает удаления из Nextcloud. Книга сохранена до подтверждения сервера.')
}
function decoratePending(all,filtered){
 const badge=(container,m)=>{const pending=autoSync.pendingDeletion?.(m?.id);if(!container||!pending)return;const tag=el('span',pending.stage==='blocked'||pending.state==='failed'||pending.state==='conflict'||pending.state==='error'?'Удаление не завершено':'Ожидает удаления');tag.className='deletion-badge';tag.title=deletionPendingMessage(pending);container.append(tag)};
 for(const [i,tile] of [...document.querySelectorAll('#catalog .shelf-tile')].entries())badge(tile.querySelector('.tile-title'),filtered[i]);
 const recent=all.filter(m=>m.lastRead).sort((a,b)=>b.lastRead-a.lastRead)[0];badge(document.querySelector('#continue .continue-text'),recent)
}
let deleteTarget=null,deleteBusy=false;
function paintPendingCard(id){
 const p=autoSync.pendingDeletion?.(id);$('book-delete-state').hidden=!p;$('book-delete-state').textContent=p?deletionPendingMessage(p):'';
 $('cancelpendingdelete').hidden=!p;$('cancelpendingdelete').disabled=deleteBusy;$('deletebook').disabled=!!p||deleteBusy;
}
function deletePlanAllowed(plan){
 if(!plan)return false;if(plan.kind==='local')return plan.canDelete!==false;
 if(plan.canDelete!==true||plan.kind!=='cloud')return false;
 if(plan.kind==='cloud'){return typeof plan.folder==='string'&&!!plan.folder&&Array.isArray(plan.links)&&plan.links.length>0&&plan.links.every(l=>typeof l.name==='string'&&!!l.name&&/^"[^"\r\n]*"$/.test(l.etag||''))}
 return true
}
function paintDeletePlan(target){
 const plan=target?.plan,pending=autoSync.pendingDeletion?.(target?.id);
 $('deletetitle').textContent=target?.title||'';$('deletepaths').replaceChildren();$('deletefolder').hidden=true;$('deletefolder').textContent='';
 $('confirmdelete').disabled=true;$('confirmdelete').hidden=!!pending;$('cancelpendingconfirm').hidden=!pending;$('cancelpendingconfirm').disabled=deleteBusy;
 $('canceldelete').disabled=deleteBusy;$('canceldelete').textContent=pending?'Закрыть':'Отмена';
 $('deletepaths').hidden=true;$('deletewarning').textContent='';
 if(pending&&!plan){$('deletewarning').textContent=deletionPendingMessage(pending)+' Отмена остановит оставшиеся запросы; уже удалённые файлы не восстанавливаются.';return}
 if(!plan){$('deletewarning').textContent=target?.error||'Проверяем точные файлы и разрешение удаления…';return}
 const remote=plan.kind!=='local';
 $('confirmdelete').textContent=remote?'Удалить из Nextcloud':'Удалить';
 $('deletewarning').textContent=plan.note||(remote?'Будут удалены только перечисленные файлы из выбранной папки Nextcloud. Копии в других папках и общая история чтения сохранятся.':'Книга, прогресс, цитаты и закладки будут удалены только из локальной библиотеки. Исходный файл на устройстве не изменится.');
 if(plan.folder){$('deletefolder').hidden=false;$('deletefolder').textContent='Папка: '+plan.folder}
 const links=Array.isArray(plan.links)?plan.links:[];
 if(links.length){for(const link of links){let item=el('li',String(link.name||''));if(Number.isFinite(link.size))item.title=String(link.size)+' байт';$('deletepaths').append(item)}$('deletepaths').hidden=false}
 if(!deletePlanAllowed(plan)&&!plan.note)$('deletewarning').textContent='Не удалось подтвердить точные файлы. Сначала выполните импорт книг.';
 if(target.error)$('deletewarning').textContent=target.error;
 $('confirmdelete').disabled=deleteBusy||!!pending||!deletePlanAllowed(plan)||!!target.error;
}
on('deletebook',async()=>{
 if(!editTarget||deleteBusy||!currentBinding(editBinding))return;let target={id:editTarget.id,title:editTarget.title,store:localStore,binding:editBinding,plan:null};if(!sourceVisible(await target.store.get(target.id),target.binding.scope)||!currentBinding(target.binding))return;deleteTarget=target;
 $('bookinfo').close();$('deleteconfirm').showModal();paintDeletePlan(target);
 try{target.plan=await autoSync.prepareDeletion(target.id)}
 catch(e){target.error='Не удалось проверить удаление. '+(e?.message||String(e))}
 if(deleteTarget===target&&$('deleteconfirm').open)paintDeletePlan(target)
});
on('canceldelete',()=>{if(deleteBusy)return;$('deleteconfirm').close();deleteTarget=null});
$('deleteconfirm').addEventListener('cancel',e=>{if(deleteBusy){e.preventDefault();return}deleteTarget=null});
on('confirmdelete',async()=>{
 const target=deleteTarget,plan=target?.plan;if(!target||!deletePlanAllowed(plan)||deleteBusy||localStore!==target.store||!currentBinding(target.binding))return;
 deleteBusy=true;paintDeletePlan(target);
 try{
  if(plan.kind==='local'){
    await target.store.patch(target.id,m=>currentBinding(target.binding)&&sourceVisible(m,target.binding.scope)?deleteRecord(m):undefined);autoSync.changed(target.id);$('deleteconfirm').close();deleteTarget=null;await library();void autoSync.flush({waitMs:1500})
  }else{
    // Only the controller can delete verified files in the selected
    // source folder. Never infer a name from the card or a hash.
    const result=await autoSync.confirmDeletion(plan);
    if(result?.state==='deleted'){$('deleteconfirm').close();deleteTarget=null;await library()}
    else {target.error=result?.message||'Удаление не завершено. Проверьте синхронизацию.';await library()}
  }
 }catch(e){target.error='Не удалось удалить книгу: '+(e?.message||String(e))}
 finally{deleteBusy=false;if(deleteTarget===target&&$('deleteconfirm').open)paintDeletePlan(target)}
});
async function cancelPendingFor(id,target){
 if(!id||deleteBusy||!currentBinding(target?.binding||editBinding))return;deleteBusy=true;
 if($('deleteconfirm').open&&target)paintDeletePlan(target);if($('bookinfo').open)paintPendingCard(id);
 try{
   const result=await autoSync.cancelDeletion(id);if(result?.ok===false||result?.state==='error'||result?.state==='conflict'||result===false)throw Error(result?.message||'Запрос не отменён.');
   if(deleteTarget===target&&target){$('deleteconfirm').close();deleteTarget=null}
   await library();if(result?.message)msg(result.message)
 }catch(e){if(target){target.error='Не удалось отменить: '+(e?.message||String(e));paintDeletePlan(target)}else msg('Не удалось отменить: '+(e?.message||String(e)))}
 finally{deleteBusy=false;if($('bookinfo').open)paintPendingCard(id);if(deleteTarget===target&&target&&$('deleteconfirm').open)paintDeletePlan(target)}
}
on('cancelpendingdelete',()=>cancelPendingFor(editTarget?.id,null));
on('cancelpendingconfirm',()=>cancelPendingFor(deleteTarget?.id,deleteTarget));
let editTarget;
const collectionSuggestions=attachCollectionSuggestions({input:$('collection'),list:$('collection-suggestions'),dialog:$('bookinfo')});
async function visibleCollectionBooks(binding){
 let books=(await binding.store.all()).filter(m=>sourceVisible(m,binding.scope));
 if(!binding.scope){const files=new Set(await binding.store.fileIds());books=books.filter(m=>files.has(m.id))}
 return books
}
attachBookProgressReset({getTarget:()=>editTarget&&currentBinding(editBinding)?{id:editTarget.id,title:editTarget.title,binding:editBinding}:null,isCurrent:currentBinding,changed:id=>autoSync.changed(id),refresh:refreshShelf,report:msg});
async function editInfo(m,binding){
 const latest=await binding.store.get(m.id);if(!currentBinding(binding)||!sourceVisible(latest,binding.scope)||openingBook)return;
 const all=await visibleCollectionBooks(binding);if(!currentBinding(binding)||openingBook||!all.some(x=>x.id===m.id))return;
 editBinding=binding;editTarget=structuredClone(latest);m=latest;paintPendingCard(m.id);$('collection').value=m.collection||'';$('tags').value=(m.tags||[]).join(', ');$('state').value=m.state||'Читаю';
 collectionSuggestions.setBooks(all);let refresh=()=>tagChips(all,$('tags'),$('known-tags'));$('tags').oninput=refresh;refresh();$('bookinfo').showModal()
}$('group').onchange=()=>{localStorage.setItem('shelf-filter',$('group').value);library()};on('cancelinfo',()=>$('bookinfo').close());on('saveinfo',async()=>{let m=editTarget,binding=editBinding;if(!m||!currentBinding(binding))return;try{const typed=$('collection').value,original=m.collection||'';const choices=await visibleCollectionBooks(binding);if(!currentBinding(binding)||editTarget!==m||!$('bookinfo').open)return;const collection=typed===original?original:resolveCollection(typed,collectionNames(choices)),tags=tagsOf($('tags').value.split(',')),state=$('state').value,collectionChanged=collection!==(m.collection||''),stateChanged=state!==(m.state||'Читаю'),norm=tagKey,before=new Set((m.tags||[]).map(norm)),after=new Set(tags.map(norm)),removed=new Set([...before].filter(t=>!after.has(t))),added=tags.filter(t=>!before.has(norm(t)));
 await binding.store.patch(m.id,latest=>{if(!currentBinding(binding)||!sourceVisible(latest,binding.scope))return;let patch={};if(collectionChanged)patch.collection=collection;if(stateChanged)patch.state=state;
 if(removed.size||added.length)patch.tags=tagsOf([...(latest.tags||[]).filter(t=>!removed.has(norm(t))),...added]);
 if(Object.keys(patch).length)patchMetadata(latest,patch);return latest});
 autoSync.changed();$('bookinfo').close();if(!meta)await library()
 }catch(e){msg('Не удалось сохранить: '+e.message)}});
function syncPalette(){let u=prefs.uiTheme||(prefs.dark?'dark':'light');$('uitheme').value=u;document.body.classList.toggle('dark',u==='dark'||(u==='system'&&matchMedia('(prefers-color-scheme: dark)').matches));$('paper').value=prefs.paper||'paper';document.body.dataset.paper=$('paper').value;readerMenu?.refresh()}for(let [id,key] of [['uitheme','uiTheme'],['paper','paper']])$(id).onchange=e=>{prefs[key]=e.target.value;localStorage.setItem('prefs',JSON.stringify(prefs));syncPalette()};matchMedia('(prefers-color-scheme: dark)').addEventListener('change',syncPalette);
function listMarks(){let div=$('bmlist');div.replaceChildren();let all=meta?.bookmarks||[];if(!all.length)div.append(el('p','Закладок ещё нет.'));for(let m of all){let b=el('button',m.label);b.onclick=async()=>{$('dialog').close();await go(m.idx);if(book.pdf)return;let node=$('page').querySelector((scrollMode()?'[data-chapter="'+m.idx+'"] ':'')+'[data-p="'+m.p+'"]');if(node)revealNode(node,m.c||0,true);else window.scrollTo(0,m.y)};div.append(b)}}
on('bookmarks',()=>{listMarks();showAnnotationTab('bookmarks')});on('close-bookmarks',()=>$('dialog').close());
document.querySelector('.annotation-tabs').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const ids=['bookmarks','notes'],at=ids.indexOf(document.activeElement.id),i=e.key==='Home'?0:e.key==='End'?1:(at+1)%2;$(ids[i]).click();$(ids[i]).focus()});
let leafRAF=0;const mediaWide=matchMedia('(min-width: 760px) and (orientation: landscape)');function spreadAvailable(){return String(meta?.ext).toLowerCase()!=='cbz'&&(!mobileReader()||mediaWide.matches)&&(!book?.pdf||!pdfScrollMode()&&book.pdf.numPages>1)}function numCols(){return spreadAvailable()&&(prefs.spread==='two'||(mediaWide.matches&&prefs.spread!=='one'))?2:1}function dims(){let p=$('page'),gap=parseFloat(getComputedStyle(p).columnGap)||0,w=p.getBoundingClientRect().width||p.clientWidth,n=numCols(),col=(w+gap)/n,step=w+gap;return {p,gap,w,n,col,step}}
let paddedLayout=null;
function padSpread(){
 if(!book||book.pdf||scrollMode())return;
 document.body.classList.toggle('two-pages',numCols()===2);let {p,gap,n,col}=dims();
 if(col<=0)return;
 const cs=getComputedStyle(p),key=[pageRevision,n,p.clientWidth,p.clientHeight,gap,cs.fontFamily,cs.fontSize,cs.lineHeight].join('|'),marker=p.querySelector('.blank-leaf');
 // The dummy final column is unchanged for every turn within the same chapter/layout.
 if(paddedLayout?.key===key&&paddedLayout.width===p.scrollWidth&&paddedLayout.marker===marker)return;
 const left=p.scrollLeft;if(marker)marker.remove();
 let c=Math.max(n,Math.round((p.scrollWidth+gap)/col)),pad=null;
 if(n===2&&c%2===1){pad=marker||el('div','');pad.className='blank-leaf';pad.setAttribute('aria-hidden','true');p.append(pad)}
 if(Math.abs(p.scrollLeft-left)>.25)p.scrollLeft=left;
 paddedLayout={key,width:p.scrollWidth,marker:pad}
}
function pages(){let {p,gap,n,col,step}=dims();let cols=Math.max(n,Math.round((p.scrollWidth+gap)/col));return {leaf:Math.round(p.scrollLeft/step),total:Math.ceil(cols/n),cols}}
function adjustCounter(){
 if(!book||!meta)return;updateBookmarkState();updateChapter();
 const counter=$('counter'),button=$('showcontrols'),pct=displayedProgress(preciseReadingProgress(meta,book.progressGeometry))+'%';let pageText='',ready=false;
 if(book.pdf){let n=book.pdf.numPages,start=idx+1,end=Math.min(n,idx+(pdfScrollMode()?1:numCols()));pageText=start+(end>start?'–'+end:'')+' / '+n;ready=true}
 else if(scrollMode()){let p=$('page'),h=p.clientHeight,total=Math.max(1,Math.ceil(p.scrollHeight/Math.max(1,h))),end=p.scrollTop+h>=p.scrollHeight-2,current=end?total:Math.min(total,Math.max(1,Math.floor(p.scrollTop/Math.max(1,h))+1));pageText='~'+current+' / '+total;ready=h>0}
 else{padSpread();let f=pages(),local=f.leaf*numCols()+1,end=Math.min(f.cols,local+numCols()-1);
  let counts=requestPagination({book,meta,idx,columns:numCols(),measureCurrent:()=>pages().cols,renderParagraph:paragraph,onReady:()=>{if(book&&!scrollMode())adjustCounter()}});
  if(counts){let offset=counts.slice(0,idx).reduce((a,b)=>a+b,0),total=counts.reduce((a,b)=>a+b,0);pageText=(offset+local)+(end!==local?'–'+(offset+end):'')+' / '+total;ready=true}
 }
 let percentMode=prefs.counterMode==='percent'||!ready;
 counter.textContent=percentMode?pct:pageText;button.setAttribute('aria-label',percentMode?(ready?'Прочитано '+pct+'. Показать страницы':'Прочитано '+pct+'. Выполняется расчёт страниц'):(scrollMode()?'Примерные страницы по высоте экрана ':'Страницы ')+pageText+'. Показать процент прочитанного');
 button.setAttribute('aria-pressed',String(prefs.counterMode==='percent'));button.disabled=false;
}
function topAnchor(){if(!meta||book?.pdf)return;let {p}=dims(),b=p.getBoundingClientRect();for(let dy=10;dy<b.height;dy+=16){let x=b.left+8,y=b.top+dy,el=document.elementFromPoint(x,y),par=el?.closest('[data-p]');if(!par)continue;let r=document.caretRangeFromPoint?.(x,y);if(!r||!par.contains(r.startContainer))continue;let t=document.createRange();t.selectNodeContents(par);t.setEnd(r.startContainer,r.startOffset);return {p:+par.dataset.p,c:t.toString().length,chapter:scrollMode()?Number(par.closest('[data-chapter]')?.dataset.chapter??idx):idx}}}
function pagedLayoutKey(){const {p,n,gap}=dims(),c=getComputedStyle(p);return [n,p.clientWidth,p.clientHeight,gap,c.fontFamily,c.fontSize,c.lineHeight].join('|')}
function recordLeaf(){
 if(!meta||book?.pdf||scrollMode())return;
 const f=pages(),old=JSON.stringify([meta.idx,meta.leaf?.p,meta.leaf?.c,meta.leaf?.r,meta.readPct,meta.y||0,meta.anchor??null]);
 meta.y=0;meta.anchor=null;meta.leaf={...(topAnchor()||{}),r:f.leaf/Math.max(1,f.total-1),spread:f.leaf,layout:pagedLayoutKey()};
 meta.readPct=idx===0&&f.leaf===0?0:idx===book.chap.length-1&&f.leaf===f.total-1?100:progressAt(idx,meta.leaf);
 if(old!==JSON.stringify([meta.idx,meta.leaf.p,meta.leaf.c,meta.leaf.r,meta.readPct,meta.y||0,meta.anchor??null]))bumpPosition(meta);
 return save()
}
// Locate the actual character using fractional column geometry; integer
// clientWidth accumulates sub-pixel rounding over many CSS columns.
function characterRange(node,offset=0){
 let walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),t,last=null,c=Math.max(0,Number.isFinite(offset)?Math.trunc(offset):0);
 while(t=walk.nextNode()){if(!t.length)continue;last=t;if(c<t.length){let r=document.createRange();r.setStart(t,c);r.setEnd(t,c+1);return r}c-=t.length}
 if(last){let r=document.createRange();r.setStart(last,last.length-1);r.setEnd(last,last.length);return r}return null
}
function revealNode(n,c=0,userNavigation=false){if(!n)return;
 if(!book||book.pdf||scrollMode()){if(userNavigation)positionIntent=true;const r=characterRange(n,c);if(scrollMode()&&r){const p=$('page');p.scrollTop+=r.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientHeight*.35}else n.scrollIntoView({block:'center'});return}
 let {p,step}=dims();if(step<=0)return;const range=n.dataset.p?characterRange(n,c):null,rect=()=>range?.getBoundingClientRect()||n.getBoundingClientRect(),box=()=>p.getBoundingClientRect();
 const left=rect().left-box().left+p.scrollLeft,spread=Math.max(0,Math.floor((left+.5)/step)),last=Math.max(0,pages().total-1);
 p.scrollLeft=Math.min(last,spread)*step;
 // Confirm visible character after positioning; correct adjacent spread if needed.
 if(range){const r=rect(),b=box();let correction=r.left>=b.right-.5?1:r.right<=b.left+.5?-1:0;if(correction)p.scrollLeft=Math.max(0,Math.min(last,spread+correction))*step}
 if(userNavigation)recordLeaf();adjustCounter()
}
function restoreLeaf(){if(navExecuting){layoutDeferred=true;return}restoreLeafNow()}
function restoreLeafNow(){
 if(!meta||!book)return;
 document.body.style.setProperty('--margin',(prefs.margin||8)+'vw');
 if(book.pdf){applyZoom();adjustCounter();return}
 if(scrollMode()){restoreScroll();adjustCounter();return}
 padSpread();const l=meta.leaf,{p,step}=dims(),f=pages(),node=l?.p!=null?p.querySelector('[data-p="'+l.p+'"]'):null;
 if(node)revealNode(node,l.c||0);
 else if(l?.layout===pagedLayoutKey()&&Number.isFinite(l.spread))p.scrollLeft=Math.max(0,Math.min(f.total-1,l.spread))*step;
 else p.scrollLeft=l?.r?Math.round(l.r*(f.total-1))*step:0;
 adjustCounter()
}
function turn(dir){bookSearch.dismiss();if(book?.pdf)pdfGestures.reset();return queueNavigation(()=>turnNow(dir),{close:true})}
async function turnNow(dir){
 bookSearch.dismiss();if(!meta)return false;
 if(scrollMode()){
  const p=$('page');p.scrollBy({top:dir*p.clientHeight*.87,behavior:'instant'});clearTimeout(stimer);positionIntent=false;await recordScrollPosition(meta);return true
 }
 if(pdfScrollMode()){
  const p=$('page');p.scrollBy({top:dir*p.clientHeight*.87,behavior:'instant'});clearTimeout(stimer);positionIntent=false;await recordPdfPosition(meta);return true
 }
 if(book.pdf){
  let target=dir>0?idx+numCols():Math.max(0,idx-numCols());
  if(target===idx)return false;
  if(target<book.pdf.numPages)return goNow(target);
  if(meta.readPct!==100){meta.readPct=100;bumpPosition(meta);await save();adjustCounter()}
  return false
 }
 padSpread();const {p,step}=dims(),{leaf,total}=pages(),i=leaf+dir,before=p.scrollLeft;
 if(i>=0&&i<total){
  p.scrollLeft=i*step;
  if(Math.abs(p.scrollLeft-before)>.5&&pages().leaf!==leaf){const saved=recordLeaf();adjustCounter();await saved;return true}
  // A rounded/clamped final column cannot consume an extra navigation.
 }
 const nc=idx+dir;
 if(nc<0||nc>=book.chap.length){
  if(dir>0&&meta.readPct!==100){meta.readPct=100;bumpPosition(meta);await save();adjustCounter()}
  return false
 }
 return goNow(nc,dir<0)
}
let exitPrimedUntil=0,exitHintTimer=0;function resetExitBack(){exitPrimedUntil=0;clearTimeout(exitHintTimer);let hint=$('exit-hint');if(hint)hint.hidden=true}
document.addEventListener('visibilitychange',resetExitBack);document.addEventListener('pointerdown',()=>{if(!book)resetExitBack()},{passive:true});
let leavingReader=false;
async function flushReadingLocally(){if(!book||!meta)return;clearTimeout(stimer);if(pdfScrollMode()&&positionIntent){positionIntent=false;await recordPdfPosition(meta)}else if(scrollMode()&&positionIntent){positionIntent=false;await recordScrollPosition(meta)}else await save()}
function lifecycleBookId(){return meta?.id||(lastClosedBook?.store===localStore?lastClosedBook.id:null)}
function lifecycleFlush(waitMs=3000,bookId=lifecycleBookId()){
 return autoSync.flush({waitMs:bookId?waitMs:0,bookId:bookId||undefined})
}
// Closing the native window may wait on an image/PDF preparation. Give
// already-requested navigation a bounded chance to commit. After the budget,
// invalidate only work not committed yet, retaining the actual visible page.
async function settleNavigationForWindowClose(){
 const done=await deadlineWait(navTail.then(()=>true,()=>true),Date.now()+1500);
 if(!done){
  navEpoch++;gen++;navTail=Promise.resolve();navPending=0;navExecuting=false;layoutDeferred=false;
  if(leafRAF){cancelAnimationFrame(leafRAF);leafRAF=0}
  if(textAdjustFrame){cancelAnimationFrame(textAdjustFrame);textAdjustFrame=0}
 }
}
async function leaveReader(){if(leavingReader)return;bookSearch.dismiss();leavingReader=true;void readingWake.set(false);markReadingInteraction();
 try{
  await navTail;
  let id=null,completion=null;
  if(book&&meta){
   const store=localStore;id=meta.id;await flushReadingLocally();chrome(false);lastClosedBook={id,store};
   // Keep the reader visible until the bounded per-book acknowledgement.
   // The library is the user's handoff cue; never wait for the full catalog.
   completion=deadlineWait(autoSync.bookClosed(id,{waitMs:3000}),Date.now()+3000)
  }
  if(completion)await completion;await library();
 }catch{/* save already reports errors; keep the book open */}finally{leavingReader=false;if(book&&!document.hidden&&!lifecycleAway)void readingWake.set(true)}
}
window.mangoAndroidBack=()=>{
  if(cancelOpening())return true;
  if($('reader-update')?.open)return readerUpdater.back();
  if(leavingReader){resetExitBack();return true}
  if(openingBook&&!book){resetExitBack();endReadingSession();opening++;openingBook=false;msg('');return true}
  let dialogs=Array.from(document.querySelectorAll('dialog[open]'));if(dialogs.length){resetExitBack();if(dialogs.at(-1).id==='reader-update')return readerUpdater.back();if(dialogs.at(-1).id==='deleteconfirm'&&deleteBusy)return true;dialogs.at(-1).close();return true}
  if(getSelection()?.toString()){resetExitBack();getSelection().removeAllRanges();$('capture').hidden=true;return true}
  if(document.querySelector('.headmore')?.open||(book&&readerMenu.current())){resetExitBack();if(book)chrome(false);else document.querySelector('.headmore').open=false;return true}
  if(book){resetExitBack();leaveReader();return true}
  if(!$('searchbar').hidden){resetExitBack();$('searchbar').hidden=true;return true}
  if(Date.now()<=exitPrimedUntil){resetExitBack();const id=lifecycleBookId();void lifecycleFlush(3000,id);endReadingSession();return false}
  resetExitBack();exitPrimedUntil=Date.now()+2000;let hint=$('exit-hint');if(hint)hint.hidden=false;exitHintTimer=setTimeout(resetExitBack,2000);return true
};
function chrome(force){if(!book)return;let yes=force??!readerMenu.current();if(yes){getSelection()?.removeAllRanges();quoteCapture.hide();readerMenu.show('reader-menu')}else readerMenu.close()}

on('showcontrols',()=>{if(!book)return;prefs.counterMode=prefs.counterMode==='percent'?'page':'percent';localStorage.setItem('prefs',JSON.stringify(prefs));adjustCounter()});on('quietprev',()=>turn(-1));on('quietnext',()=>turn(1));let readTap=null,suppressReadTap=0;
function readingTarget(t){return !t?.closest?.('details,button,input,a,select,textarea,label,#tools,#finder,#bm,#capture,.reader-ui-panel,[contenteditable=true],[role=button],summary,dialog,.headpopover')}
const readerReady=()=>!!book&&!openingBook&&!leavingReader&&!document.querySelector('dialog[open]');
document.addEventListener('pointerdown',e=>{if(!readerReady()||!readingTarget(e.target)||!e.isPrimary||e.button!==0)return;readTap={id:e.pointerId,x:e.clientX,y:e.clientY,at:Date.now(),moved:false};suppressReadTap=0;ignoreTapUntil=0},{passive:true});
document.addEventListener('pointermove',e=>{if(readTap&&e.pointerId===readTap.id&&Math.hypot(e.clientX-readTap.x,e.clientY-readTap.y)>10)readTap.moved=true},{passive:true});
document.addEventListener('pointercancel',()=>{suppressReadTap=Date.now()+500;readTap=null},{passive:true});
document.addEventListener('pointerup',e=>{if(readTap&&e.pointerId===readTap.id){if(readTap.moved||Date.now()-readTap.at>400)suppressReadTap=Date.now()+500;readTap=null}},{passive:true});
document.addEventListener('click',e=>{
 if(e.defaultPrevented||!readerReady()||Date.now()<suppressReadTap||Date.now()<ignoreTapUntil||getSelection().toString()||!readingTarget(e.target))return;
 bookSearch.dismiss();const x=e.clientX/Math.max(1,document.documentElement.clientWidth),b=book;
 const single=()=>{if(book!==b||!readerReady())return;
  if(x>=1/3&&x<=2/3){if(mobileReader()||readerMenu.current())chrome();return}
  if(!scrollMode()&&!pdfScrollMode()&&!(b.pdf&&pdfZoomed($('page'))))void turn(x<1/3?-1:1)
 };
 if(b.pdf&&e.target.closest('#page')){pdfGestures.click(e,single);return}single()
});
// Chromium promotes a mouse-focused button to :focus-visible after an arrow key.
 // Track real keyboard traversal separately so a reading shortcut never reveals that ring.
 const focusOrigin=document.documentElement;
 const pointerFocus=()=>{focusOrigin.dataset.focusOrigin='pointer'};
 document.addEventListener('pointerdown',pointerFocus,{capture:true,passive:true});
 document.addEventListener('keydown',e=>{if(e.key==='Tab'&&!e.ctrlKey&&!e.altKey&&!e.metaKey)focusOrigin.dataset.focusOrigin='keyboard'},true);
 function restorePointerReadingFocus(){
  if(focusOrigin.dataset.focusOrigin!=='pointer')return;
  const active=document.activeElement;
  if(active instanceof HTMLElement&&active.closest('.footline,.headmore,#reader')&&active.matches('button,summary,a,[role=button]')){
   $('page').focus({preventScroll:true})
  }
 }
function mobileReader(){return /Android|iPhone|iPad/i.test(navigator.userAgent)||(!window.__TAURI_INTERNALS__&&matchMedia('(pointer:coarse)').matches)}
document.documentElement.dataset.readerPlatform=mobileReader()?'mobile':'desktop';
// A tablet's smallest screen dimension survives rotation and keyboard resizing.
// Keep ordinary phone sheets full width; do not make a touch-capable Windows
// desktop use the mobile layout.
function updateReaderTablet(){
 const tablet=mobileReader()&&(Math.min(screen.width,screen.height)>=600||Math.min(innerWidth,innerHeight)>=600);
 document.documentElement.toggleAttribute('data-reader-tablet',tablet);
}
updateReaderTablet();window.addEventListener('resize',updateReaderTablet,{passive:true});
for(const event of ['pointerdown','keydown','wheel','touchstart','input','change']){
 document.addEventListener(event,e=>{if(readingSession&&!e.target?.closest?.('#position-status')&&(e.isTrusted||event==='input'||event==='change'))markReadingInteraction()},{capture:true,passive:true})
}
window.addEventListener('resize',()=>{if(book)markReadingInteraction()},{passive:true});
document.addEventListener('keydown',e=>{
 if(e.defaultPrevented||!book||openingBook||leavingReader||document.querySelector('dialog[open]')||e.isComposing)return;
 if(e.key==='Escape'){
  if(e.repeat){e.preventDefault();return}
  bookSearch.dismiss();
  if(!getSelection()?.isCollapsed){getSelection().removeAllRanges();e.preventDefault();return}
  e.preventDefault();restorePointerReadingFocus();
  if(readerMenu.current()&&readerMenu.current()!=='reader-menu'){readerMenu.show('reader-menu',{focus:focusOrigin.dataset.focusOrigin!=='pointer'});return}
  if(!mobileReader()&&readerMenu.current()==='reader-menu')void leaveReader();else if(readerMenu.current())readerMenu.close();else readerMenu.show('reader-menu',{focus:focusOrigin.dataset.focusOrigin!=='pointer'});return
 }
 if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest?.('input,textarea,select,[contenteditable=true],[role=listbox],[role=slider]'))return;
 if(['ArrowRight','ArrowDown','PageDown','ArrowLeft','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();restorePointerReadingFocus();void turn(['ArrowRight','ArrowDown','PageDown'].includes(e.key)?1:-1)}
 else if(e.key==='F10'){e.preventDefault();if(readerMenu.current())readerMenu.close();else readerMenu.show('reader-menu',{focus:focusOrigin.dataset.focusOrigin!=='pointer'})}
});
$('spreadpref').value=prefs.spread||'auto';$('spreadpref').onchange=e=>{let a=meta?.leaf||topAnchor();if(a&&meta)meta.leaf=a;prefs.spread=e.target.value;localStorage.setItem('prefs',JSON.stringify(prefs));if(book?.pdf&&!pdfScrollMode())void queueNavigation(async()=>{await render();adjustCounter()},{close:false});else restoreLeaf()};
new ResizeObserver(()=>{cancelAnimationFrame(leafRAF);leafRAF=requestAnimationFrame(()=>{leafRAF=0;restoreLeaf()})}).observe($('page'));mediaWide.addEventListener('change',()=>{readerMenu?.refresh();if(book?.pdf&&!pdfScrollMode())void queueNavigation(async()=>{await render();adjustCounter()},{close:false});else restoreLeaf()});
function scrollMode(){return !!book&&!book.pdf&&prefs.flow==='scroll'}
function pdfScrollMode(){return !!book?.pdf&&prefs.pdfFlow==='scroll'}
function recordPdfPosition(m){
 if(meta!==m||!pdfScrollMode())return;
 const pos=pdfVisiblePosition($('page'));if(!pos)return;
 const candidate=pos.index,before=m.idx,old=pdfPositionFraction(m),leaf=pdfPositionLeaf(candidate,pos.fraction);
 if(before===candidate&&Math.abs(old-leaf.r)<.0005){adjustCounter();return save()}
 idx=m.idx=candidate;m.y=0;m.anchor=null;m.leaf=leaf;m.readPct=pdfReadingProgress(candidate,book.pdf.numPages,leaf.r);$('section').value=idx;
 bumpPosition(m);adjustCounter();return save()
}
function renderScroll(){let p=$('page');document.body.classList.add('scroll-mode');let fragment=document.createDocumentFragment();for(let j=0;j<book.chap.length;j++){let sec=document.createElement('section');sec.dataset.chapter=j;sec.setAttribute('aria-label',book.chap[j].name);for(let n=0;n<book.chap[j].p.length;n++)sec.append(paragraph(book.chap[j].p[n],n,j));fragment.append(sec)}p.replaceChildren(fragment);restoreScroll();adjustCounter()}
function scrollLayoutKey(){let p=$('page'),c=getComputedStyle(p);return [p.clientWidth,p.clientHeight,c.fontFamily,c.fontSize,c.lineHeight].join('|')}
function restoreScroll(){if(!scrollMode())return;let p=$('page'),q=meta.leaf,section=p.querySelector('[data-chapter="'+idx+'"]'),n=q?.p!=null?section?.querySelector('[data-p="'+q.p+'"]'):section;if(!n)return;
 let offset=n.getBoundingClientRect().top-p.getBoundingClientRect().top;
 if(q?.layout===scrollLayoutKey())offset-=q.dy||0;
 else if(q?.c>0){const r=characterRange(n,q.c);if(r)offset=r.getBoundingClientRect().top-p.getBoundingClientRect().top}
 p.scrollTop+=offset
}
function recordScrollPosition(m){
 if(meta!==m||!scrollMode())return;
 const before=JSON.stringify([m.idx,m.readPct,m.leaf?.p,m.leaf?.c,m.y||0,m.anchor??null]),p=$('page'),box=p.getBoundingClientRect();m.anchor=null;
 const offset=Math.max(0,Math.round(p.scrollTop));let a=topAnchor(),e;
 // A click/resize or a scroll attempt while already at the top is not reading.
 if(offset===0&&p.scrollTop<=.5){idx=m.idx=0;$('section').value=0;m.y=0;m.readPct=0;m.leaf={p:0,c:0,chapter:0,dy:0,layout:scrollLayoutKey()}}
 else{
  for(let y=12;y<box.height;y+=18){e=document.elementFromPoint(box.left+14,box.top+y)?.closest('[data-chapter]');if(e)break}
  if(a?.chapter!=null){idx=m.idx=a.chapter;e=p.querySelector('[data-chapter="'+idx+'"]');$('section').value=idx}
  else if(e){idx=m.idx=+e.dataset.chapter;$('section').value=idx}
  if(a){let n=e?.querySelector('[data-p="'+a.p+'"]');a.dy=n?n.getBoundingClientRect().top-box.top:0;a.layout=scrollLayoutKey();m.leaf=a}
  m.y=offset;m.readPct=p.scrollTop+p.clientHeight>=p.scrollHeight-2?100:progressAt(idx,m.leaf)
 }
 if(before!==JSON.stringify([m.idx,m.readPct,m.leaf?.p,m.leaf?.c,m.y||0,m.anchor??null]))bumpPosition(m);adjustCounter();return save()
}

let stimer;
for(let event of ['wheel','touchmove']){
 $('page').addEventListener(event,e=>{if(leavingReader&&e.cancelable)e.preventDefault()},{capture:true,passive:false});
 $('page').addEventListener(event,e=>{if(!leavingReader&&readerReady()&&readingTarget(e.target)&&!(e.ctrlKey||e.metaKey))bookSearch.dismiss();if(!leavingReader&&(scrollMode()||pdfScrollMode()&&!e.ctrlKey&&!e.metaKey&&(!e.touches||e.touches.length===1)&&!pdfGestures?.suppress()))positionIntent=true},{passive:true})
}
$('page').addEventListener('pointerdown',e=>{if(!leavingReader&&(scrollMode()||pdfScrollMode()&&e.button===0&&!pdfZoomed($('page')))&&e.pointerType==='mouse')positionIntent=true},{passive:true});
$('page').addEventListener('keydown',e=>{if(!leavingReader&&(scrollMode()||pdfScrollMode())&&['ArrowDown','ArrowUp','Home','End',' ','PageDown','PageUp'].includes(e.key))positionIntent=true});
$('page').addEventListener('scroll',()=>{if(!(scrollMode()||pdfScrollMode())||!positionIntent)return;if(!navExecuting)bookSearch.dismiss();clearTimeout(stimer);let m=meta;stimer=setTimeout(()=>{if(meta!==m)return;positionIntent=false;(pdfScrollMode()?recordPdfPosition(m):recordScrollPosition(m))?.catch(()=>{})},120)});
$('flow').onchange=e=>{if(!meta||!book)return;const flow=e.target.value;
 if(book.pdf){
  void queueNavigation(async()=>{if(prefs.pdfFlow===flow)return;clearTimeout(stimer);positionIntent=false;prefs.pdfFlow=flow;localStorage.setItem('prefs',JSON.stringify(prefs));document.body.classList.toggle('pdf-continuous',pdfScrollMode());$('spreadpref').disabled=pdfScrollMode();await render();readerMenu.refresh();await save()},{close:false});return
 }void queueNavigation(async()=>{let a=meta.leaf||topAnchor();if(a)meta.leaf=a;prefs.flow=flow;localStorage.setItem('prefs',JSON.stringify(prefs));document.body.classList.toggle('scroll-mode',scrollMode());$('spreadpref').disabled=scrollMode();$('spreadpref').title=scrollMode()?'Режим страниц доступен при перелистывании':'';await render();restoreLeafNow();readerMenu.refresh();await save()},{close:false})};
let finger;let ignoreTapUntil=0;
const pdfGestures=attachPdfGestures({page:$('page'),ready:()=>!!book?.pdf&&readerReady(),ratio:point=>pdfZoomRatio($('page'),point),zoom:setPdfZoom,zoomed:()=>pdfZoomed($('page'))||pdfVerticalOverflow($('page')),interact:()=>{clearTimeout(stimer);positionIntent=false;markReadingInteraction();bookSearch.dismiss();if(readerMenu.current())chrome(false)}});
function pdfPanning(t){return book?.pdf&&(pdfZoomed($('page'))||pdfGestures.suppress())&&!!t?.closest?.('.pdf-wrap')}
document.addEventListener('touchstart',e=>{if(!readerReady()||e.touches.length!==1||scrollMode()||pdfScrollMode()||getSelection().toString()||!readingTarget(e.target)||pdfPanning(e.target)){finger=null;return}finger={x:e.touches[0].clientX,y:e.touches[0].clientY}},{passive:true});
document.addEventListener('touchcancel',()=>{finger=null},{passive:true});
document.addEventListener('touchend',e=>{if(!finger||!e.changedTouches.length)return;let t=e.changedTouches[0],dx=t.clientX-finger.x,dy=t.clientY-finger.y;finger=null;if(readerReady()&&Math.abs(dx)>64&&Math.abs(dx)>Math.abs(dy)*1.6&&!getSelection().toString()){ignoreTapUntil=Date.now()+420;void turn(dx<0?1:-1)}},{passive:true});
let wheelDelta=0,wheelAt=0,wheelLast=0;
document.addEventListener('wheel',e=>{
 if(!readerReady()||!readingTarget(e.target)||e.ctrlKey||e.metaKey||getSelection().toString()||pdfPanning(e.target))return;
 if(scrollMode()||pdfScrollMode()){if(document.body.classList.contains('chrome-open'))chrome(false);return}
 // A tall PDF in fit-width mode still scrolls vertically within its native
 // sheet. Keyboard arrows and side taps remain deliberate page navigation.
 if(book?.pdf&&pdfVerticalOverflow($('page'))&&Math.abs(e.deltaY)>=Math.abs(e.deltaX))return;
 const d=Math.abs(e.deltaY)>=Math.abs(e.deltaX)?e.deltaY:e.deltaX;if(!d)return;
 // A zoomed/tall PDF sheet can be scrolled normally until its boundary.
 if(book.pdf&&e.target?.closest?.('#page')&&Math.abs(e.deltaY)>=Math.abs(e.deltaX)){
  const p=$('page');if(d>0&&p.scrollTop+p.clientHeight<p.scrollHeight-2||d<0&&p.scrollTop>2)return
 }
 e.preventDefault();
 const now=Date.now(),unit=e.deltaMode===1?16:e.deltaMode===2?100:1;
 if(now-wheelAt>180||Math.sign(d)!==Math.sign(wheelDelta))wheelDelta=0;wheelAt=now;
 if(now-wheelLast<180)return;
 wheelDelta+=d*unit;if(Math.abs(wheelDelta)>=60){const dir=Math.sign(wheelDelta);wheelDelta=0;wheelLast=now;void turn(dir)}
},{passive:false});

function updateChapter(){let s=book?.pdf?'':book?.chap?.[idx]?.name||'',m=$('chaptermeta');m.textContent=s;m.title=s;m.setAttribute('aria-label',s?'Глава: '+s:'');m.hidden=!s}
async function updateBattery(){let b=$('batt');if(!book||!window.__TAURI_INTERNALS__){b.hidden=true;return}try{let {invoke}=await import('@tauri-apps/api/core'),n=await invoke('battery_percent');if(!Number.isInteger(n)||n<0||n>100){b.hidden=true;return}b.textContent=n+'%';b.setAttribute('aria-label','Заряд батареи '+n+' процентов');b.hidden=false}catch{b.hidden=true}}setInterval(()=>{if(!document.hidden&&book)updateBattery()},60000);
function tickClock(){
 const t=$('clockleft');if(!book){t.hidden=true;return}
 const state=timerState();
 if(state.expired){clearTimer();timerPicker?.refresh();msg('Время чтения истекло.')}
 const active=state.active,paused=state.paused;
 const val=active?countdownText(state.remaining/1000):clockText();
 t.hidden=false;t.dataset.mode=active?'timer':'clock';if(t.textContent!==val)t.textContent=val;
 if(active){t.title=paused?'Продолжить отсчёт':'Приостановить отсчёт';t.setAttribute('aria-label',t.title+'. Осталось '+val);t.setAttribute('aria-pressed',String(paused));t.removeAttribute('aria-disabled');t.tabIndex=0}
 else{t.title='Местное время';t.setAttribute('aria-label','Местное время '+val);t.removeAttribute('aria-pressed');t.setAttribute('aria-disabled','true');t.tabIndex=-1}
}
on('clockleft',()=>{if(toggleTimer()){tickClock();timerPicker?.refresh()}});
setInterval(()=>{if(!document.hidden&&book)tickClock()},1000);
// The native and DOM lifecycle signals frequently arrive together. One away/return
// cycle must enqueue one safe reading-position pull and one background flush.
let lifecycleAway=false,lastForegroundAt=performance.now(),lastBackgroundAt=-Infinity;
function lifecycleBackground({force=false}={}){
 void readingWake.set(false);const now=performance.now();if(lifecycleAway&&(!force||now-lastBackgroundAt<1000))return;
 lifecycleAway=true;lastBackgroundAt=now;markReadingInteraction();const id=lifecycleBookId();void lifecycleFlush(3000,id)
}
function lifecycleForeground({nativeForeground=false}={}){
 if(document.hidden&&!nativeForeground)return;
 if(book&&!openingBook&&!leavingReader&&!document.hidden)void readingWake.set(true);
 const now=performance.now();if(!lifecycleAway&&now-lastForegroundAt<1000)return;
 lifecycleAway=false;lastForegroundAt=now;autoSync.resume();if(book){tickClock();updateBattery();readerMenu.applyBrightness();resumeReadingPosition({force:true,nativeForeground})}
}
document.addEventListener('visibilitychange',()=>document.hidden?lifecycleBackground():lifecycleForeground());
window.addEventListener('blur',()=>lifecycleBackground());window.addEventListener('focus',()=>lifecycleForeground());
window.addEventListener('mango-native-background',()=>lifecycleBackground());window.addEventListener('mango-native-foreground',()=>lifecycleForeground({nativeForeground:true}));
window.addEventListener('online',()=>autoSync.resume());window.addEventListener('pagehide',()=>lifecycleBackground({force:true}));
window.addEventListener('pageshow',()=>lifecycleForeground());
if(window.__TAURI_INTERNALS__&&!mobileReader()){
 import('@tauri-apps/api/window').then(async({getCurrentWindow})=>{
  const win=getCurrentWindow();let closing=false;
  void win.onFocusChanged(({payload:focused})=>focused?lifecycleForeground():lifecycleBackground()).catch(()=>{});
  await win.onCloseRequested(async event=>{
   if(closing){event.preventDefault();return}closing=true;leavingReader=true;void readingWake.set(false);
   // Cancel an uncommitted book open and prevent new navigation immediately.
   if(openingBook&&!book){endReadingSession();opening++;openingBook=false}
   markReadingInteraction();try{const id=lifecycleBookId();await settleNavigationForWindowClose();await flushReadingLocally();await lifecycleFlush(3000,id);endReadingSession()}
   catch(e){event.preventDefault();closing=false;leavingReader=false;if(book&&!document.hidden&&!lifecycleAway)void readingWake.set(true);msg('Не удалось сохранить книгу перед закрытием. Повторите ещё раз.')}
  })
 }).catch(()=>{})
}
on('importbtn',()=>{if(currentScope()&&!autoSync.canAddManualFile?.()){msg(IMPORT_SCOPE_MESSAGE);return}manualPick={db,store:localStore,scope:currentScope()};$('file').click()});on('searchtoggle',()=>{$('searchbar').hidden=!$('searchbar').hidden;if(!$('searchbar').hidden)$('search').focus();else{$('search').value='';library()}});document.querySelector('.chips').onclick=e=>{let b=e.target.closest('button');if(!b)return;for(let x of document.querySelectorAll('.chips button'))x.classList.toggle('sel',x===b);library()};$('uitheme').addEventListener('change',()=>document.querySelector('.headmore').open=false);
function setupWeights(){if(!book||book.pdf)return;book.progressGeometry=makeProgressGeometry(book)}
function progressAt(ch,a){return Math.floor(textProgressAt(book?.progressGeometry,ch,a)??0)}

// The launch notice waits until the library is idle, never overlays reading or
// a modal. Lock new local actions and pause heavy exchange only after consent.
function updateLibraryIdle(){return !book&&!openingBook&&!leavingReader&&!profileSwitching&&!deleteBusy&&!$('library').hidden&&!document.querySelector('.headmore[open]')&&$('davstatus')?.dataset.state!=='busy'&&!autoSync.uploadBusy?.()}
const readerUpdater=attachReaderUpdater({
 canShow:()=>updateLibraryIdle()&&!document.activeElement?.matches('input,textarea,select,[contenteditable=true]'),
 beforeInstall:async()=>{
  if(!updateLibraryIdle())throw Error('Дождитесь завершения синхронизации, затем повторите.');
  leavingReader=true;autoSync.setReading(true);
  const unlock=()=>{leavingReader=false;autoSync.setReading(false);autoSync.resume()};
  try{await settleNavigationForWindowClose();await flushReadingLocally();await lifecycleFlush(1500,lifecycleBookId());return unlock}
  catch(e){unlock();throw e}
 }
});
const customFonts=attachReaderFonts({all:()=>op('fonts',s=>s.getAll()),put:r=>op('fonts',s=>s.put(r),true),remove:f=>op('fonts',s=>s.delete(f),true),current:()=>prefs.font||'Georgia',onChoose:f=>{prefs.font=f;localStorage.setItem('prefs',JSON.stringify(prefs))},onError:e=>msg(e),onReady:()=>style()});
installSelectMenus();
const pdfNavigation=attachPdfNavigation({current:()=>book,go});
readerMenu=attachReadingMenu({prefs,book:()=>book,index:()=>idx,go,columns:numCols,scrolling:()=>scrollMode()||pdfScrollMode(),spreadAvailable,format:()=>meta?.ext,annotations:()=>{listMarks();showAnnotationTab('bookmarks')},savePrefs:()=>localStorage.setItem('prefs',JSON.stringify(prefs)),timerOpened:()=>timerPicker?.show(),timerClosed:()=>timerPicker?.hide(),pdfTocOpened:()=>pdfNavigation.open(book,idx),pdfTocClosed:()=>pdfNavigation.close()});
timerPicker=attachTimerPicker({panel:$('reader-timer'),state:()=>timerState(),start:n=>{const ok=startTimer(n);if(ok)tickClock();return ok},stop:()=>{clearTimer();tickClock()},close:()=>readerMenu.closeAnimated()});readerMenu.refresh();
function positionBookmark(){
 if(!book||!meta)return null;
 if(book.pdf)return{idx,p:0,c:0,label:'Страница '+(idx+1)};
 let a=topAnchor()||meta.leaf||{p:0,c:0},pno=a.p||0,c=a.c||0,section=idx;
 if(scrollMode()){
   const page=$('page'),r=page.getBoundingClientRect();for(let y=10;y<r.height;y+=16){let par=document.elementFromPoint(r.left+8,r.top+y)?.closest('[data-p]');if(!par)continue;section=Number(par.closest('[data-chapter]')?.dataset.chapter??idx);pno=Number(par.dataset.p);break}
 }
 const node=$('page').querySelector((scrollMode()?'[data-chapter="'+section+'"] ':'')+'[data-p="'+pno+'"]');let label=(node?.textContent?.slice(c,c+70)||book.chap[section]?.name||'Закладка').trim();
 return {idx:section,p:pno,c,label}
}
function sameBookmark(a,b){return !!a&&!!b&&a.idx===b.idx&&a.p===b.p&&(a.c||0)===(b.c||0)}
function visibleBookmark(b){if(!book||!meta)return false;if(book.pdf)return b.idx===idx;if(!scrollMode()&&b.idx!==idx)return false;
 let page=$('page'),n=page.querySelector((scrollMode()?'[data-chapter="'+b.idx+'"] ':'')+'[data-p="'+b.p+'"]');if(!n)return false;
 const r=characterRange(n,b.c||0)?.getBoundingClientRect()||n.getBoundingClientRect(),box=page.getBoundingClientRect();
 return r.left>=box.left-2&&r.left<box.right&&r.top>=box.top-2&&r.top<box.bottom;
}
function currentBookmark(){let marks=meta?.bookmarks||[],at=positionBookmark();return marks.find(b=>sameBookmark(b,at))||marks.find(visibleBookmark)}
function updateBookmarkState(){let button=$('quietbookmark');if(!button)return;let marked=!!currentBookmark();button.setAttribute('aria-pressed',String(marked));button.setAttribute('aria-label',marked?'Убрать закладку':'Добавить закладку')}
on('quietbookmark',async()=>{if(!meta||!book)return;let at=positionBookmark();if(!at)return;meta.bookmarks??=[];let old=currentBookmark();toggleBookmark(meta,old||at);await save();updateBookmarkState();if(!$('bm').hidden)listMarks()});