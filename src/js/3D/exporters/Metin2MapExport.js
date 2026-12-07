'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const crypto=require('node:crypto');
const {prepareTextures,preflightMapTools}=require('./Metin2NativeAdapters');
const {mirrorDDS}=require('./Metin2DDSMirror');
const {publishTextureIndex}=require('./Metin2TextureStore');
const {sourcePlacements,buildObjectInventory}=require('./Metin2MapObjects');
const {assetExportProfile,exportMapModels,bundleCoverageIncomplete}=require('./Metin2MapAssets');

function selection(tiles){
 const sorted=[...new Set(tiles)].sort((a,b)=>a-b);
 if(!sorted.length||sorted.some(i=>!Number.isInteger(i)||i<0||i>=4096))throw Error('Select valid terrain tiles');
 const xs=sorted.map(i=>i%64),ys=sorted.map(i=>Math.floor(i/64));
 if((Math.max(...xs)-Math.min(...xs)+1)*(Math.max(...ys)-Math.min(...ys)+1)!==sorted.length)throw Error('Select a complete rectangular tile area');
 return sorted;
}
// Both the target terrain patch and the imported WoW MCNK span 3200 cm.
// Map viewer shader samples chunk_uv * (8 / 2^MTXP exponent).
function nativeUVScale(flags=0){
 if(!Number.isInteger(flags)||flags<0||flags>0xffffffff)throw Error('Invalid MTXP flags');
 return 8/2**((flags&0xf0)>>4);
}
function textureScalePlan(counts){
 const scales=new Map(),conflicts=[];
 for(const [id,values] of counts){
  const ranked=[...values].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
  scales.set(id,ranked[0][0]);
  if(ranked.length>1)conflicts.push({sourceFileDataID:id,chosen:ranked[0][0],observed:ranked.map(([scale,count])=>({scale,count}))});
 }
 return {scales,conflicts};
}
function textureSet(entries,scales=new Map()){
 if(!entries.length||entries.length>255)throw Error('Native TextureSet requires 1–255 textures');
 const lines=['TextureSet','','TextureCount '+entries.length,''],mapping={};
 entries.forEach((e,i)=>{
  if(!Number.isSafeInteger(e.sourceFileDataID)||e.sourceFileDataID<=0||Object.hasOwn(mapping,e.sourceFileDataID))throw Error('Invalid or duplicate texture FileDataID');
  if(typeof e.gr2Texture!=='string'||/["\r\n\0]/.test(e.gr2Texture)||!e.gr2Texture.toLowerCase().endsWith('.dds'))throw Error('Invalid game DDS path');
  const index=i+1,tag='Texture'+String(index).padStart(3,'0');mapping[e.sourceFileDataID]=index;
  const scale=scales.get(e.sourceFileDataID)??nativeUVScale();
  if(!Number.isFinite(scale)||scale<=0||scale>8)throw Error('Invalid terrain UV scale');
  const uv='    '+scale.toFixed(9);
  lines.push('Start '+tag,'    "'+e.gr2Texture+'"',uv,uv,'    0.000000','    0.000000','    1','    0','    0','End '+tag,'');
 });
 return {mapping,text:lines.join('\r\n')+'\r\n'};
}
function usedTextureIDs(adt,ids,counts){
 if(!Array.isArray(adt.texChunks)||adt.texChunks.length!==256||!adt.diffuseTextureFileDataIDs?.length)throw Error('Modern split texture ADT with MDID is required');
 for(const chunk of adt.texChunks){
  if(!chunk?.layers?.length)throw Error('Missing terrain texture layers');
  for(const layer of chunk.layers){
   const id=adt.diffuseTextureFileDataIDs[layer.textureId];
   if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid terrain diffuse FileDataID');
   ids.add(id);
   if(counts){
    const scale=nativeUVScale(adt.texParams?.[layer.textureId]?.flags??0);
    if(!counts.has(id))counts.set(id,new Map());
    const values=counts.get(id);values.set(scale,(values.get(scale)||0)+1);
   }
  }
 }
 if(ids.size>255)throw Error('Selection uses over 255 terrain textures; export a smaller region');
}
// A Windows sharing violation can be transient. Never discard a complete
// bundle solely because the final rename failed. Retry only bounded errors,
// checking the unique destination on each attempt (including symlinks).
async function publishCompletedBundle(stage,final,{io=fs,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),cancel=()=>{}}={}){
 const delays=[250,500,1000,2000,4000,8000];
 for(let attempt=0;;attempt++){
  cancel();
  let exists=false;
  try{await io.lstat(final);exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(exists){const e=Error('Export destination already exists; not overwritten: '+final);e.code='EEXIST';throw e;}
  try{await io.rename(stage,final);return;}
  catch(e){
   if(!['EPERM','EBUSY','EACCES'].includes(e.code)||attempt>=delays.length)throw e;
   await wait(delays[attempt]);
  }
 }
}

// Dependency injection keeps CASC/BLP and NW.js out of synthetic tests.
async function exportTerrainBundle({tiles,mapDir,outputRoot,config,casc,listfile,WDTLoader,ADTLoader,BLPFile,includeObjectInventory=false,convertModel=null,objectScaling='baked',cancel=()=>{},progress=()=>{},prepare=prepareTextures,mirror=mirrorDDS,publish=publishTextureIndex,publishBundle=publishCompletedBundle,preflight=preflightMapTools,capture=null}){
 const sorted=selection(tiles);
 const requestedConfig={...config};
 if(convertModel){if(!includeObjectInventory)throw Error("Model export requires object inventory");assetExportProfile(requestedConfig,process.env); }
 if(!/^[a-z0-9_-]+$/i.test(mapDir))throw Error('Invalid map directory');
 const prefix=String(config.metin2TexturePrefix||'d:/ymir work/terrain/wow').trim().replace(/\\/g,'/').replace(/\/+$/,'');
 if(!/^d:\/ymir work\/[a-z0-9_ /-]+$/i.test(prefix)||prefix.split('/').some(s=>s==='.'||s==='..'))throw Error('Set a game texture prefix under d:/ymir work/');
 // No CASC access or export directory creation before all required tools pass.
 progress('Checking native export tools',0,1);
 const modelConfig=capture?await capture.preflight(requestedConfig,!!convertModel):await preflight(requestedConfig,{includeModels:!!convertModel,cancel});
 if(capture){casc=capture.terrainContext.casc;listfile=capture.terrainContext.names;}
 cancel();
 const cfg={...modelConfig,metin2TexturePrefix:prefix,metin2WriteDDS:true,metin2DDSFormat:'BC3_UNORM',modelsExportAlpha:true};
 progress('Checking native export tools',1,1);
 const base='world/maps/'+mapDir+'/'+mapDir;
 if(capture)await require('./Metin2Provenance').assertNewOutputRoot(outputRoot);
 await fs.mkdir(outputRoot,{recursive:true});
 const label='wow_'+mapDir.toLowerCase()+'_'+crypto.createHash('sha256').update(sorted.join(',')).digest('hex').slice(0,10)+'_'+crypto.randomBytes(4).toString('hex');
 const final=path.join(outputRoot,label),stage=await fs.mkdtemp(path.join(outputRoot,'.terrain-stage-')),created=[];
 const raw=path.join(stage,'raw'),dds=path.join(stage,'dds'),work=path.join(stage,'work'),sets=path.join(stage,'textureset');
 let completed=false;
 try{
  for(const dir of [raw,dds,work,sets])await fs.mkdir(dir);
  cancel();const wdtData=capture?await casc.getFileByName(base+'.wdt','wdt'):await casc.getFileByName(base+'.wdt');
  await wdtData.writeToFile(path.join(raw,mapDir+'.wdt'));
  if(capture)await capture.recordTerrainArtifact('wdt',path.join(raw,mapDir+'.wdt'),'raw/'+mapDir+'.wdt');
  const wdt=new WDTLoader(wdtData);await wdt.load();
  const ids=new Set(),scaleCounts=new Map(),objectParts=[];
  if(includeObjectInventory)await fs.mkdir(path.join(stage,"objects"));
  for(let i=0;i<sorted.length;i++){
   cancel();const tile=sorted[i],tileName=mapDir+'_'+Math.floor(tile/64)+'_'+(tile%64),prefixPath=base+'_'+Math.floor(tile/64)+'_'+(tile%64);
   progress('Reading terrain ADTs',i+1,sorted.length);
   const entry=wdt.entries?.[tile],rootID=entry?.rootADT||listfile.getByFilename(prefixPath+'.adt'),texID=entry?.tex0ADT||listfile.getByFilename(prefixPath+'_tex0.adt');
   if(!rootID||!texID)throw Error('Missing root/texture ADT for '+tileName);
   const root=capture?await casc.getFile(rootID,'adt-root'):await casc.getFile(rootID),tex=capture?await casc.getFile(texID,'adt-tex0'):await casc.getFile(texID);
   await root.writeToFile(path.join(raw,tileName+'.adt'));
   await tex.writeToFile(path.join(raw,tileName+'_tex0.adt'));
   if(capture){await capture.recordTerrainArtifact('adt-root',path.join(raw,tileName+'.adt'),'raw/'+tileName+'.adt');await capture.recordTerrainArtifact('adt-tex0',path.join(raw,tileName+'_tex0.adt'),'raw/'+tileName+'_tex0.adt');}
   const adt=new ADTLoader(tex);adt.loadTex(wdt);usedTextureIDs(adt,ids,scaleCounts);
   if(includeObjectInventory){
    cancel();
    const objID=entry?.obj0ADT||listfile.getByFilename(prefixPath+'_obj0.adt');
    if(!objID)throw Error('Missing object ADT for '+tileName);
    const obj=capture?await casc.getFile(objID,'adt-obj0'):await casc.getFile(objID);
    await obj.writeToFile(path.join(stage,'objects',tileName+'_obj0.adt'));
    if(capture)await capture.recordTerrainArtifact('adt-obj0',path.join(stage,'objects',tileName+'_obj0.adt'),'objects/'+tileName+'_obj0.adt');
    const placementADT=new ADTLoader(obj);placementADT.loadObj();
    objectParts.push(sourcePlacements(placementADT,listfile,tileName));
   }
  }
  const materials=[],ordered=[...ids].sort((a,b)=>a-b);
  for(let i=0;i<ordered.length;i++){
   cancel();const id=ordered[i],file='m2_source_'+id+'_rgba.png';
   progress('Extracting terrain textures',i+1,ordered.length);
   const blp=new BLPFile(capture?await casc.getFile(id,'terrain-texture'):await casc.getFile(id));
   await blp.saveToPNG(path.join(dds,file),0b0111); // RGB intact, alpha forced to 255 for native terrain
   materials.push({name:'terrain_'+id,file,terrainOpaque:true,sourceFileDataID:id,sourceTexturePath:listfile.getByID(id)||null});
  }
  progress('Converting terrain DDS',0,ordered.length);
  const converted=await prepare(materials,dds,label,work,cfg,cancel);
  const {scales,conflicts}=textureScalePlan(scaleCounts);
  const set=textureSet(converted.materials,scales);
  for(const name of converted.files){
   cancel();await fs.link(path.join(work,name),path.join(dds,name));
  }
  for(const m of materials)await fs.unlink(path.join(dds,m.file));
  const mirrored=await mirror(converted.files,work,dds,cfg,created,cancel);
  await publish(converted.roots,converted.entries,created,cancel);
  const textureSetPath='textureset\\'+label+'.txt';
  const inventory=includeObjectInventory?buildObjectInventory(objectParts):null;
  if(inventory)await fs.writeFile(path.join(stage,'objects','inventory.json'),JSON.stringify(inventory,null,2)+'\n',{flag:'wx'});
  const modelExport=convertModel?await exportMapModels(inventory,{io:fs,join:path.join,root:path.join(stage,'objects','models'),convert:(job,out)=>capture?capture.convert(job,out,convertModel):convertModel(job,out,modelConfig),fatalError:e=>!!capture&&e.code==='RETRY_PROVENANCE',objectScaling,hash:v=>crypto.createHash("sha256").update(v).digest("hex"),cancel,progress}):null;
  if(modelExport)await fs.writeFile(path.join(stage,'objects','model-export.json'),JSON.stringify(modelExport,null,2)+'\n',{flag:'wx'});
  await fs.writeFile(path.join(sets,label+'.txt'),set.text,{flag:'wx'});
  await fs.writeFile(path.join(stage,'texture-map.json'),JSON.stringify(set.mapping,null,2)+'\n',{flag:'wx'});
  const incomplete=bundleCoverageIncomplete(modelExport,inventory);
  await fs.writeFile(path.join(stage,'terrain-bundle.json'),JSON.stringify({version:1,coverageStatusVersion:1,incomplete,...(capture?{provenance:{version:1,path:'provenance.json',status:'OBSERVED_NOT_APPROVED'}}:{}),mapDir,tiles:sorted,rawDirectory:'raw',wdt:mapDir+'.wdt',textureSet:textureSetPath,texturePrefix:prefix,textureFileDataIDs:ordered,dds:converted.details,mirror:mirrored,textureUVScales:Object.fromEntries(scales),textureUVConflicts:conflicts,...(inventory?{objectInventory:{path:'objects/inventory.json',assetCount:inventory.assets.length,placementCount:inventory.placements.length,unresolved:inventory.unresolved.length,conflicts:inventory.conflicts.length}}:{}),...(modelExport?{modelExport:{path:'objects/model-export.json',converted:modelExport.converted,failed:modelExport.failed,...(modelExport.objectScaling?{objectScaling:modelExport.objectScaling}:{})}}:{}),limitations:['Native dominant texture mapping; one UV scale per diffuse ID, conflicts reported','No native object placement or water conversion in this export stage']},null,2)+'\n',{flag:'wx'});
  await fs.rm(work,{recursive:true,force:true});
  if(capture)await capture.finalize({root:stage,modelExport,selection:{mapDir,tiles:sorted,includeObjectInventory,objectScaling},terrainConfig:cfg});
  // All bundle data and reports are written; keep the stage AND the
  // published texture references if final publication fails or is cancelled.
  completed=true;
  if(modelExport&&modelExport.converted===0){
   const error=Error('INCOMPLETE: no native models verified (0 converted, '+modelExport.failed+' failed). No bundle published. Terrain and model-export.json preserved for explicit terrain-only use or diagnosis: '+stage);
   error.code='NO_VERIFIED_MODELS';error.recoveryDirectory=stage;error.modelExport={converted:0,failed:modelExport.failed};throw error;
  }
  progress('Publishing completed terrain bundle',0,1);
  await publishBundle(stage,final,{cancel});
  return {directory:final,textureCount:ordered.length,textureSet:textureSetPath,incomplete,...(modelExport?{modelExport:{converted:modelExport.converted,failed:modelExport.failed}}:{})};
 }catch(e){
  if(completed){
   if(e.code==='NO_VERIFIED_MODELS')throw e;
   const recovery=new Error('Completed bundle preserved after publication failure ('+(e.code||'ERROR')+'): '+e.message+'; recovery folder: '+stage+'; intended destination: '+final+'. Close processes holding the folder and retry the rename to the intended destination without overwriting existing data.',{cause:e});
   recovery.code=e.code||'BUNDLE_PUBLICATION_FAILED';
   recovery.recoveryDirectory=stage;recovery.intendedDestination=final;
   throw recovery;
  }
  for(const file of created.reverse())await fs.unlink(file).catch(()=>{});
  await fs.rm(stage,{recursive:true,force:true});throw e;
 }
}
// Lazy import avoids a cycle with the shared completed-stage publication helper.
const retryTerrainBundle=options=>require('./Metin2MapRetry').retryTerrainBundle(options);
module.exports={selection,textureSet,usedTextureIDs,nativeUVScale,textureScalePlan,exportTerrainBundle,publishCompletedBundle,retryTerrainBundle};
