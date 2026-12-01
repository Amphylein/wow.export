'use strict';
const fs=require('fs');
const fsp=fs.promises;
const path=require('path');
// Explicit, opt-in local DDS directory. When no override is given, use the
// absolute game texture prefix as the real directory. Never overwrite assets.
async function mirrorDDS(files,temporary,exportDirectory,config,created,cancel=()=>{}){
 if(!config.metin2MirrorDDS||!files.length)return {enabled:false,copied:0,reused:0};
 const target=String(config.metin2DDSMirrorDirectory||config.metin2TexturePrefix||'').trim();
 if(!path.isAbsolute(target))throw new Error('DDS mirror requires an absolute local directory or absolute game texture prefix');
 await fsp.mkdir(target,{recursive:true});
 const destDir=await fsp.realpath(target),srcDir=await fsp.realpath(exportDirectory);
 const normal=p=>process.platform==='win32'?p.toLowerCase():p;
 if(normal(destDir)===normal(srcDir))return {enabled:true,directory:destDir,copied:0,reused:0,sameAsExport:true};
 const staging=await fsp.mkdtemp(path.join(destDir,'.metin2-dds-'));
 let copied=0,reused=0;
 try{
  for(const name of files){
   cancel();
   if(name!==path.basename(name)||!name.toLowerCase().endsWith('.dds'))throw new Error('Invalid DDS mirror filename');
   const src=path.join(temporary,name),dest=path.join(destDir,name),tmp=path.join(staging,name);
   // Stage on destination volume, then exclusive atomic publication.
   await fsp.copyFile(src,tmp,fs.constants.COPYFILE_EXCL);
   try{await fsp.link(tmp,dest);created.push(dest);copied++;}
   catch(e){
    if(e.code!=='EEXIST')throw e;
    const stat=await fsp.lstat(dest);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==(await fsp.stat(tmp)).size||!(await fsp.readFile(dest)).equals(await fsp.readFile(tmp)))
     throw new Error('DDS mirror conflict (not overwritten): '+dest);
    reused++;
   }
  }
  return {enabled:true,directory:destDir,copied,reused};
 }finally{await fsp.rm(staging,{recursive:true,force:true});}
}
module.exports={mirrorDDS};
