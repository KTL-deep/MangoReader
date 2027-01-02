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
export function clearPaint(){
 globalThis.CSS?.highlights?.delete(highlightKey);
 for(const mark of wrapped){if(mark.parentNode){const parent=mark.parentNode;mark.replaceWith(...mark.childNodes);parent.normalize()}}
 wrapped=[];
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
 let generation=0,active=null;
 const reset=(clearField=false)=>{generation++;active=null;clearPaint();results.replaceChildren();if(clearField)field.value=''};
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
  let total=0;const parts=book.pdf?book.pdf.numPages:book.chap.length;
  for(let i=0;i<parts&&total<60;i++){
   let paragraphs,pdf=null;
   if(book.pdf){const pg=await book.pdf.getPage(i+1);if(!valid())return;
    pdf=searchablePdf((await pg.getTextContent()).items);paragraphs=[pdf.text]}
   else paragraphs=book.chap[i].p.map(p=>typeof p==='string'?p:p.text||'');
   if(!valid())return;
   for(let j=0;j<paragraphs.length&&total<60;j++){
    const s=paragraphs[j];match.lastIndex=0;let m;
    while(total<60&&(m=match.exec(s))){
     const at=m.index,to=match.lastIndex,start=pdf?pdf.dom(at):at,end=pdf?pdf.dom(to):to;
     const hit={chapter:i,p:j,start,end,text:(pdf?pdf.raw:s).slice(start,end)};
     const button=document.createElement('button'),em=document.createElement('mark');
     em.textContent=m[0];button.append(s.slice(Math.max(0,at-28),at),em,s.slice(to,to+50));
     button.onclick=()=>{if(!valid())return;onSelect(hit,()=>{if(!valid())return false;active={book,hit};return true}).catch(e=>{if(valid())message(e.message)})};
     results.append(button);total++;
    }
   }
   if(i%10===0){await new Promise(r=>setTimeout(r,0));if(!valid())return}
  }
  if(!total&&valid()){const p=document.createElement('p');p.textContent='Совпадений нет.';results.append(p)}
 }
 field.oninput=()=>reset();submit.onclick=()=>search().catch(e=>message(e.message));
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}};
 return {reset,paint};
}
