#!/usr/bin/env node
// Run only on a trusted release host. Private key stays outside the source checkout.
// Usage: node scripts/sign-update.mjs <artifact-dir> <version> <notes.json>
// MANGO_UPDATE_SIGNING_KEY is a path to the owner-controlled PKCS#8 private key.
import fs from 'node:fs/promises';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import path from 'node:path';
const [dir,version,notesPath]=process.argv.slice(2);
if(!dir||!notesPath||! /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version||''))throw Error('Provide artifact directory, stable version and notes.json');
const keyPath=process.env.MANGO_UPDATE_SIGNING_KEY;if(!keyPath)throw Error('Set MANGO_UPDATE_SIGNING_KEY to an external private-key file');
const key=createPrivateKey(await fs.readFile(keyPath));
const pub=createPublicKey(key),pin=pub.export({type:'spki',format:'der'}).subarray(-32).toString('hex');
if(key.asymmetricKeyType!=='ed25519'||pin!=='5a223ef24350bc93006612dcdb99b5e3014a20ba9f6f641703cdc7d11e8bc218')throw Error('Wrong Mango Reader release key');
const notes=JSON.parse(await fs.readFile(notesPath,'utf8'));if(!Array.isArray(notes)||!notes.length||notes.length>20||notes.some(n=>typeof n!=='string'||!n.trim()||n.length>500))throw Error('Release notes must be 1–20 short plain-text strings');
const names={androidArm64:'Android.apk',windowsX64:'Windows-x64.exe',windowsSetupX64:'Windows-x64-Setup.exe',windowsPortableZip:'Windows-x64-Portable.zip'};
const assets={};for(const [platform,suffix] of Object.entries(names)){
 const name='MangoReader-'+version+'-'+suffix,buf=await fs.readFile(path.join(dir,name));
 if(buf.length<=0||buf.length>256*1024*1024)throw Error('Unexpected artifact size: '+name);
 assets[platform]={name,size:buf.length,sha256:createHash('sha256').update(buf).digest('hex')};
}
let payload=Buffer.from(JSON.stringify({schema:1,repository:'KTL-deep/MangoReader',version,publishedAt:new Date().toISOString(),notes,assets}),'utf8');
let signature=sign(null,payload,key);if(!verify(null,payload,pub,signature))throw Error('Signature verification failed');
const envelope={schema:1,payload:payload.toString('base64'),signature:signature.toString('base64')};
await fs.writeFile(path.join(dir,'MangoReader-update-v1.json'),JSON.stringify(envelope)+'\n',{flag:'wx'});
await fs.writeFile(path.join(dir,'SHA256SUMS.txt'),Object.values(assets).map(a=>a.sha256+'  '+a.name).join('\n')+'\n',{flag:'wx'});
console.log('Verified signed update manifest for v'+version);for(const a of Object.values(assets))console.log(a.sha256,a.size,a.name);
