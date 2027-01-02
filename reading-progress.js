// Derive shelf filters from actual place/progress, not the legacy editable
// state label or a lastRead timestamp caused simply by opening the book.
const positive=x=>Number.isFinite(x)&&x>0;
export function readingStatus(m){
 const pct=Number(m?.readPct);if(Number.isFinite(pct)&&pct>=100)return 'Прочитано';
 if(Number.isFinite(pct)&&pct>0)return 'Читаю';
 const l=m?.leaf;
 if(positive(m?.idx)||positive(m?.y)||positive(m?.anchor)||positive(l?.chapter)||positive(l?.spread)||positive(l?.r))return 'Читаю';
 // In paged mode an origin spread may contain a nonzero first visible text
 // offset (font changes, illustration/header); do not mistake it for reading.
 // A scroll anchor with a real revision and a progressed paragraph or negative
 // offset in that paragraph is evidence even when integer percent is still 0.
 if(l&&!Number.isFinite(l.spread)&&!Number.isFinite(l.r)&&positive(m?.syncPositionAt)&&(positive(l.p)||(positive(l.c)&&Number.isFinite(l.dy)&&l.dy<-.5)))return 'Читаю';
 return ''
}
export const matchesReadingFilter=(m,filter)=>filter==='Отложено'?m?.state===filter:!filter||readingStatus(m)===filter;
export const pdfPositionFraction=m=>m?.leaf?.layout==='pdf-page-v1'&&m.leaf.chapter===m.idx&&Number.isFinite(m.leaf.r)?Math.max(0,Math.min(1,m.leaf.r)):0;
export const pdfPositionLeaf=(idx,fraction=0)=>({chapter:idx,p:0,c:0,r:Math.round(Math.max(0,Math.min(1,Number(fraction)||0))*10000)/10000,layout:'pdf-page-v1'});
export function pdfReadingProgress(index,total,fraction=0){
 if(!Number.isFinite(index)||index<0||!Number.isFinite(total)||total<=1)return 0;
 if(index>=total-1)return 100;
 return Math.min(99,Math.max(0,Math.floor(100*(index+Math.max(0,Math.min(1,Number(fraction)||0)))/(total-1))))
}
// Preserve the integer synchronized progress protocol, but derive display
// precision from the existing character anchor or exact PDF sheet. The
// geometry is local, immutable for this book hash, and is never synchronized.
export function makeProgressGeometry(book){
 if(!book||book.pdf)return null;
 let total=0,entries=0;
 const chapters=book.chap.map(c=>{const base=total,ends=[0];for(const p of c.p){total+=Math.max(1,typeof p==='string'?p.length:p.text?.length||1);ends.push(total-base);entries++}return{base,ends}});
 return {version:1,total,entries,chapters}
}
export const cacheableGeometry=g=>g?.version===1&&Number.isSafeInteger(g.entries)&&g.entries>=0&&g.entries<=50000&&Number.isSafeInteger(g.total)&&g.total>0&&Array.isArray(g.chapters)&&g.chapters.length<=50000?g:null;
export function textProgressAt(geometry,ch,a){
 if(geometry?.version!==1||!Number.isFinite(geometry.total)||geometry.total<=0)return null;
 const w=geometry.chapters?.[ch];if(!w||!Number.isFinite(w.base)||!Array.isArray(w.ends))return null;
 const p=a?.p??0,c=a?.c??0;
 if(!Number.isInteger(p)||p<0||p>=w.ends.length-1||!Number.isFinite(c)||c<0)return null;
 const start=w.ends[p],end=w.ends[p+1];if(!Number.isFinite(start)||!Number.isFinite(end))return null;
 return Math.max(0,Math.min(99.9,100*(w.base+start+Math.min(c,end-start))/geometry.total))
}
const validPercent=v=>Math.max(0,Math.min(100,Number(v)||0));
export const progressAnchorKey=m=>JSON.stringify([m?.idx??0,m?.y??0,m?.readPct??0,m?.leaf?.p??null,m?.leaf?.c??null,m?.leaf?.chapter??null,m?.leaf?.spread??null,m?.leaf?.r??null]);
export function preciseReadingProgress(m,geometry=m?.progressGeometry){
 const raw=validPercent(m?.readPct);if(raw>=100)return 100;
 if(!raw&&!readingStatus(m))return 0;
 if(String(m?.ext).toLowerCase()==='pdf'&&Number.isInteger(m.idx)&&Number.isInteger(m.parts)&&m.parts>1)return Math.max(0,Math.min(99.9,100*(m.idx+pdfPositionFraction(m))/(m.parts-1)));
 // The chapter/paragraph/character anchor is authoritative. If a legacy row
 // has only its integer percent, do not invent sub-percent precision.
 const detail=(m?.leaf&&Number.isInteger(m.leaf.p)||m?.idx>0)?textProgressAt(geometry,m.idx??0,m.leaf):null;
 if(detail!==null&&detail>=Math.floor(raw)-.05&&detail<Math.floor(raw)+1.05)return detail;
 const measured=m?.progressMeasurement;
 if(measured?.key===progressAnchorKey(m)&&Number.isFinite(measured.value)&&Math.floor(measured.value)===Math.floor(raw))return Math.min(99.9,Math.max(0,measured.value));
 return Math.min(99.9,raw)
}
export function displayedProgress(value){
 const n=validPercent(value),rounded=n>=100?100:Math.min(99.9,Math.round(n*10)/10);
 return rounded.toFixed(1).replace('.',',')
}
