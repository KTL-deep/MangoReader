// Selection popover geometry works with CSS columns, scrolling and PDF text spans.
const limit=(n,min,max)=>Math.min(max,Math.max(min,n));
export function quotePlacement({rects,page,viewport,button,footerTop=Infinity}){
 const left=Math.max(viewport.left+10,page.left-12),right=Math.min(viewport.right-10,page.right+12);
 const top=Math.max(viewport.top+10,page.top),bottom=Math.min(viewport.bottom-10,page.bottom,footerTop-6);
 if(button.width>right-left||button.height>bottom-top)return null;
 const visible=rects.map(r=>({left:Math.max(r.left,page.left,viewport.left),right:Math.min(r.right,page.right,viewport.right),top:Math.max(r.top,page.top,viewport.top),bottom:Math.min(r.bottom,page.bottom,viewport.bottom)})).filter(r=>r.right-r.left>.5&&r.bottom-r.top>.5);
 if(!visible.length)return null;
 const first=visible[0],last=visible.at(-1),gap=16;
 // Prefer beneath the selection to avoid the platform's selection actions.
 const below=last.bottom+gap,above=first.top-gap-button.height;
 const side=below+button.height<=bottom?'below':above>=top?'above':below-top<bottom-above?'above':'below';
 const anchor=side==='above'?first:last;
 return {left:limit((anchor.left+anchor.right-button.width)/2,left,right-button.width),top:limit(side==='above'?above:below,top,bottom-button.height),side};
}
export function attachQuoteCapture({capture,page,available}){
 let frame=0;
 function hide(){cancelAnimationFrame(frame);frame=0;capture.hidden=true}
 function refresh(){
  frame=0;const selection=getSelection();
  if(!available()||!selection||selection.isCollapsed||!selection.rangeCount){if(!capture.contains(document.activeElement))hide();return}
  const range=selection.getRangeAt(0);if(!page.contains(range.startContainer)||!page.contains(range.endContainer)){hide();return}
  const vv=window.visualViewport,viewport={left:vv?.offsetLeft||0,top:vv?.offsetTop||0,right:(vv?.offsetLeft||0)+(vv?.width||innerWidth),bottom:(vv?.offsetTop||0)+(vv?.height||innerHeight)};
  // Measure the actual pill before placement. Do not let an offscreen text
  // selection produce a stray action at the last remembered position.
  capture.hidden=false;const size=capture.getBoundingClientRect();
  const q=quotePlacement({rects:[...range.getClientRects()],page:page.getBoundingClientRect(),viewport,button:{width:size.width,height:size.height},footerTop:document.querySelector('.footline')?.getBoundingClientRect().top??Infinity});
  if(!q){hide();return}
  capture.style.left=q.left+'px';capture.style.top=q.top+'px';capture.dataset.anchor=q.side;
 }
 function queue(){cancelAnimationFrame(frame);frame=requestAnimationFrame(refresh)}
 page.addEventListener('scroll',queue,{passive:true});window.addEventListener('resize',queue,{passive:true});
 window.visualViewport?.addEventListener('resize',queue,{passive:true});window.visualViewport?.addEventListener('scroll',queue,{passive:true});
 return {queue,hide};
}
