'use strict';
// A cache scoped to one bundle. Do not reuse stale models across WoW builds.
function assetExportProfile(config,env={}){
 const fail=msg=>{throw Error('Metin2 map models: '+msg);};
 if(config.metin2WriteGr2!==true||config.metin2WriteDDS!==true||config.metin2WriteAmphycol!==true||config.modelsExportTextures!==true||config.modelsExportAlpha!==true)fail('enable GR2, DDS, AMPHYCOL, model textures and alpha');
 if(Number(config.metin2Scale)!==96||(config.metin2Pivot||'original')!=='original'||['X','Y','Z'].some(a=>Number(config['metin2Rotation'+a]??0)!==0))fail('set scale 96, original pivot and zero XYZ rotation');
 if(config.metin2IncludeDoodads||config.metin2MirrorDDS)fail('disable WMO doodad baking and automatic DDS mirror for staged map export');
 if(config.metin2WriteRig===true||config.metin2AnimateWmoDoodads===true||(config.metin2PlatformBone??-1)!==-1)fail('disable native rig, animated WMO doodads and platform collision split for static map export');
 if(!config.metin2TexturePrefix||String(config.metin2TexturePrefix).trim()!==String(config.metin2TexturePrefix).trim().replace(/\\/g,'/').replace(/\/+$/,''))fail('set an explicit game texture prefix with forward slashes and no trailing slash');
}
// The per-placement scale is binary32, matching the native editor/compiler.
function instanceScale(raw,cmPerWowUnit=96){
 if(!Number.isInteger(cmPerWowUnit)||cmPerWowUnit<60||cmPerWowUnit>110)throw Error('Invalid world scale');
 if(!Number.isInteger(raw)||raw<0||raw>65535)throw Error('Invalid map asset placement scale');
 const scale=Math.fround(raw/1024*cmPerWowUnit/96);
 return scale>=Math.fround(.01)&&scale<=100?scale:null;
}
function scalingMode(mode='baked'){
 if(mode!=='baked'&&mode!=='instance')throw Error('Unknown object scaling mode');
 return mode;
}
function modelJobs(inventory,mode='baked'){
 mode=scalingMode(mode);
 if(inventory?.version!==1||!Array.isArray(inventory.assets))throw Error('Invalid map asset inventory');
 const jobs=new Map(),assets=new Map(),scales=new Map();
 for(const a of inventory.assets){
  if(!['M2','WMO'].includes(a.type)||!Number.isSafeInteger(a.fileDataID)||a.fileDataID<=0||a.fileDataID>0xffffffff)throw Error('Invalid map asset ID');
  assets.set(a.type+':'+a.fileDataID,a);
 }
 if(Array.isArray(inventory.placements)){
  for(const p of inventory.placements){
   const key=p.type+':'+p.fileDataID;
   if(!assets.has(key)||!Number.isInteger(p.scaleRaw)||p.scaleRaw<0||p.scaleRaw>65535)throw Error('Invalid map asset placement scale');
   if(p.scaleRaw===0||(mode==='instance'&&instanceScale(p.scaleRaw)===null))continue;
   if(!scales.has(key))scales.set(key,new Set());
   scales.get(key).add(mode==='instance'?1024:p.scaleRaw);
  }
 }else for(const key of assets.keys())scales.set(key,new Set([1024]));
 for(const [key,values] of scales){
  const a=assets.get(key);
  const raw=typeof a.sourceName==='string'?a.sourceName.split(/[\\/]/).pop().replace(/\.[^.]+$/,''):'';
  const base=(raw.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48)||a.type.toLowerCase())+'_'+a.fileDataID;
  for(const scaleRaw of values){
   const suffix=scaleRaw===1024?'':'_s'+scaleRaw,variantKey=key+(scaleRaw===1024?'':':'+scaleRaw);
   jobs.set(variantKey,{type:a.type,fileDataID:a.fileDataID,sourceName:a.sourceName||null,key:variantKey,folder:a.type.toLowerCase()+'_'+a.fileDataID+suffix,stem:base+suffix,scaleRaw,scale:96*scaleRaw/1024});
  }
 }
 if(jobs.size>10000)throw Error('Too many unique model/scale variants; export a smaller selection');
 return [...jobs.values()].sort((a,b)=>a.type.localeCompare(b.type)||a.fileDataID-b.fileDataID||a.scaleRaw-b.scaleRaw);
}
function checkModelReport(job,report){
 if(report?.version!==2||report.source?.type!==job.type||Number(report.source?.fileDataID)!==job.fileDataID||report.units!=='centimetres'||report.axis!=='Z-up'||report.scale!==(job.scale??96)||report.pivotMode!=='original'||!Array.isArray(report.rotationDegreesXYZ)||report.rotationDegreesXYZ.length!==3||report.rotationDegreesXYZ.some(n=>n!==0))throw Error('Native model identity or transform mismatch');
 if(report.gr2?.backend!=='granny-sdk'||report.gr2.nativeDecoder!=='native-read-pass'||report.gr2.roundtripGeometry!=='pass'||!Number.isSafeInteger(report.gr2.outputTriangles)||report.gr2.outputTriangles<=0)throw Error('Native GR2 verification missing');
 if(!Number.isSafeInteger(report.collisionTriangles)||report.collisionTriangles<0)throw Error('Invalid collision triangle count');
 if(report.collisionTriangles>0&&(report.amphycolWritten!==true||!['reader-validated','generator-report-and-magic-only'].includes(report.validation)))throw Error('Native collision verification missing');
 if(report.collisionTriangles===0&&report.amphycolWritten)throw Error('Unexpected collision output');
 return report.collisionTriangles>0?'generated':'no-source-collision';
}
async function exportMapModels(inventory,{io,join,root,convert,hash=null,cancel=()=>{},progress=()=>{},objectScaling='baked',jobKeys=null,fatalError=()=>false}){
 const all=modelJobs(inventory,objectScaling),assets=[];
 if(jobKeys!==null&&(!(jobKeys instanceof Set)||!jobKeys.size||[...jobKeys].some(k=>!all.some(j=>j.key===k))))throw Error('Invalid retry job selection');
 const jobs=jobKeys===null?all:all.filter(j=>jobKeys.has(j.key));
 await io.mkdir(root);
 for(let i=0;i<jobs.length;i++){
  cancel();const j=jobs[i],dir=join(root,j.folder),stem=j.stem+'.metin2';
  progress('Converting map models',i+1,jobs.length);
  // mkdir exclusively, outside catch: never delete an existing directory.
  await io.mkdir(dir);
  try{
   await convert(j,join(dir,j.stem+'.obj'));
   cancel();
   const report=JSON.parse(await io.readFile(join(dir,stem+'.collision.json'),'utf8'));
   const collision=checkModelReport(j,report);
   const regular=async file=>{const stat=await io.lstat(join(dir,file));if(!stat.isFile()||stat.size<=0)throw Error('Missing/invalid output '+file);};
   await regular(stem+'.gr2');
   if(collision==='generated')await regular(stem+'.amphycol');
   const hashes=hash?{gr2Sha256:hash(await io.readFile(join(dir,stem+'.gr2'))),amphycolSha256:collision==='generated'?hash(await io.readFile(join(dir,stem+'.amphycol'))):null}:{};
   if(!Array.isArray(report.dds))throw Error('Missing native DDS inventory');
   for(const e of report.dds){
    if(typeof e.file!=='string'||!/^[a-z0-9_-]+\.dds$/i.test(e.file))throw Error('Invalid DDS output name');
    await regular(e.file);
   }
   assets.push({...j,...hashes,status:'converted',gr2:j.folder+'/'+stem+'.gr2',collision,amphycol:collision==='generated'?j.folder+'/'+stem+'.amphycol':null,report:j.folder+'/'+stem+'.collision.json',dds:report.dds.map(e=>({file:j.folder+'/'+e.file,sha256:e.sha256})),scale:j.scale});
  }catch(e){
   await io.rm(dir,{recursive:true,force:true});
   cancel();
   if(fatalError(e))throw e;
   assets.push({...j,status:'failed',error:String(e.message||e).slice(0,1000)});
  }
 }
 return {version:objectScaling==='instance'?2:1,...(objectScaling==='instance'?{objectScaling:'instance'}:{}),scope:objectScaling==='instance'?'per-bundle canonical model IDs; original pivot; placement scale retained in inventory':'per-bundle unique model IDs and source scale variants; original pivot; no native placement',readyForNativePlacement:false,assets,converted:assets.filter(a=>a.status==='converted').length,failed:assets.filter(a=>a.status==='failed').length};
}
// Counts work with both complete inventory objects and manifest summaries.
function bundleCoverageIncomplete(model,inventory){
 const count=v=>Array.isArray(v)?v.length:v??0;
 return !!((model&&(model.failed>0||model.converted===0))||(inventory&&(count(inventory.unresolved)>0||count(inventory.conflicts)>0)));
}
module.exports={bundleCoverageIncomplete,assetExportProfile,modelJobs,checkModelReport,exportMapModels,instanceScale,scalingMode};
