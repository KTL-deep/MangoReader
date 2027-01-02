// Original synthetic PDF geometry, scan-like image, and internal outline.
export function syntheticPdf(count=6,{scanOnly=false,imageSide=16}={}){
 const objects=[null,null,null,null],add=s=>(objects.push(s),objects.length-1);
 // The image is synthetic geometric RGB pixels, not a real scan.
 const side=Math.max(16,Math.min(2048,Math.trunc(imageSide))),pixels=Buffer.alloc(side*side*3);for(let i=0;i<side*side;i++){const c=(i%side+Math.floor(i/side))%17<2?0x153858:i%9===0?0xc08c48:0xefeade;pixels[i*3]=c>>16;pixels[i*3+1]=c>>8;pixels[i*3+2]=c}const px=pixels.toString('hex');
 const image=add('<< /Type /XObject /Subtype /Image /Width '+side+' /Height '+side+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length '+(px.length+1)+' >>\nstream\n'+px+'>\nendstream');
 const geometry=[[612,792,0,1],[842,595,0,1],[500,700,90,1],[1684,1191,0,1],[420,600,0,1],[280,400,0,2]],pages=[];
 for(let i=0;i<count;i++){
  const [w,h,rot,unit]=geometry[i%geometry.length],margin=36,tableW=w-2*margin,y=h-220;
  let content=scanOnly||i%6===4?`q ${w-2*margin} 0 0 ${h-2*margin} ${margin} ${margin} cm /I1 Do Q`:
  `0.14 0.18 0.21 rg BT /F1 ${w<400?15:23} Tf ${margin} ${h-55} Td (FIELD NOTES - SHEET ${i+1}) Tj ET\n0.1 0.1 0.1 RG 0.7 w ${margin} ${y} ${tableW} 120 re S\n`+
  Array.from({length:4},(_,j)=>`${margin} ${y+24*j} m ${margin+tableW} ${y+24*j} l S`).join('\n')+
  Array.from({length:5},(_,j)=>`BT /F1 11 Tf ${margin+9} ${y+8+24*j} Td (Repeated exact line ${i+1}) Tj ET`).join('\n')+
  `\nq 1 0 0 rg ${margin} 80 28 28 re f Q\nq 0 0 1 rg ${w-margin-25} 80 25 25 re f Q\nq 92 0 0 92 ${margin+45} 55 cm /I1 Do Q\nBT /F1 13 Tf ${margin} ${Math.max(165,h-260)} Td (Unique search anchor page ${i+1}) Tj ET\nBT /F1 8 Tf ${margin} 40 Td (Fine vector annotation -- original sheet) Tj ET`;
  const stream=add('<< /Length '+Buffer.byteLength(content,'ascii')+' >>\nstream\n'+content+'\nendstream');
  pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Rotate ${rot} /UserUnit ${unit} /Resources << /Font << /F1 3 0 R >> /XObject << /I1 ${image} 0 R >> >> /Contents ${stream} 0 R >>`))
 }
 const outline=add(''),first=add(''),second=add(''),child=add('');
 objects[outline]=`<< /Type /Outlines /First ${first} 0 R /Last ${second} 0 R /Count 3 >>`;
 objects[first]=`<< /Title (Part One) /Parent ${outline} 0 R /Next ${second} 0 R /First ${child} 0 R /Last ${child} 0 R /Count 1 /Dest [${pages[0]} 0 R /Fit] >>`;
 objects[second]=`<< /Title (Plans and drawings) /Parent ${outline} 0 R /Prev ${first} 0 R /Dest [${pages[Math.min(count-1,3)]} 0 R /Fit] >>`;
 objects[child]=`<< /Title (Rotated sheet) /Parent ${first} 0 R /Dest [${pages[Math.min(count-1,2)]} 0 R /Fit] >>`;
 objects[1]=`<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} 0 R >>`;objects[2]=`<< /Type /Pages /Kids [${pages.map(x=>x+' 0 R').join(' ')}] /Count ${count} >>`;objects[3]='<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
 let pdf='%PDF-1.6\n',offset=[0];for(let i=1;i<objects.length;i++){offset.push(Buffer.byteLength(pdf,'ascii'));pdf+=i+' 0 obj\n'+objects[i]+'\nendobj\n'}
 const xref=Buffer.byteLength(pdf,'ascii');pdf+='xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offset.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';return Buffer.from(pdf,'ascii')
}
