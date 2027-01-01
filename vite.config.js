import {defineConfig} from 'vite';
import {cpSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
// Bundle official local PDF.js decoder/font assets (including upstream notices).
// They are never downloaded at reading time. Regenerated from locked dependencies.
let root,output;
export default defineConfig({plugins:[{
 name:'reader-runtime-and-legal-assets',
 apply:'build',
 configResolved(config){root=config.root;output=resolve(root,config.build.outDir)},
 closeBundle(){
  const target=resolve(output,'pdf-runtime');mkdirSync(target,{recursive:true});
  for(const name of ['cmaps','standard_fonts','wasm','iccs'])cpSync(resolve(root,'node_modules','pdfjs-dist',name),resolve(target,name),{recursive:true});
  const legal=resolve(output,'legal');mkdirSync(legal,{recursive:true});
  for(const name of ['LICENSE','THIRD-PARTY.md'])cpSync(resolve(root,name),resolve(legal,name));
  cpSync(resolve(root,'licenses'),resolve(legal,'licenses'),{recursive:true});
 }
}]});
