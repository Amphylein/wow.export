'use strict';
// A cache scoped to one bundle. Do not reuse stale models across WoW builds.
function assetExportProfile(config,env={}){
 const fail=msg=>{throw Error('Metin2 map models: '+msg);};
 if(config.metin2WriteGr2!==true||config.metin2WriteDDS!==true||config.metin2WriteAmphycol!==true||config.modelsExportTextures!==true||config.modelsExportAlpha!==true)fail('enable GR2, DDS, AMPHYCOL, model textures and alpha');
 if(!String(config.metin2Gr2ConverterPath||env.M2_GR2_CONVERTER||'').trim()||!String(config.metin2GeneratorPath||env.M2_AMPHYCOL_GENERATOR||'').trim()||!String(config.metin2TexconvPath||env.M2_TEXCONV||'').trim())fail('configure native GR2, collision generator and texconv paths');
 if(Number(config.metin2Scale)!==96||(config.metin2Pivot||'original')!=='original'||['X','Y','Z'].some(a=>Number(config['metin2Rotation'+a]??0)!==0))fail('set scale 96, original pivot and zero XYZ rotation');
 if(config.metin2IncludeDoodads||config.metin2MirrorDDS)fail('disable WMO doodad baking and automatic DDS mirror for staged map export');
 if(!config.metin2TexturePrefix||String(config.metin2TexturePrefix).trim()!==String(config.metin2TexturePrefix).trim().replace(/\\/g,'/').replace(/\/+$/,''))fail('set an explicit game texture prefix with forward slashes and no trailing slash');
}
function modelJobs(inventory){
 if(inventory?.version!==1||!Array.isArray(inventory.assets))throw Error('Invalid map asset inventory');
 const jobs=new Map();
 for(const a of inventory.assets){
  if(!['M2','WMO'].includes(a.type)||!Number.isSafeInteger(a.fileDataID)||a.fileDataID<=0||a.fileDataID>0xffffffff)throw Error('Invalid map asset ID');
  const key=a.type+':'+a.fileDataID;
  if(jobs.has(key))continue;
  const raw=typeof a.sourceName==='string'?a.sourceName.split(/[\\/]/).pop().replace(/\.[^.]+$/,''):'';
  const name=(raw.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,64)||a.type.toLowerCase())+'_'+a.fileDataID;
  jobs.set(key,{type:a.type,fileDataID:a.fileDataID,sourceName:a.sourceName||null,key,folder:a.type.toLowerCase()+'_'+a.fileDataID,stem:name});
 }
 return [...jobs.values()].sort((a,b)=>a.type.localeCompare(b.type)||a.fileDataID-b.fileDataID);
}
function checkModelReport(job,report){
 if(report?.version!==2||report.source?.type!==job.type||Number(report.source?.fileDataID)!==job.fileDataID||report.units!=='centimetres'||report.axis!=='Z-up'||report.scale!==96||report.pivotMode!=='original'||!Array.isArray(report.rotationDegreesXYZ)||report.rotationDegreesXYZ.length!==3||report.rotationDegreesXYZ.some(n=>n!==0))throw Error('Native model identity or transform mismatch');
 if(report.gr2?.backend!=='granny-sdk'||report.gr2.nativeDecoder!=='native-read-pass'||report.gr2.roundtripGeometry!=='pass'||!Number.isSafeInteger(report.gr2.outputTriangles)||report.gr2.outputTriangles<=0)throw Error('Native GR2 verification missing');
 if(!Number.isSafeInteger(report.collisionTriangles)||report.collisionTriangles<0)throw Error('Invalid collision triangle count');
 if(report.collisionTriangles>0&&(report.amphycolWritten!==true||!['reader-validated','generator-report-and-magic-only'].includes(report.validation)))throw Error('Native collision verification missing');
 if(report.collisionTriangles===0&&report.amphycolWritten)throw Error('Unexpected collision output');
 return report.collisionTriangles>0?'generated':'no-source-collision';
}
async function exportMapModels(inventory,{io,join,root,convert,cancel=()=>{},progress=()=>{}}){
 const jobs=modelJobs(inventory),assets=[];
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
   if(!Array.isArray(report.dds))throw Error('Missing native DDS inventory');
   for(const e of report.dds){
    if(typeof e.file!=='string'||!/^[a-z0-9_-]+\.dds$/i.test(e.file))throw Error('Invalid DDS output name');
    await regular(e.file);
   }
   assets.push({...j,status:'converted',gr2:j.folder+'/'+stem+'.gr2',collision,amphycol:collision==='generated'?j.folder+'/'+stem+'.amphycol':null,report:j.folder+'/'+stem+'.collision.json',dds:report.dds.map(e=>({file:j.folder+'/'+e.file,sha256:e.sha256})),scale:96});
  }catch(e){
   await io.rm(dir,{recursive:true,force:true});
   cancel();
   assets.push({...j,status:'failed',error:String(e.message||e).slice(0,1000)});
  }
 }
 return {version:1,scope:'per-bundle unique model IDs; original pivot, unit placement scale; no native placement',readyForNativePlacement:false,assets,converted:assets.filter(a=>a.status==='converted').length,failed:assets.filter(a=>a.status==='failed').length};
}
module.exports={assetExportProfile,modelJobs,checkModelReport,exportMapModels};
