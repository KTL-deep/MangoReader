/** Measure actual chapter page counts in the current layout, independent from the visible content.
 * The current page is measured by the real reader; other chapters are laid out in an offscreen inert article.
 */
let running=null,serial=0;
export function cancelPagination(){serial++;running=null;document.querySelector('.pagination-measure')?.remove()}
export function requestPagination({book,meta,idx,columns,measureCurrent,renderParagraph,onReady}){
 const page=document.getElementById('page'),rect=page.getBoundingClientRect(),cs=getComputedStyle(page);
 if(rect.width<=0||rect.height<=0)return null;
 const n=columns,gap=parseFloat(cs.columnGap)||0,w=page.clientWidth,step=(w+gap)/n;
 const key=[meta.id,n,rect.width,rect.height,cs.fontFamily,cs.fontSize,cs.lineHeight,cs.columnGap].join('|');
 if(running?.key===key){if(running.counts){running.counts[idx]=measureCurrent();return running.counts}return null}
 cancelPagination();const token=serial;running={key,counts:null};
 const actual=measureCurrent(),counts=new Array(book.chap.length);counts[idx]=actual;
 if(book.chap.length===1){running.counts=counts;return counts}
 (async()=>{
  await document.fonts.ready;
  for(let j=0;j<book.chap.length;j++){
   if(j===idx)continue;if(token!==serial)return;
   const node=document.createElement('article');node.className='pagination-measure';node.setAttribute('aria-hidden','true');node.inert=true;
   Object.assign(node.style,{position:'fixed',left:'-100000px',top:'0',visibility:'hidden',pointerEvents:'none',width:rect.width+'px',height:rect.height+'px',maxWidth:'none',margin:'0',boxSizing:cs.boxSizing,padding:cs.padding,overflow:'hidden',columnCount:String(n),columnGap:cs.columnGap,columnFill:'auto',fontFamily:cs.fontFamily,fontSize:cs.fontSize,lineHeight:cs.lineHeight});
   try{
    let f=document.createDocumentFragment();for(let i=0;i<book.chap[j].p.length;i++)f.append(renderParagraph(book.chap[j].p[i],i,j));node.append(f);document.body.append(node);
    const images=[...node.querySelectorAll('img')];if(images.length){
      for(const image of images)image.loading='eager';
      await Promise.all(images.map(i=>i.decode?.().catch(()=>{})||Promise.resolve()));
    }
    if(token!==serial)return;
    const c=Math.max(n,Math.round((node.scrollWidth+gap)/step));counts[j]=n===2&&c%2?c+1:c;
   }finally{node.remove()}
   await new Promise(r=>setTimeout(r,0));
  }
  if(token===serial&&running?.key===key){running.counts=counts;onReady()}
 })().catch(()=>{if(token===serial&&running?.key===key){running.counts=null}});
 return null;
}
