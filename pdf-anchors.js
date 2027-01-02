// Stable coordinates in the *displayed, intrinsically rotated* PDF page.
// Independent of viewport, zoom, UI theme and the private local file path.
const unit=n=>Math.max(0,Math.min(1,n)),round=n=>Math.round(n*1e6)/1e6;
export function cleanPdfRects(value){
 if(!Array.isArray(value))return [];
 const out=[],seen=new Set();
 for(const a of value.slice(0,128)){
  if(!Array.isArray(a)||a.length!==4||!a.every(Number.isFinite)||a[2]<=0||a[3]<=0)continue;
  const x=unit(a[0]),y=unit(a[1]),r=unit(a[0]+a[2]),b=unit(a[1]+a[3]);if(r-x<1e-6||b-y<1e-6)continue;
  const rect=[x,y,r-x,b-y].map(round),key=rect.join(',');if(!seen.has(key)){seen.add(key);out.push(rect)}
 }
 return out;
}
export function capturePdfRects(sheet,range){
 if(!sheet||!range)return [];const s=sheet.getBoundingClientRect();if(!s.width||!s.height)return [];
 return cleanPdfRects(Array.from(range.getClientRects(),r=>[(r.left-s.left)/s.width,(r.top-s.top)/s.height,r.width/s.width,r.height/s.height]));
}
export function pdfRectBounds(rects){
 const a=cleanPdfRects(rects);if(!a.length)return null;
 const x=Math.min(...a.map(r=>r[0])),y=Math.min(...a.map(r=>r[1])),right=Math.max(...a.map(r=>r[0]+r[2])),bottom=Math.max(...a.map(r=>r[1]+r[3]));return {x,y,right,bottom};
}
