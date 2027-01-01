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
export function pdfReadingProgress(index,total){
 if(!positive(index)||!Number.isFinite(total)||total<=1)return 0;
 if(index>=total-1)return 100;
 return Math.min(99,Math.max(0,Math.floor(100*index/(total-1))))
}
export function displayedProgress(value){
 const n=Number(value)||0;return n>=100?100:Math.min(99,Math.max(0,Math.floor(n)))
}
