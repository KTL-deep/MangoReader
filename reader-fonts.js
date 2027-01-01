/** User-owned local SFNT fonts. No network, URLs, scripts, or font uploads. */
const MAX=24*1024*1024,MAX_TOTAL=120*1024*1024,MAX_COUNT=8,faces=new Map();
export function attachReaderFonts({all,put,remove,current,onChoose,onError,onReady}){
 const select=document.querySelector('#font'),input=document.querySelector('#font-file'),manage=document.querySelector('#font-manager'),items=document.querySelector('#font-list');
 const cached=new Map();
 const safeName=f=>f.replace(/\.(ttf|otf)$/i,'').replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,75)||'Локальный шрифт';
 function valid(data){
  if(data.byteLength<28||data.byteLength>MAX)throw Error('Размер файла шрифта должен быть от 28 байт до 24 МБ.');
  const d=new DataView(data),sig=d.getUint32(0),count=d.getUint16(4);
  if(![0x00010000,0x4f54544f].includes(sig)||count<1||count>256||12+16*count>data.byteLength)throw Error('Поддерживаются только корректные файлы TTF и OTF.');
  for(let i=0;i<count;i++){const pos=12+i*16,o=d.getUint32(pos+8),l=d.getUint32(pos+12);if(o>data.byteLength||l>data.byteLength-o)throw Error('Повреждена таблица шрифта.')}
 }
 async function load(row){
  let bytes=await row.blob.arrayBuffer();valid(bytes);const face=new FontFace(row.family,bytes);
  await face.load();document.fonts.add(face);faces.set(row.family,face);cached.set(row.family,row);
 }
 function refresh(){for(let o of select.querySelectorAll('option[data-local-font]'))o.remove();let mark=select.querySelector('option[value="__import__"]');for(let row of [...cached.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'))){let o=new Option(row.name,row.family);o.dataset.localFont='1';select.insertBefore(o,mark)}select.value=[...select.options].some(o=>o.value===current())?current():'Georgia';select.dispatchEvent(new Event('input',{bubbles:true}));}
 function refreshManager(){items.replaceChildren();if(!cached.size){let p=document.createElement('p');p.textContent='Импортированных шрифтов пока нет.';items.append(p);return}for(let row of cached.values()){let div=document.createElement('div');div.className='font-record';let name=document.createElement('span');name.textContent=row.name;let b=document.createElement('button');b.type='button';b.textContent='Удалить';b.setAttribute('aria-label','Удалить шрифт '+row.name);b.onclick=async()=>{try{await remove(row.family);document.fonts.delete(faces.get(row.family));faces.delete(row.family);cached.delete(row.family);if(current()===row.family)onChoose('Georgia');refresh();refreshManager()}catch(e){onError(e.message)}};div.append(name,b);items.append(div)}}
 async function init(){try{for(let r of await all()){try{await load(r)}catch{ /* corrupt or unsupported font: safe built-in fallback */ }}if(current()?.startsWith('mango-font-')&&!cached.has(current()))onChoose('Georgia');refresh();onReady()}catch(e){onError(e.message);onReady()}}
 function action(value){select.value=[...select.options].some(o=>o.value===current())?current():'Georgia';if(value==='__import__')input.click();else{refreshManager();manage.showModal()}}
 input.onchange=async()=>{const f=input.files[0];input.value='';if(!f)return;try{
   if(!/\.(ttf|otf)$/i.test(f.name)||f.size>MAX)throw Error('Выберите файл .ttf или .otf до 24 МБ.');
   let bytes=await f.arrayBuffer();valid(bytes);
   let hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''),family='mango-font-'+hash.slice(0,28);
   if(cached.has(family)){onChoose(family);refresh();return}
   if(cached.size>=MAX_COUNT||[...cached.values()].reduce((s,r)=>s+r.blob.size,0)+f.size>MAX_TOTAL)throw Error('Лимит: 8 шрифтов и 120 МБ. Удалите ненужные шрифты.');
   const row={family,name:safeName(f.name),blob:new Blob([bytes],{type:'application/octet-stream'})};
   await load(row);try{await put(row)}catch(e){document.fonts.delete(faces.get(family));faces.delete(family);cached.delete(family);throw e}
   onChoose(family);refresh();
 }catch(e){onError('Шрифт не импортирован: '+e.message)}};
 document.querySelector('#font-close').onclick=()=>manage.close();
 return {init,action};
}
