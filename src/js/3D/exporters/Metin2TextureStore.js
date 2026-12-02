'use strict';
// A source identity is not a content hash. Original content hashes are retained
// as provenance so a valid user-edited DDS can keep its stable game path.
const fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto');
const INDEX='.metin2-texture-index';
const digest=data=>createHash('sha256').update(data).digest('hex');
function sourceIdentity(material,input,format,sha){
 const inferred=path.basename(input).match(/^m2_source_(\d+)_rgba\.png$/i);
 const id=Number(material.sourceFileDataID??inferred?.[1]);
 const original=typeof material.sourceTexturePath==='string'?material.sourceTexturePath.replace(/\\/g,'/'):null;
 if(Number.isSafeInteger(id)&&id>0&&id<=0xffffffff){
  const basename=(original?.split('/').pop()||'wow_texture').replace(/\.blp$/i,'').toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,100)||'wow_texture';
  const role=material.terrainOpaque===true?'_terrain_opaque':'';
  return {base:basename+'_'+id+(format==='BC3_UNORM'?'':'_bgra8')+role,identity:'wow:'+id+':'+format+role,sourceFileDataID:id,sourceTexturePath:original};
 }
 return {base:'m2tex_'+sha,identity:'generated:'+sha+':'+format,sourceFileDataID:null,sourceTexturePath:null};
}
async function readRegular(file){
 let st;
 try{st=await fs.lstat(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
 if(!st.isFile()||st.isSymbolicLink())throw Error('Not a regular texture store file: '+file);
 return fs.readFile(file);
}
async function indexDir(root,create=false){
 const dir=path.join(root,INDEX);
 if(create)await fs.mkdir(dir,{recursive:true});
 let st;
 try{st=await fs.lstat(dir);}catch(e){if(e.code==='ENOENT')return null;throw e;}
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Invalid texture provenance directory: '+dir);
 return dir;
}
async function readMarker(root,name){
 const dir=await indexDir(root);
 if(!dir)return null;
 const bytes=await readRegular(path.join(dir,name+'.json'));
 if(!bytes)return null;
 try{return JSON.parse(bytes.toString('utf8'));}catch{throw Error('Invalid texture provenance: '+name);}
}
const matches=(marker,entry)=>marker?.version===1&&marker.identity===entry.identity&&marker.sourceSha256===entry.sourceSha256;
async function rootsFor(directory,config){
 const dirs=[await fs.realpath(directory)];
 if(config.metin2MirrorDDS){
  const mirror=String(config.metin2DDSMirrorDirectory||config.metin2TexturePrefix||'').trim();
  if(!path.isAbsolute(mirror))throw Error('DDS mirror requires an absolute local directory or absolute game texture prefix');
  await fs.mkdir(mirror,{recursive:true});
  const real=await fs.realpath(mirror),norm=s=>process.platform==='win32'?s.toLowerCase():s;
  if(norm(real)!==norm(dirs[0]))dirs.push(real);
 }
 return dirs;
}
async function chooseTexture({material,input,format,data,roots,claimed,inspect}){
 const sourceSha256=digest(data),identity=sourceIdentity(material,input,format,sourceSha256);
 const entry={version:1,identity:identity.identity,sourceSha256,sourceFileDataID:identity.sourceFileDataID,sourceTexturePath:identity.sourceTexturePath,format};
 const candidates=[identity.base+'.dds',identity.base+'_v'+sourceSha256.slice(0,16)+'.dds',identity.base+'_v'+sourceSha256+'.dds'];
 for(const name of new Set(candidates)){
  const prior=claimed.get(name);
  if(prior){
   if(matches(prior.entry,entry))return prior;
   continue;
  }
  let existing=null,conflict=false;
  for(const root of roots){
   const marker=await readMarker(root,name);
   const bytes=await readRegular(path.join(root,name));
   // Untracked differing DDS or a different upstream version is never adopted.
   if((marker&&!matches(marker,entry))||(bytes&&!bytes.equals(data)&&!matches(marker,entry))){conflict=true;break;}
   if(bytes){
    if(existing&&!existing.equals(bytes))throw Error('Different local and mirrored DDS for '+name+'; use a clean export folder or reconcile the copies. Nothing overwritten.');
    existing=bytes;
   }
  }
  if(conflict)continue;
  const actual=existing||data;
  let info;
  try{info=inspect(actual,format);}catch(e){throw Error('Existing DDS is not compatible: '+name+' ('+e.message+'). Keep a backup and repair the DDS. Nothing overwritten.');}
  const choice={name,entry,data:actual,info,sha256:digest(actual),status:existing?(actual.equals(data)?'reused':'reused-edited'):'created'};
  claimed.set(name,choice);return choice;
 }
 throw Error('Cannot safely allocate a DDS filename for '+identity.identity);
}
// Exclusive per-texture provenance publication. Metadata is never needed by
// Metin2 at runtime, and is rolled back along with newly published assets.
async function publishTextureIndex(roots,entries,created,cancel=()=>{}){
 if(!entries.length)return;
 for(const root of roots){
  const dir=await indexDir(root,true),staging=await fs.mkdtemp(path.join(dir,'.stage-'));
  try{
   for(const {name,entry} of entries){
    cancel();
    const dest=path.join(dir,name+'.json'),tmp=path.join(staging,name+'.json');
    const old=await readMarker(root,name);
    if(old){if(!matches(old,entry))throw Error('Texture provenance conflict: '+name);continue;}
    await fs.writeFile(tmp,JSON.stringify(entry,null,2)+'\n',{flag:'wx'});
    try{await fs.link(tmp,dest);created.push(dest);}
    catch(e){if(e.code!=='EEXIST'||!matches(await readMarker(root,name),entry))throw e;}
   }
  }finally{await fs.rm(staging,{recursive:true,force:true});}
 }
}
module.exports={sourceIdentity,digest,rootsFor,chooseTexture,publishTextureIndex,readRegular};
