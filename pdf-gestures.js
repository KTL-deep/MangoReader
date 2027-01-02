// Gestures are attached only to the PDF surface; the text reader keeps its
// existing tap/swipe and selection behavior.
export function attachPdfGestures({page,ready,ratio,zoom,zoomed,interact}){
 let pinch=null,lastTap=null,tapTimer=0,pan=null,suppress=0,lastDoubleAt=0;
 const clamp=x=>Math.round(Math.max(.35,Math.min(5,x))*1000)/1000;
 const distance=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
 const center=t=>({x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2});
 const stopTap=()=>{clearTimeout(tapTimer);tapTimer=0;lastTap=null};
 const reset=()=>{stopTap();pinch=pan=null;suppress=lastDoubleAt=0};
 page.addEventListener('touchstart',e=>{
  if(!ready()||e.touches.length!==2)return;stopTap();interact();getSelection()?.removeAllRanges();
  pinch={distance:Math.max(1,distance(e.touches)),ratio:ratio(center(e.touches)),point:center(e.touches),last:null};
  suppress=Date.now()+500;if(e.cancelable)e.preventDefault()
 },{passive:false});
 page.addEventListener('touchmove',e=>{
  if(!pinch||e.touches.length!==2||!ready())return;if(e.cancelable)e.preventDefault();
  const point=center(e.touches),value=clamp(pinch.ratio*distance(e.touches)/pinch.distance);
  pinch.last=value;pinch.point=point;suppress=Date.now()+500;zoom(value,{point,deferRaster:true})
 },{passive:false});
 function finishPinch(){if(!pinch)return;const {last,point}=pinch;pinch=null;suppress=Date.now()+500;if(last!=null&&ready())zoom(last,{point})}
 page.addEventListener('touchend',finishPinch,{passive:true});page.addEventListener('touchcancel',finishPinch,{passive:true});
 page.addEventListener('wheel',e=>{
  if(!ready()||!(e.ctrlKey||e.metaKey))return;stopTap();interact();e.preventDefault();
  const point={x:e.clientX,y:e.clientY},unit=e.deltaMode===1?16:e.deltaMode===2?100:1;
  zoom(clamp(ratio(point)*Math.exp(-e.deltaY*unit/450)),{point});
 },{passive:false});
 // A mouse drag on blank paper pans the zoomed sheet. Native text spans
 // still support selection, and a middle-button drag pans anywhere.
 page.addEventListener('pointerdown',e=>{
  if(!ready()||!zoomed()||e.pointerType!=='mouse'||(e.button!==0&&e.button!==1)||e.button===0&&e.target.closest('.pdf-textlayer span'))return;
  const wrap=e.target.closest('.pdf-wrap');if(!wrap)return;
  pan={id:e.pointerId,x:e.clientX,y:e.clientY,left:wrap.scrollLeft,top:page.scrollTop,wrap,moved:false};if(e.button===1)e.preventDefault()
 });
 page.addEventListener('pointermove',e=>{
  if(pan?.id!==e.pointerId||!ready())return;
  const dx=e.clientX-pan.x,dy=e.clientY-pan.y;
  if(!pan.moved&&Math.hypot(dx,dy)<6)return;
  if(!pan.moved){pan.moved=true;interact();stopTap();getSelection()?.removeAllRanges();page.setPointerCapture?.(e.pointerId)}
  e.preventDefault();pan.wrap.scrollLeft=pan.left-dx;page.scrollTop=pan.top-dy;suppress=Date.now()+300
 });
 function endPan(e){if(pan?.id!==e.pointerId)return;if(pan.moved)suppress=Date.now()+400;pan=null}
 for(const name of ['pointerup','pointercancel','lostpointercapture'])page.addEventListener(name,endPan);
 function doubleZoom(p){stopTap();lastDoubleAt=performance.now();interact();getSelection()?.removeAllRanges();zoom(ratio(p)>1.08?'page':clamp(Math.max(2,ratio(p)*2)),{point:p})}
 // Desktop WebView may select nearby text on the second click even when the
 // pointer is over blank paper. Keep literal word double-selection on spans;
 // support native dblclick on the rest of the sheet without double zooming.
 page.addEventListener('dblclick',e=>{
  if(!ready()||Date.now()<suppress||e.target.closest('.pdf-textlayer span')||performance.now()-lastDoubleAt<350)return;
  e.preventDefault();e.stopPropagation();doubleZoom({x:e.clientX,y:e.clientY})
 });
 function click(e,single){
  if(!ready()||Date.now()<suppress||pinch)return true;
  const p={x:e.clientX,y:e.clientY},at=performance.now(),prev=lastTap;
  if(prev&&at-prev.at<300&&Math.hypot(p.x-prev.x,p.y-prev.y)<42){
   doubleZoom(p);return true
  }
  stopTap();lastTap={...p,at};tapTimer=setTimeout(()=>{lastTap=null;tapTimer=0;if(ready())single()},300);return true
 }
 return {click,reset,suppress:()=>Date.now()<suppress||!!pinch}
}
