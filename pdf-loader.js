let pdfRuntime;
async function getRuntime(){
 if(!pdfRuntime)pdfRuntime=(async()=>{const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');const w=await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');pdfjs.GlobalWorkerOptions.workerSrc=w.default;return pdfjs})();
 try{return await pdfRuntime}catch(e){pdfRuntime=null;throw e}
}
export async function openPdf(bytes){
 let task;
 try{
  const pdfjs=await getRuntime(),base=new URL('pdf-runtime/',document.baseURI).href;
  // Core renderer only: no viewer/scripting manager, explicit XFA disable,
  // all resources local, and application CSP disallows inline/eval scripts.
  task=pdfjs.getDocument({data:bytes,useSystemFonts:true,enableXfa:false,
   cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',
   isOffscreenCanvasSupported:false,isImageDecoderSupported:false});
  const doc=await task.promise;
  // PDF.js 6 removed PDFDocumentProxy.destroy(); the loading task now owns
  // worker teardown. Keep the reader's existing disposal interface and make
  // it idempotent, including calls from the synchronous library transition.
  if(typeof doc.destroy!=='function'){
   let disposal;Object.defineProperty(doc,'destroy',{value:()=>disposal??=Promise.resolve().then(()=>task.destroy()).catch(()=>{})});
  }
  return doc
 }catch(e){try{await task?.destroy()}catch{}
  if(e?.name==='PasswordException')throw Error('Этот PDF защищён паролем. Откройте копию без пароля.');
  if(e?.name==='InvalidPDFException')throw Error('Этот PDF повреждён или имеет неподдерживаемый формат.');
  throw Error('Не удалось открыть PDF: '+(e?.message||String(e)));
 }
}
