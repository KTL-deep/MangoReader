import {thumbnail,pdfThumb} from './covers.js';import {richBlocks,imagePool} from './rich.js';import {unzipSync} from 'fflate';
import {openPdf} from './pdf-loader.js';
const select=(e,n)=>Array.from(e.getElementsByTagNameNS('*',n)),txt=(e,n)=>select(e,n)[0]?.textContent.trim()||'';
// EPUB 2 content often declares XHTML 1.x external DTDs. Never pass any
// external declaration to DOMParser: allowlist the published identifiers and
// strip the declaration before parsing, with no DTD resolution or network I/O.
const XHTML_DTDS=new Map([
 ['-//W3C//DTD XHTML 1.0 Strict//EN','/TR/xhtml1/DTD/xhtml1-strict.dtd'],
 ['-//W3C//DTD XHTML 1.0 Transitional//EN','/TR/xhtml1/DTD/xhtml1-transitional.dtd'],
 ['-//W3C//DTD XHTML 1.0 Frameset//EN','/TR/xhtml1/DTD/xhtml1-frameset.dtd'],
 ['-//W3C//DTD XHTML 1.1//EN','/TR/xhtml11/DTD/xhtml11.dtd'],
 ['-//W3C//DTD XHTML Basic 1.0//EN','/TR/xhtml-basic/xhtml-basic10.dtd'],
 ['-//W3C//DTD XHTML Basic 1.1//EN','/TR/xhtml-basic/xhtml-basic11.dtd'],
 ['-//W3C//DTD XHTML 1.1 plus MathML 2.0//EN','/Math/DTD/mathml2/xhtml-math11-f.dtd']
]);
const XHTML_DTD_PATHS=new Set(XHTML_DTDS.values());
// The standard HTML 4 named character set is also used by XHTML 1.x.
// Only these literal character replacements are allowed, never arbitrary XML entities.
const XHTML_ENTITIES={"AElig":198,"Aacute":193,"Acirc":194,"Agrave":192,"Alpha":913,"Aring":197,"Atilde":195,"Auml":196,"Beta":914,"Ccedil":199,"Chi":935,"Dagger":8225,"Delta":916,"ETH":208,"Eacute":201,"Ecirc":202,"Egrave":200,"Epsilon":917,"Eta":919,"Euml":203,"Gamma":915,"Iacute":205,"Icirc":206,"Igrave":204,"Iota":921,"Iuml":207,"Kappa":922,"Lambda":923,"Mu":924,"Ntilde":209,"Nu":925,"OElig":338,"Oacute":211,"Ocirc":212,"Ograve":210,"Omega":937,"Omicron":927,"Oslash":216,"Otilde":213,"Ouml":214,"Phi":934,"Pi":928,"Prime":8243,"Psi":936,"Rho":929,"Scaron":352,"Sigma":931,"THORN":222,"Tau":932,"Theta":920,"Uacute":218,"Ucirc":219,"Ugrave":217,"Upsilon":933,"Uuml":220,"Xi":926,"Yacute":221,"Yuml":376,"Zeta":918,"aacute":225,"acirc":226,"acute":180,"aelig":230,"agrave":224,"alefsym":8501,"alpha":945,"amp":38,"and":8743,"ang":8736,"aring":229,"asymp":8776,"atilde":227,"auml":228,"bdquo":8222,"beta":946,"brvbar":166,"bull":8226,"cap":8745,"ccedil":231,"cedil":184,"cent":162,"chi":967,"circ":710,"clubs":9827,"cong":8773,"copy":169,"crarr":8629,"cup":8746,"curren":164,"dArr":8659,"dagger":8224,"darr":8595,"deg":176,"delta":948,"diams":9830,"divide":247,"eacute":233,"ecirc":234,"egrave":232,"empty":8709,"emsp":8195,"ensp":8194,"epsilon":949,"equiv":8801,"eta":951,"eth":240,"euml":235,"euro":8364,"exist":8707,"fnof":402,"forall":8704,"frac12":189,"frac14":188,"frac34":190,"frasl":8260,"gamma":947,"ge":8805,"gt":62,"hArr":8660,"harr":8596,"hearts":9829,"hellip":8230,"iacute":237,"icirc":238,"iexcl":161,"igrave":236,"image":8465,"infin":8734,"int":8747,"iota":953,"iquest":191,"isin":8712,"iuml":239,"kappa":954,"lArr":8656,"lambda":955,"lang":9001,"laquo":171,"larr":8592,"lceil":8968,"ldquo":8220,"le":8804,"lfloor":8970,"lowast":8727,"loz":9674,"lrm":8206,"lsaquo":8249,"lsquo":8216,"lt":60,"macr":175,"mdash":8212,"micro":181,"middot":183,"minus":8722,"mu":956,"nabla":8711,"nbsp":160,"ndash":8211,"ne":8800,"ni":8715,"not":172,"notin":8713,"nsub":8836,"ntilde":241,"nu":957,"oacute":243,"ocirc":244,"oelig":339,"ograve":242,"oline":8254,"omega":969,"omicron":959,"oplus":8853,"or":8744,"ordf":170,"ordm":186,"oslash":248,"otilde":245,"otimes":8855,"ouml":246,"para":182,"part":8706,"permil":8240,"perp":8869,"phi":966,"pi":960,"piv":982,"plusmn":177,"pound":163,"prime":8242,"prod":8719,"prop":8733,"psi":968,"quot":34,"rArr":8658,"radic":8730,"rang":9002,"raquo":187,"rarr":8594,"rceil":8969,"rdquo":8221,"real":8476,"reg":174,"rfloor":8971,"rho":961,"rlm":8207,"rsaquo":8250,"rsquo":8217,"sbquo":8218,"scaron":353,"sdot":8901,"sect":167,"shy":173,"sigma":963,"sigmaf":962,"sim":8764,"spades":9824,"sub":8834,"sube":8838,"sum":8721,"sup":8835,"sup1":185,"sup2":178,"sup3":179,"supe":8839,"szlig":223,"tau":964,"there4":8756,"theta":952,"thetasym":977,"thinsp":8201,"thorn":254,"tilde":732,"times":215,"trade":8482,"uArr":8657,"uacute":250,"uarr":8593,"ucirc":251,"ugrave":249,"uml":168,"upsih":978,"upsilon":965,"uuml":252,"weierp":8472,"xi":958,"yacute":253,"yen":165,"yuml":255,"zeta":950,"zwj":8205,"zwnj":8204};
const XML_PREDEFINED=new Set(['amp','lt','gt','apos','quot']);
const neutralXML=s=>s.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g,m=>' '.repeat(m.length));
function standardXhtmlDeclaration(text){
 const m=/^<!DOCTYPE\s+html(?:\s+(PUBLIC|SYSTEM)\s+(["'])([^"']*)\2(?:\s+(["'])([^"']*)\4)?)?\s*>/i.exec(text);
 if(!m)return null;
 if(!m[1])return m[0];
 const mode=m[1].toUpperCase(),uri=mode==='PUBLIC'?m[5]:m[3];
 if(!uri||mode==='SYSTEM'&&m[5]!==undefined)return null;
 // Exact origin and path; no query, fragment, credentials or arbitrary hosts.
 const path=/^https?:\/\/www\.w3\.org(\/[A-Za-z0-9._/-]+)$/i.exec(uri)?.[1];
 if(!path||!XHTML_DTD_PATHS.has(path))return null;
 if(mode==='PUBLIC'&&XHTML_DTDS.get(m[3].trim().replace(/\s+/g,' '))!==path)return null;
 return m[0];
}
function xml(s,kind='generic',label='XML книги'){
 const neutral=neutralXML(s),declarations=[...neutral.matchAll(/<!DOCTYPE\b/gi)];
 if(declarations.length){
  const at=declarations[0].index,known=kind==='xhtml'&&declarations.length===1&&!neutral.slice(0,at).trim()?standardXhtmlDeclaration(s.slice(at)):null;
  if(!known)throw Error(label+': неподдерживаемый DOCTYPE/DTD. Внешние и пользовательские сущности запрещены.');
  s=s.slice(0,at)+s.slice(at+known.length);
 }
 if(/<!DOCTYPE\b|<!ENTITY\b/i.test(neutralXML(s)))throw Error(label+': неподдерживаемый DOCTYPE/DTD. Сущности запрещены.');
 if(kind==='xhtml'){
  s=s.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|&([A-Za-z][A-Za-z0-9]*);/g,(raw,name)=>{
   if(!name||XML_PREDEFINED.has(name)||!Object.hasOwn(XHTML_ENTITIES,name))return raw;
   return '&#'+XHTML_ENTITIES[name]+';';
  });
 }
 let d=new DOMParser().parseFromString(s,'application/xml');
 if(d.querySelector('parsererror'))throw Error(label+': повреждён XML или используется неизвестная сущность.');
 return d;
}
function decode(b,isXML=false){
 // XML permits UTF-8/UTF-16; inspect BOM and byte order before reading declaration.
 const utf16=b[0]===0xff&&b[1]===0xfe||b[1]===0&&b[0]===0x3c?'utf-16le':b[0]===0xfe&&b[1]===0xff||b[0]===0&&b[1]===0x3c?'utf-16be':null;
 const head=new TextDecoder(utf16||'utf-8').decode(b.slice(0,512));
 const declared=/^\s*<\?xml\s+[^?]*?\bencoding\s*=\s*["']([A-Za-z0-9._-]+)["']/i.exec(head)?.[1];
 try{return new TextDecoder(utf16||declared||'utf-8',{fatal:true}).decode(b)}
 catch{if(isXML&&(utf16||declared))throw Error('Не удалось декодировать XML книги: проверьте кодировку.');return new TextDecoder('windows-1251').decode(b)}
}
const zipSafe=name=>typeof name==='string'&&name.length>0&&name.length<=4096&&!name.startsWith('/')&&!/[\x00-\x1f\\:]/.test(name)&&!name.split('/').includes('..');
function archive(b){
 let size=0,count=0;
 try{return unzipSync(b,{filter:f=>{if(++count>8000||f.originalSize>32e6||(size+=f.originalSize)>100e6)throw Error('Архив слишком большой');return zipSafe(f.name)}})}
 catch(e){if(e?.message==='Архив слишком большой')throw e;throw Error('Повреждён ZIP-архив книги.')}
}
function normalizeZipPath(name){if(!zipSafe(name))return null;const p=name.split('/').filter(x=>x&&x!=='.').join('/');return p||null}
function zipIndex(z){
 const map=new Map();
 for(const [name,bytes] of Object.entries(z)){
  if(name.endsWith('/'))continue;
  const key=normalizeZipPath(name);if(!key)continue;
  if(map.has(key))throw Error('Архив EPUB содержит неоднозначные пути.');
  map.set(key,bytes);
 }
 return map;
}
function decodedZipPath(raw){
 try{const segments=raw.split('/').map(decodeURIComponent);if(segments.some(s=>/[\\/:\x00-\x1f]/.test(s)||s==='..'))return null;return normalizeZipPath(segments.join('/'))}
 catch{return null}
}
function selectRoot(index,raw){
 const exact=normalizeZipPath(raw),decoded=decodedZipPath(raw);
 return exact&&index.has(exact)?exact:decoded&&index.has(decoded)?decoded:null;
}
const localURL=key=>new URL('https://book.invalid/'+key.split('/').map(encodeURIComponent).join('/'));
function resolveZip(index,ref,base){
 if(typeof ref!=='string'||!ref.trim()||/[\\\x00-\x1f]/.test(ref))return null;
 ref=ref.trim();if(/^[A-Za-z][A-Za-z0-9+.-]*:|^\/\//.test(ref))return null;
 const raw=ref.split(/[?#]/,1)[0];
 // Resolve each URI segment against the actual ZIP path. Unlike URL's
 // dot-segment normalization, reject traversal beyond the archive root and
 // encoded separators even when a literal matching ZIP entry exists.
 const existing=decodedZipPath(base.pathname.slice(1));
 if(!existing)return null;if(!raw)return index.has(existing)?{key:existing,url:localURL(existing)}:null;
 const stack=raw.startsWith('/')?[]:existing.split('/').slice(0,-1);
 try{
  for(const segment of raw.split('/')){
   const part=decodeURIComponent(segment);
   if(/[\\/:\x00-\x1f]/.test(part))return null;
   if(!part||part==='.')continue;
   if(part==='..'){if(!stack.length)return null;stack.pop();continue}
   stack.push(part);
  }
 }catch{return null}
 const key=normalizeZipPath(stack.join('/'));
 return key&&index.has(key)?{key,url:localURL(key)}:null;
}
const blockNames=new Set('p h1 h2 h3 h4 h5 h6 li blockquote pre v subtitle'.split(' '));
function blocks(e){let out=[];function visit(n){if(n.nodeType!==1)return;let name=n.localName.toLowerCase();if(['script','style','head','binary','description','object','iframe','svg','nav'].includes(name))return;if(blockNames.has(name)){let s=n.textContent.trim();if(s)out.push(s);return}for(let c of n.children)visit(c)}visit(e);return out}
export async function readFile(file){
 let rawName=file.name||'Документ',ext=rawName.split('.').pop().toLowerCase(),header=new TextDecoder('latin1').decode(await file.slice(0,1024).arrayBuffer()),validPdf=header.includes('%PDF-');
 if(validPdf||file.type==='application/pdf')ext='pdf';
 if(ext==='pdf'&&!validPdf)throw Error('Файл не содержит корректной сигнатуры PDF.');
 let max=ext==='pdf'?128e6:64e6;if(file.size>max)throw Error('Размер файла '+(file.size/1e6).toFixed(1)+' МБ. Допустимо до '+(max/1e6)+' МБ.');
 let b=new Uint8Array(await file.arrayBuffer()),title=rawName.replace(/\.[^.]+$/,''),author='',chap=[],pool=imagePool(),cover=null;
try{if(/\.fb2\.zip$/i.test(file.name)){let entries=archive(b),fs=Object.keys(entries).filter(k=>k.toLowerCase().endsWith('.fb2'));if(fs.length!==1)throw Error('Нужен архив с одной книгой FB2');b=entries[fs[0]];ext='fb2'}if(ext==='cbz'){let z=archive(b),keys=Object.keys(z).filter(k=>/\.(jpe?g|png|gif|webp)$/i.test(k)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));for(let k of keys){let url=pool.get(k,z[k]);if(!url)throw Error('Не удалось открыть изображение CBZ в пределах лимита памяти');if(!cover)cover=await thumbnail(url);chap.push({name:'Страница '+(chap.length+1),p:[{type:'image',url,alt:k.split('/').pop()}]})}}else if(ext==='epub'){
 const z=archive(b),index=zipIndex(z);
 const get=(key,kind='generic')=>{let bytes=index.get(key);if(!bytes)throw Error('Не найден раздел EPUB: '+key);return xml(decode(bytes,true),kind,'EPUB '+key)};
 const container=get('META-INF/container.xml'),roots=select(container,'rootfile');
 const orderedRoots=[...roots.filter(r=>r.getAttribute('media-type')==='application/oebps-package+xml'),...roots.filter(r=>r.getAttribute('media-type')!=='application/oebps-package+xml')];
 const path=orderedRoots.map(r=>r.getAttribute('full-path')).filter(Boolean).map(r=>selectRoot(index,r)).find(Boolean);
 if(!path)throw Error('Не найден пакет OPF, указанный в container.xml.');
 const opf=get(path),metadata=select(opf,'metadata')[0]||opf,base=localURL(path);
 title=txt(metadata,'title')||title;author=txt(metadata,'creator');
 const items=new Map(select(opf,'item').map(i=>[i.getAttribute('id'),i]));
 const coverId=select(metadata,'meta').find(m=>m.getAttribute('name')==='cover')?.getAttribute('content');
 const coverItem=[...items.values()].find(m=>(m.getAttribute('properties')||'').split(/\s+/).includes('cover-image'))||items.get(coverId);
 if(coverItem){const hit=resolveZip(index,coverItem.getAttribute('href'),base);if(hit)cover=await thumbnail(pool.get(hit.key,index.get(hit.key)))}
 if(!cover){
  const guide=select(opf,'reference').find(n=>n.getAttribute('type')?.toLowerCase()==='cover'),common=[...items.values()].find(m=>/image\/(?:png|jpeg|webp|gif)/i.test(m.getAttribute('media-type')||'')&&/(?:^|[/_.-])(?:front)?cover(?:[_.-]|$)/i.test(m.getAttribute('href')||''));
  for(const candidate of [guide,common].filter(Boolean)){
   try{
    let hit=resolveZip(index,candidate.getAttribute('href'),base);if(!hit)continue;
    if(/\.(?:x?html?|svg)$/i.test(hit.key)){
     const wrapper=get(hit.key,/\.svg$/i.test(hit.key)?'generic':'xhtml'),im=select(wrapper,'img')[0]||select(wrapper,'image')[0],ref=im&&(im.getAttribute('src')||im.getAttribute('href')||im.getAttributeNS('http://www.w3.org/1999/xlink','href'));
     if(!ref)continue;hit=resolveZip(index,ref,hit.url);if(!hit)continue;
    }
    cover=await thumbnail(pool.get(hit.key,index.get(hit.key)));if(cover)break;
   }catch{/* Cover is optional; do not prevent text from opening. */}
  }
 }
 for(const r of select(opf,'itemref')){
  let item=items.get(r.getAttribute('idref'));if(!item)continue;
  // EPUB 2/3 permits fallback chains for foreign spine resources.
  const seen=new Set();
  while(item&&!/(?:application\/xhtml\+xml|text\/html)/i.test(item.getAttribute('media-type')||'')&&!/\.x?html?(?:[?#]|$)/i.test(item.getAttribute('href')||'')&&item.getAttribute('fallback')){
   const id=item.getAttribute('id');if(seen.has(id))throw Error('Циклическая цепочка fallback в EPUB.');seen.add(id);item=items.get(item.getAttribute('fallback'));
  }
  if(!item)continue;
  const href=item.getAttribute('href'),hit=resolveZip(index,href,base);
  if(!hit)throw Error('Не найден раздел EPUB: '+String(href||'(без пути)').slice(0,250));
  const isXhtml=/(?:application\/xhtml\+xml|text\/html)/i.test(item.getAttribute('media-type')||'')||/\.x?html?$/i.test(hit.key);
  const d=get(hit.key,isXhtml?'xhtml':'generic');
  let blocks=richBlocks(d.documentElement,ref=>{const img=resolveZip(index,ref,hit.url);return img?pool.get(img.key,index.get(img.key)):null});
  // A valid XHTML body may use ordinary DIV/SPAN text with no block tags.
  // Read only inert text, excluding scripting, media, and publisher CSS.
  if(!blocks.length&&isXhtml){
   const parts=[],skip=new Set(['script','style','head','object','iframe','svg','nav','audio','video','form']);
   function visit(n){if(n.nodeType===3||n.nodeType===4){if(n.nodeValue.trim())parts.push(n.nodeValue);return}if(n.nodeType!==1||skip.has(n.localName.toLowerCase()))return;for(const c of n.childNodes)visit(c)}
   const body=select(d,'body')[0];if(body)visit(body);const plain=parts.join(' ').replace(/\s+/g,' ').trim();if(plain)blocks=[plain];
  }
  if(blocks.length)chap.push({name:txt(d,'h1')||txt(d,'h2')||txt(d,'title')||'Раздел '+(chap.length+1),p:blocks});
 }
}
else if(ext==='fb2'){let d=xml(decode(b,true));title=txt(d,'book-title')||title;let a=select(d,'author')[0];if(a)author=[txt(a,'first-name'),txt(a,'last-name')].filter(Boolean).join(' ');let binaries=new Map(select(d,'binary').map(n=>[n.getAttribute('id'),n]));let front=select(d,'coverpage')[0],im=front&&select(front,'image')[0],ref=im&&(im.getAttribute('href')||im.getAttributeNS('http://www.w3.org/1999/xlink','href')),raw=ref?.startsWith('#')&&binaries.get(ref.slice(1));if(raw&&raw.textContent.length<11e6){try{cover=await thumbnail(pool.get(ref,Uint8Array.from(atob(raw.textContent.trim()),c=>c.charCodeAt(0))))}catch{}}for(let body of select(d,'body')){let ss=Array.from(body.children).filter(s=>s.localName==='section');for(let s of ss.length?ss:[body]){let p=richBlocks(s,ref=>{let n=binaries.get(ref.slice(1));if(!ref.startsWith('#')||!n||n.textContent.length>11e6)return null;try{return pool.get(ref,Uint8Array.from(atob(n.textContent.trim()),c=>c.charCodeAt(0)))}catch{return null}});if(p.length)chap.push({name:txt(s,'title')||'Раздел '+(chap.length+1),p})}}}
else if(ext==='pdf'){let doc=await openPdf(b);return {title,author,chap:[],pdf:doc,cover:await pdfThumb(doc)}}
else if(['html','htm'].includes(ext)){let {htmlContent}=await import('./html-book.js'),h=htmlContent(b);title=h.title||title;let p=richBlocks(h.root);if(!p.length&&h.root.textContent.trim())p=[h.root.textContent.trim()];chap=[{name:title,p}]}else if(ext==='txt'){let s=decode(b);let ps=s.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);for(let i=0;i<ps.length;i+=250)chap.push({name:ps.length>250?'Часть '+(1+i/250):title,p:ps.slice(i,i+250)})}
else throw Error('Поддерживаются EPUB, FB2, FB2.ZIP, PDF, TXT, HTML и CBZ');if(!chap.some(c=>c.p.length))throw Error('Текст не найден');return {title,author,chap,cover,dispose:()=>pool.dispose()}}catch(e){pool.dispose();throw e}}
