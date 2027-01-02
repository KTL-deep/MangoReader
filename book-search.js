// Book search is transient UI state. Offsets always refer to original UTF-16
// text, including when a match crosses formatting runs or wrapped lines.
export function literalMatcher(query) {
 const words=query.trim().split(/\s+/u).filter(Boolean);
 if(!words.length)return null;
 const escaped=words.map(w=>w.replace(/[.*+?^\$\{\}()|[\]\\]/g,'\\$&'));
 return new RegExp(escaped.join('\\s+'),'giu');
}

export function searchablePdf(items) {
 // PDF.js lays out nonempty item.str in order. A line break is a DOM <br>
 // (no textContent); keep it searchable without shifting the painted range.
 let text='',raw='',gaps=[];
 for(const item of items){
  if(typeof item.str!=='string')continue;
  text+=item.str;raw+=item.str;
  if(item.hasEOL){gaps.push(text.length);text+='\n'}
 }
 const dom=i=>{let lo=0,hi=gaps.length;while(lo<hi){const m=(lo+hi)>>1;if(gaps[m]<i)lo=m+1;else hi=m}return i-lo};
 return {text,raw,dom};
}

const highlightKey='mango-book-search';
let wrapped=[];
// Removing fallback wrappers must not destroy a real text selection being
// made for a quote. Restore its text offsets within the original paragraph.
function selectedOffsets(){
 const s=globalThis.getSelection?.();if(!s||s.isCollapsed||!s.anchorNode||!s.focusNode)return null;
 const par=n=>(n.nodeType===1?n:n.parentElement)?.closest('[data-p]'),p=par(s.anchorNode);
 if(!p||p!==par(s.focusNode)||!wrapped.some(m=>p.contains(m)))return null;
 const offset=(n,o)=>{const r=new Range();r.selectNodeContents(p);r.setEnd(n,o);return r.toString().length};
 return {s,p,a:offset(s.anchorNode,s.anchorOffset),f:offset(s.focusNode,s.focusOffset)}
}
function restoreOffsets(saved){
 if(!saved?.p.isConnected)return;
 const {s,p,a,f}=saved,point=n=>{const walk=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let t,last;
  while(t=walk.nextNode()){last=t;if(n<=t.length)return [t,n];n-=t.length}return last?[last,last.length]:[p,0]};
 try{s.setBaseAndExtent(...point(a),...point(f))}catch{}
}
export function clearPaint(){
 globalThis.CSS?.highlights?.delete(highlightKey);
 const selected=wrapped.length?selectedOffsets():null;
 for(const mark of wrapped){if(mark.parentNode){const parent=mark.parentNode;mark.replaceWith(...mark.childNodes);parent.normalize()}}
 wrapped=[];restoreOffsets(selected);
}
export function paintMatch(root,start,end,expected){
 clearPaint();
 if(!root||end<=start||root.textContent.slice(start,end)!==expected)return null;
 const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),runs=[];let offset=0,node;
 while(node=walk.nextNode()){const a=Math.max(0,start-offset),b=Math.min(node.length,end-offset);
  if(b>a)runs.push({node,a,b});offset+=node.length;if(offset>=end)break}
 if(!runs.length||offset<end)return null;
 const range=new Range(),first=runs[0],last=runs.at(-1);range.setStart(first.node,first.a);range.setEnd(last.node,last.b);
 if(globalThis.CSS?.highlights&&globalThis.Highlight){
  const active=new Highlight(range);active.priority=2;CSS.highlights.set(highlightKey,active);return range;
 }
 // Older WebViews: split only the exact text nodes. Never replace a quote,
 // an inline style or a PDF.js positioned text span.
 for(const {node,a,b} of runs){
  if(b<node.length)node.splitText(b);
  const piece=a?node.splitText(a):node,mark=document.createElement('mark');
  mark.className='book-search-fallback';piece.replaceWith(mark);mark.append(piece);wrapped.push(mark)
 }
 range.setStartBefore(wrapped[0]);range.setEndAfter(wrapped.at(-1));return range
}

export function attachBookSearch({field,submit,results,current,onSelect,message}){
 let generation=0,selection=0,active=null,timer=0,frame=0;
 const dismiss=()=>{active=null;clearTimeout(timer);cancelAnimationFrame(frame);timer=frame=0;clearPaint()};
 const reset=(clearField=false)=>{generation++;selection++;dismiss();results.replaceChildren();if(clearField)field.value=''};
 // Start the lifetime after navigation has settled and the real page has
 // had a paint opportunity; repainting a spread must not extend it.
 const presented=chosen=>{
  if(active!==chosen)return;
  frame=requestAnimationFrame(()=>{if(active!==chosen)return;
   frame=requestAnimationFrame(()=>{if(active!==chosen)return;frame=0;
    timer=setTimeout(()=>{if(active===chosen)dismiss()},4500)
   })
  })
 };
 const paint=(root,visibleChapter,flow)=>{
  clearPaint();if(!active||active.book!==current())return null;
  const h=active.hit,selector=active.book.pdf?'[data-pdfpage="'+h.chapter+'"] [data-p="0"]':
    flow?'[data-chapter="'+h.chapter+'"] [data-p="'+h.p+'"]':h.chapter===visibleChapter?'[data-p="'+h.p+'"]':null;
  const node=selector&&root.querySelector(selector);if(!node)return null;
  const range=paintMatch(node,h.start,h.end,h.text);return range?{node,range,start:h.start}:null;
 };
 async function search(){
  reset();const book=current(),token=generation,match=literalMatcher(field.value);if(!book||!match)return;
  const valid=()=>token===generation&&book===current();
  let total=0,textPages=0,failedPages=0;const parts=book.pdf?book.pdf.numPages:book.chap.length,progress=book.pdf&&parts>20?document.createElement('div'):null;
  if(progress){progress.className='pdf-search-status';progress.setAttribute('role','status');progress.textContent='Поиск: 0 из '+parts+' страниц';results.append(progress)}
  for(let i=0;i<parts&&total<60;i++){
   let paragraphs,pdf=null;
   if(book.pdf){if(progress&&i%10===0)progress.textContent='Поиск: '+i+' из '+parts+' страниц';
    try{const pg=await book.pdf.getPage(i+1);if(!valid())return;pdf=searchablePdf((await pg.getTextContent()).items);if(pdf.raw.trim())textPages++;paragraphs=[pdf.text]}catch{if(!valid())return;failedPages++;continue}}
   else paragraphs=book.chap[i].p.map(p=>typeof p==='string'?p:p.text||'');
   if(!valid())return;
   for(let j=0;j<paragraphs.length&&total<60;j++){
    const s=paragraphs[j];match.lastIndex=0;let m;
    while(total<60&&(m=match.exec(s))){
     const at=m.index,to=match.lastIndex,start=pdf?pdf.dom(at):at,end=pdf?pdf.dom(to):to;
     const hit={chapter:i,p:j,start,end,text:(pdf?pdf.raw:s).slice(start,end)};
     const button=document.createElement('button'),em=document.createElement('mark');
     em.textContent=m[0];if(book.pdf){const page=document.createElement('small');page.className='pdf-search-page';page.textContent='Страница '+(i+1);button.append(page)}button.append(s.slice(Math.max(0,at-28),at),em,s.slice(to,to+50));
     button.onclick=()=>{
      if(!valid())return;
      dismiss();const picked=++selection,chosen={book,hit};
      const currentPick=()=>valid()&&picked===selection;
      onSelect(hit,()=>{if(!currentPick())return false;active=chosen;return true})
       .then(ok=>{if(!currentPick()||active!==chosen)return;if(ok)presented(chosen);else dismiss()})
       .catch(e=>{if(currentPick()){dismiss();message(e.message)}})
     };
     results.append(button);total++;
    }
   }
   if(i%10===0){await new Promise(r=>setTimeout(r,0));if(!valid())return}
  }
  progress?.remove();if(!valid())return;
  if(!total){const p=document.createElement('p');p.textContent=book.pdf&&failedPages?'Поиск не нашёл совпадений; не удалось прочитать страниц: '+failedPages+'.':book.pdf&&!textPages?'В PDF нет текстового слоя. Для поиска по сканам необходимо OCR.':book.pdf&&textPages<parts?'Совпадений нет в доступном тексте. Страницы без текстового слоя: '+(parts-textPages)+'.':'Совпадений нет.';results.append(p)}
  else if(book.pdf&&(total===60||failedPages)){const m=document.createElement('small');m.className='pdf-search-status';m.textContent=(total===60?'Первые 60 совпадений. Уточните запрос.':'')+(failedPages?' Не удалось прочитать страниц: '+failedPages+'.':'');results.append(m)}
 }
 field.oninput=()=>reset();submit.onclick=()=>search().catch(e=>message(e.message));
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}};
 return {reset,paint,dismiss};
}
