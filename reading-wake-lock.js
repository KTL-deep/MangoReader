// Hold the display only for an active foreground reading session. Serialize
// asynchronous requests: a late permission/IPC result cannot outlive reading.
export function createReadingWakeLock({native,requestScreen}={}){
 let wanted=false,epoch=0,tail=Promise.resolve(),pending=false,nativeHeld=false,webHeld=null,settled=false;
 const releaseWeb=async()=>{const old=webHeld;webHeld=null;if(old&&!old.released)try{await old.release()}catch{}};
 function set(value){
  const next=!!value;
  if(next===wanted&&(pending||settled===next&&(nativeHeld||webHeld&&!webHeld.released||!next)))return tail;
  wanted=next;settled=null;const ticket=++epoch;pending=true;
  const job=tail.catch(()=>{}).then(async()=>{
   if(ticket!==epoch)return;
   if(!next){
    await releaseWeb();
    if(nativeHeld&&native){try{await native(false)}catch{}nativeHeld=false}
    return;
   }
   if(native&&!nativeHeld)try{nativeHeld=await native(true)===true}catch{}
   if(ticket!==epoch||!wanted||nativeHeld||webHeld&&!webHeld.released||!requestScreen)return;
   try{const lock=await requestScreen();if(ticket!==epoch||!wanted){await lock.release();return}
    webHeld=lock;lock.addEventListener?.('release',()=>{if(webHeld===lock){webHeld=null;settled=null}},{once:true})
   }catch{}
  });
  tail=job.finally(()=>{if(ticket===epoch){settled=next;pending=false}});return tail
 }
 return {set}
}
