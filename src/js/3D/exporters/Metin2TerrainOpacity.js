'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {inspectDDS}=require('./Metin2DDSValidation');
const {readBundle,validateBundleTextureSet}=require('./Metin2MapConvert');
const {installedEntries,remapTextureSet}=require('./Metin2TerrainDDSMapping');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
// Legacy BC3 has 8 alpha bytes followed by 8 color bytes in every 16-byte block.
// Equal endpoints 255 with all indices zero are fully opaque, including mip tails.
function opaqueBC3(input){
 inspectDDS(input,'BC3_UNORM');
 const out=Buffer.from(input);
 for(let i=128;i<out.length;i+=16){
  out[i]=255;out[i+1]=255;out.fill(0,i+2,i+8);
 }
 return out;
}
function replaceTerrainPaths(text,entries,mapping,prefix,files){
 return remapTextureSet(text,entries,entries.map(e=>({...e,file:files.get(e.file)})),mapping,prefix,validateBundleTextureSet);
}
function repairInstalledTerrain({bundleRoot,mapDir,ymirRoot,useBundleTextures=false,log=()=>{}}){
 bundleRoot=path.resolve(bundleRoot);mapDir=path.resolve(mapDir);ymirRoot=path.resolve(ymirRoot);
 const bundle=readBundle(bundleRoot),{manifest}=bundle,prefix=manifest.texturePrefix;
 const rel=prefix.replace(/^d:\/ymir work\//i,'');
 if(rel===prefix||rel.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('Invalid terrain prefix');
 const ddsDir=path.join(ymirRoot,...rel.split('/')),setsDir=path.join(ymirRoot,'textureset');
 const plain=p=>{const stat=fs.lstatSync(p);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Not a plain directory: '+p);};
 const read=p=>{const stat=fs.lstatSync(p);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Not a regular file: '+p);return fs.readFileSync(p);};
 for(const dir of [ymirRoot,mapDir,setsDir,ddsDir])plain(dir);
 const settingFile=path.join(mapDir,'Setting.txt'),oldSetting=read(settingFile),setting=oldSetting.toString('utf8');
 const matches=[...setting.matchAll(/^([ \t]*TextureSet[ \t]+)(textureset\\([a-z0-9_.-]+\.txt))([ \t]*)(?=\r?$)/gmi)];
 if(matches.length!==1)throw Error('Expected exactly one native TextureSet in Setting.txt');
 const currentName=matches[0][3],currentText=read(path.join(setsDir,currentName)).toString('utf8');
 const mapping=JSON.parse(read(path.join(bundleRoot,'texture-map.json')).toString('utf8'));
 const reportPath=path.join(mapDir,'wow-import.json');
 const imported=fs.existsSync(reportPath)?JSON.parse(read(reportPath).toString('utf8')):null;
 const installed=installedEntries(manifest,mapping,imported);
 const byID=new Map(installed.map(e=>[e.sourceFileDataID,e.file]));
 const files=new Map(),outputs=[];
 for(const entry of manifest.dds){
  const original=read(path.join(bundleRoot,'dds',entry.file));
  if(hash(original)!==entry.sha256)throw Error('Bundle DDS hash mismatch: '+entry.file);
  const bytes=opaqueBC3(original),name='terrain_opaque_'+entry.sourceFileDataID+'_'+hash(bytes)+'.dds';
  const actual=byID.get(entry.sourceFileDataID);files.set(actual,name);outputs.push({name,bytes,original:actual,sourceName:entry.file,sha:entry.sha256});
 }
 const repairedEntries=installed.map(e=>({...e,file:files.get(e.file)}));
 // Idempotence: if the active set already references exactly these opaque files,
 // verify them instead of generating another set or editing the map.
 let already=false;
 try{validateBundleTextureSet(currentText,repairedEntries,mapping,prefix);already=true;}catch{}
 if(already){
  for(const item of outputs)if(!read(path.join(ddsDir,item.name)).equals(item.bytes))throw Error('Repaired DDS conflict: '+item.name);
  log('Terrain already opaque: '+currentName);return {already:true,textureCount:outputs.length};
 }
 const nextText=replaceTerrainPaths(currentText,installed,mapping,prefix,files);
 // Default: do not switch away from edited installed textures without consent.
 // Explicit recovery uses verified bundle bytes in separately named files.
 // Never write to the original installed DDS, even if it is shared by models.
 for(const item of outputs){
  const installed=read(path.join(ddsDir,item.original));
  if(hash(installed)===item.sha)continue;
  if(item.original!==item.sourceName||!useBundleTextures)throw Error('Installed terrain DDS differs from bundle: '+item.original+'; use --use-bundle-textures only for edited legacy base names');
  log('Keeping changed installed DDS untouched: '+item.original+'; this map will reference a separate bundle-derived DDS');
 }
 const nextName='terrain_opaque_'+hash(nextText)+'.txt',nextSetting=setting.replace(matches[0][0],matches[0][1]+'textureset\\'+nextName+matches[0][4]);
 const created=[];
 function publish(dest,bytes){
  if(fs.existsSync(dest)){if(!read(dest).equals(Buffer.from(bytes)))throw Error('Existing file conflict: '+dest);return;}
  const temp=fs.mkdtempSync(path.join(path.dirname(dest),'.terrain-opaque-'));
  try{const file=path.join(temp,'asset');fs.writeFileSync(file,bytes,{flag:'wx'});fs.linkSync(file,dest);created.push(dest);}
  finally{fs.rmSync(temp,{recursive:true,force:true});}
 }
 const backup=settingFile+'.before-terrain-opacity-'+hash(oldSetting).slice(0,16)+'.bak';
 let temp;
 try{
  for(const item of outputs)publish(path.join(ddsDir,item.name),item.bytes);
  publish(path.join(setsDir,nextName),nextText);
  publish(backup,oldSetting);
  temp=fs.mkdtempSync(path.join(mapDir,'.terrain-setting-'));
  const replacement=path.join(temp,'Setting.txt');fs.writeFileSync(replacement,nextSetting,{flag:'wx'});
  if(!read(settingFile).equals(oldSetting))throw Error('Setting.txt changed during repair');
  fs.renameSync(replacement,settingFile);
 }catch(e){for(const dest of created.reverse())try{fs.unlinkSync(dest);}catch{}throw e;}
 finally{if(temp)try{fs.rmSync(temp,{recursive:true,force:true});}catch{}}
 log('Repaired '+outputs.length+' terrain DDS textures. TextureSet: '+nextName+'. Backup: '+backup);
 return {textureCount:outputs.length,textureSet:nextName,backup};
}
module.exports={opaqueBC3,replaceTerrainPaths,repairInstalledTerrain};
