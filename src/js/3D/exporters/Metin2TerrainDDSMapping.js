'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const aliasName=e=>'terrain_'+e.sourceFileDataID+'_'+e.sha256+'.dds';
function lstat(file){try{return fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
function plainAncestors(dir){for(let p=path.resolve(dir);;p=path.dirname(p)){const s=lstat(p);if(s&&(!s.isDirectory()||s.isSymbolicLink()))throw Error('Not a plain terrain directory: '+p);if(path.dirname(p)===p)break;}}
function readRegular(file){const s=lstat(file);if(!s)return null;if(!s.isFile()||s.isSymbolicLink())throw Error('Not a regular terrain DDS: '+file);return fs.readFileSync(file);}
function planTerrainDDS(bundle,ddsDir,mapping,reserved=new Map()){
 plainAncestors(ddsDir);
 const claimed=new Set(),entries=[],existingNames=new Map();
 if(lstat(ddsDir))for(const name of fs.readdirSync(ddsDir)){
  const key=name.toLowerCase();
  if(existingNames.has(key))throw Error('Case-colliding terrain destination entries: '+name);
  existingNames.set(key,name);
 }
 for(const entry of bundle.manifest.dds){
  const source=path.join(bundle.root,'dds',entry.file),bytes=readRegular(source);
  if(!bytes||hash(bytes)!==entry.sha256)throw Error('Bundle DDS changed during import: '+entry.file);
  const existingName=existingNames.get(entry.file.toLowerCase());
  const old=readRegular(path.join(ddsDir,existingName??entry.file));
  const caseConflict=existingName!==undefined&&existingName!==entry.file;
  const blocked=reserved.has(entry.file.toLowerCase())&&reserved.get(entry.file.toLowerCase())!==entry.sha256;
  const installedFile=(old&&!old.equals(bytes)||blocked||caseConflict)?aliasName(entry):entry.file;
  if(claimed.has(installedFile.toLowerCase())||reserved.has(installedFile.toLowerCase())&&reserved.get(installedFile.toLowerCase())!==entry.sha256)throw Error('Conflicting terrain DDS destination: '+installedFile);
  claimed.add(installedFile.toLowerCase());
  const actualName=existingNames.get(installedFile.toLowerCase());
  if(actualName!==undefined&&actualName!==installedFile)throw Error('Case-conflicting content-addressed terrain DDS: '+installedFile);
  const dest=readRegular(path.join(ddsDir,installedFile));
  if(dest&&!dest.equals(bytes))throw Error('Content-addressed terrain DDS conflict: '+installedFile);
  entries.push({sourceFileDataID:entry.sourceFileDataID,index:mapping[entry.sourceFileDataID],sourceFile:entry.file,installedFile,sha256:entry.sha256,width:entry.width,height:entry.height,mips:entry.mips,format:entry.format});
 }
 return {version:1,entries};
}
function installedEntries(manifest,mapping,report){
 const record=report?.installedTerrainDDS;
 if(record===undefined)return manifest.dds.map(e=>({...e}));
 if(record?.version!==1||!Array.isArray(record.entries)||record.entries.length!==manifest.dds.length)throw Error('Invalid installed terrain DDS mapping');
 const byID=new Map(record.entries.map(e=>[e.sourceFileDataID,e])),names=new Set();
 if(byID.size!==record.entries.length)throw Error('Duplicate installed terrain DDS ID');
 return manifest.dds.map(e=>{
  const r=byID.get(e.sourceFileDataID);
  if(!r||r.sourceFile!==e.file||r.index!==mapping[e.sourceFileDataID]||['sha256','width','height','mips','format'].some(k=>r[k]!==e[k])||![e.file,aliasName(e)].includes(r.installedFile)||names.has(r.installedFile.toLowerCase()))throw Error('Invalid installed terrain DDS mapping: '+e.file);
  names.add(r.installedFile.toLowerCase());return {...e,file:r.installedFile};
 });
}
// Rewrite only the already validated quoted filename tokens, not arbitrary
// occurrences of basenames, and validate both sides with the canonical parser.
function remapTextureSet(text,original,installed,mapping,prefix,validate){
 validate(text,original,mapping,prefix);
 const lookup=new Map(installed.map(e=>[e.sourceFileDataID,e.file]));
 // Single pass avoids cascading replacements if one alias equals another name.
 const replacements=new Map(original.map(e=>['"'+prefix+'/'+e.file+'"','"'+prefix+'/'+lookup.get(e.sourceFileDataID)+'"']));
 const next=text.replace(/"[^"\r\n]+"/g,token=>replacements.get(token)??token);
 validate(next,installed,mapping,prefix);return next;
}
function fixedModelTextures(bundle){
 const result=new Map(),meta=bundle.manifest.modelExport;
 if(!meta)return result;
 if(meta.path!=='objects/model-export.json')throw Error('Invalid model manifest path');
 const model=JSON.parse(fs.readFileSync(path.join(bundle.root,'objects','model-export.json'),'utf8'));
 for(const a of model.assets??[])if(a.status==='converted')for(const e of a.dds??[]){
  if(typeof e.file!=='string'||!/^([a-z0-9_-]+\/)[a-z0-9_-]+\.dds$/i.test(e.file)||!/^[a-f0-9]{64}$/.test(e.sha256??''))throw Error('Invalid fixed model DDS identity');
  const name=path.posix.basename(e.file).toLowerCase();
  if(result.has(name)&&result.get(name)!==e.sha256)throw Error('Conflicting fixed GR2 DDS names: '+name);
  result.set(name,e.sha256);
 }
 return result;
}
module.exports={planTerrainDDS,installedEntries,remapTextureSet,fixedModelTextures,plainAncestors,readRegular,aliasName};
