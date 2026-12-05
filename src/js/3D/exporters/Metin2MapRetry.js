'use strict';
// EXP-009-A: offline, single-writer, explicitly approved retry of an existing
// bundle. The host supplies the same native conversion adapter and a trusted
// source resolver. This module never fabricates provenance for old bundles.
const fs=require('node:fs/promises'),path=require('node:path');
const crypto=require('node:crypto'),{createReadStream}=require('node:fs');
const {assetExportProfile,modelJobs,checkModelReport,exportMapModels,scalingMode,bundleCoverageIncomplete}=require('./Metin2MapAssets');
const {inspectDDS}=require('./Metin2DDSValidation');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const isSha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const isCommit=v=>typeof v==='string'&&/^[a-f0-9]{40,64}$/.test(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function fail(message){const e=Error('Retry provenance: '+message);e.code='RETRY_PROVENANCE';throw e;}
function canonical(v){
 if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(plain(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 fail('non-JSON value in approved profile or evidence');
}
const same=(a,b)=>canonical(a)===canonical(b);
function deepFreeze(value){if(value&&typeof value==='object'){for(const child of Object.values(value))deepFreeze(child);Object.freeze(value);}return value;}
const immutableJSON=value=>deepFreeze(JSON.parse(canonical(value)));
const profileSha256=config=>sha(canonical(Object.fromEntries(Object.entries(config).filter(([k])=>!['metin2Gr2ConverterPath','metin2GeneratorPath','metin2TexconvPath'].includes(k)))));
const requiredTools=['texconv','gr2','granny','generator','reader'];
function checkToolPin(pin){
 if(!plain(pin)||!isCommit(pin.exporterCommit)||typeof pin.metricVersion!=='string'||!pin.metricVersion.trim()||typeof pin.grannyVersion!=='string'||!pin.grannyVersion.trim()||!plain(pin.files)||requiredTools.some(k=>!isSha(pin.files[k])))fail('complete original/current native tool, Granny SDK and metric pins required');
}
function approvalRecord(bytes,expected){
 if(!(Buffer.isBuffer(bytes)||typeof bytes==='string')||!isSha(expected)||sha(bytes)!==expected)fail('missing or mismatched independently approved evidence digest');
 let p;try{p=JSON.parse(bytes.toString());}catch{fail('invalid approval JSON');}
 if(p?.version!==1||typeof p.sourceBuild!=='string'||!p.sourceBuild.trim()||!isSha(p.profileSha256)||!plain(p.files)||!plain(p.jobs))fail('incomplete approval record');
 checkToolPin(p.originalTools);checkToolPin(p.retryTools);
 if(!same(p.originalTools,p.retryTools)&&(typeof p.compatibilityApproval!=='string'||!p.compatibilityApproval.trim()))fail('changed producer/tool/metric requires explicit compatibility approval');
 for(const [name,digest] of Object.entries(p.files))if(!name||!isSha(digest))fail('invalid bundle snapshot digest');
 return p;
}
async function fileHash(file){
 const h=crypto.createHash('sha256');
 for await(const data of createReadStream(file))h.update(data);
 return h.digest('hex');
}
async function regular(file){
 const st=await fs.lstat(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size<=0)fail('not a nonempty regular file: '+file);
 return file;
}
async function toolPins(config,identity){
 if(!plain(identity)||!isCommit(identity.exporterCommit)||typeof identity.metricVersion!=='string'||typeof identity.grannyVersion!=='string')fail('trusted current producer identity required');
 const dir=path.dirname(config.metin2Gr2ConverterPath),genDir=path.dirname(config.metin2GeneratorPath);
 const paths={texconv:config.metin2TexconvPath,gr2:config.metin2Gr2ConverterPath,granny:path.join(dir,'granny2_x64.dll'),generator:config.metin2GeneratorPath,reader:path.join(genDir,process.platform==='win32'?'amphycol-converter.exe':'amphycol-converter')};
 const hashes={};for(const [k,file] of Object.entries(paths))hashes[k]=await fileHash(await regular(file));
 return {exporterCommit:identity.exporterCommit,metricVersion:identity.metricVersion,grannyVersion:identity.grannyVersion,files:hashes};
}
async function snapshot(root,cancel=()=>{}){
 const result=Object.create(null),folded=new Set();
 async function walk(dir,rel){
  cancel();
  const st=await fs.lstat(dir);
  if(!st.isDirectory()||st.isSymbolicLink())fail('non-plain bundle directory: '+dir);
  for(const name of (await fs.readdir(dir)).sort()){
   cancel();
   if(!name||name==='.'||name==='..'||/[\\/:]/.test(name))fail('unsafe bundle entry: '+name);
   const child=rel?rel+'/'+name:name,key=child.toLowerCase(),file=path.join(dir,name);
   if(folded.has(key))fail('case-colliding bundle entry: '+child);
   folded.add(key);
   const info=await fs.lstat(file);
   if(info.isSymbolicLink())fail('symlink in bundle: '+child);
   if(info.isDirectory())await walk(file,child);
   else if(info.isFile())result[child]=await fileHash(file);
   else fail('non-regular bundle entry: '+child);
  }
 }
 await walk(root,'');return result;
}
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
async function verifyAsset(root,job,asset,prefix){
 for(const k of ['key','type','fileDataID','folder','stem','scaleRaw','scale'])if(asset[k]!==job[k])fail('job identity mismatch: '+job.key+' '+k);
 if(asset.status!=='converted')fail('asset is not converted: '+job.key);
 const rel=job.folder+'/'+job.stem+'.metin2',file=s=>path.join(root,...s.split('/'));
 if(asset.gr2!==rel+'.gr2'||asset.report!==rel+'.collision.json')fail('invalid asset paths: '+job.key);
 const report=await json(await regular(file(asset.report))),collision=checkModelReport(job,report);
 if(asset.collision!==collision||asset.amphycol!==(collision==='generated'?rel+'.amphycol':null))fail('collision manifest mismatch: '+job.key);
 if(!isSha(asset.gr2Sha256)||await fileHash(await regular(file(asset.gr2)))!==asset.gr2Sha256)fail('GR2 hash mismatch: '+job.key);
 if(collision==='generated'){
  const bytes=await fs.readFile(await regular(file(asset.amphycol)));
  if(!isSha(asset.amphycolSha256)||sha(bytes)!==asset.amphycolSha256||bytes.toString('ascii',0,8)!=='AMPHYCOL')fail('AMPHYCOL hash/magic mismatch: '+job.key);
 }else if(asset.amphycolSha256!==null)fail('missing explicit no-source-collision evidence: '+job.key);
 if(!Array.isArray(asset.dds)||!Array.isArray(report.dds)||asset.dds.length!==report.dds.length||!Array.isArray(report.materialBindings))fail('missing DDS/material evidence: '+job.key);
 const names=new Set();
 for(const [i,d] of report.dds.entries()){
  const entry=asset.dds[i];
  if(!/^[a-z0-9_-]+\.dds$/i.test(d.file)||names.has(d.file)||entry.file!==job.folder+'/'+d.file||!isSha(d.sha256)||entry.sha256!==d.sha256||!['BC3_UNORM','B8G8R8A8_UNORM'].includes(d.format))fail('invalid DDS inventory: '+job.key);
  const bytes=await fs.readFile(await regular(file(entry.file))),info=inspectDDS(bytes,d.format);
  if(sha(bytes)!==d.sha256||['width','height','mips'].some(k=>info[k]!==d[k]))fail('DDS hash/dimensions mismatch: '+job.key);
  names.add(d.file);
 }
 for(const b of report.materialBindings)if(typeof b.texture!=='string'||!b.texture.startsWith(prefix+'/')||!names.has(b.texture.slice(prefix.length+1)))fail('unverified GR2 material reference: '+job.key);
}
function jobDependencies(approved,jobs){
 if(Object.keys(approved).length!==jobs.length)fail('approval must cover every original job, not just failures');
 const all=new Map(),byJob=new Map();
 for(const job of jobs){
  if(!Object.hasOwn(approved,job.key))fail('missing dependency evidence: '+job.key);
  const deps=approved[job.key];
  if(!Array.isArray(deps)||!deps.length||deps.filter(d=>d?.role==='root'&&d.id===job.fileDataID).length!==1||deps.filter(d=>d?.role==='root').length!==1)fail('missing exact root dependency: '+job.key);
  const allowed=new Map();
  for(const d of deps){
   if(!Number.isSafeInteger(d?.id)||d.id<1||d.id>0xffffffff||!isSha(d.sha256)||typeof d.role!=='string'||!d.role.trim())fail('invalid dependency: '+job.key);
   if((all.has(d.id)&&all.get(d.id)!==d.sha256)||(allowed.has(d.id)&&allowed.get(d.id)!==d.sha256))fail('conflicting source hashes: '+d.id);
   all.set(d.id,d.sha256);allowed.set(d.id,d.sha256);
  }
  byJob.set(job.key,allowed);
 }
 return {all,byJob};
}
async function checkedSource(readSource,id,digest){
 let bytes;
 try{bytes=await readSource(id);}catch(e){fail('source dependency unavailable: '+id+' ('+e.message+')');}
 if(!(Buffer.isBuffer(bytes)||bytes instanceof Uint8Array)||sha(bytes)!==digest)fail('source dependency hash mismatch: '+id);
 return bytes;
}
function fatalIO(error){
 for(let e=error;e;e=e.cause)if(['ENOSPC','EDQUOT','EIO','EROFS','EACCES','EPERM','EMFILE','ENFILE'].includes(e.code))return true;
 return false;
}
// Factory only for test/integration dependency injection. Production entry
// always uses the established preflight, bundle reader and publication helper.
function createRetryRunner({preflight,readBundle,publishBundle,hashTools=toolPins,copyFile=fs.copyFile}){
 return async function retryTerrainBundle({bundleRoot,approvalBytes,approvalSha256,sourceBuild,producerIdentity,config,readSource,convertModel,cancel=()=>{},progress=()=>{}}){
  cancel();
  const approved=approvalRecord(approvalBytes,approvalSha256);
  if(sourceBuild!==approved.sourceBuild||typeof readSource!=='function'||typeof convertModel!=='function')fail('exact source build and trusted source/converter adapters required');
  const requested=immutableJSON(config);
  assetExportProfile(requested);
  if(profileSha256(requested)!==approved.profileSha256)fail('export profile differs from approved original');
  // Windows may return a long path for an ordinary DOS 8.3 alias. Compare
  // filesystem objects, not spelling; reject symlinks/junctions explicitly.
  const requestedRoot=path.resolve(bundleRoot);
  for(let dir=requestedRoot;;dir=path.dirname(dir)){
   const st=await fs.lstat(dir);
   if(!st.isDirectory()||st.isSymbolicLink())fail('bundle path must not traverse symlinks or junctions: '+dir);
   if(path.dirname(dir)===dir)break;
  }
  const root=await fs.realpath(requestedRoot);
  const before=await snapshot(root,cancel);
  if(!same(before,approved.files))fail('original bundle snapshot differs from approval');
  const bundle=readBundle(root),manifest=bundle.manifest,inventory=bundle.objectInventory;
  if(!inventory||manifest.modelExport?.path!=='objects/model-export.json')fail('model bundle required');
  if(manifest.coverageStatusVersion!==undefined&&manifest.coverageStatusVersion!==1)fail('unsupported coverage status version');
  if(requested.metin2TexturePrefix!==manifest.texturePrefix)fail('texture prefix differs from approved bundle');
  const original=await json(path.join(root,'objects','model-export.json')),mode=scalingMode(original.objectScaling??'baked');
  if(original.version!==(mode==='instance'?2:1)||mode!==scalingMode(manifest.modelExport.objectScaling??'baked')||!Array.isArray(original.assets))fail('invalid model manifest version/scaling');
  const jobs=modelJobs(inventory,mode),byKey=new Map(original.assets.map(a=>[a.key,a]));
  if(byKey.size!==original.assets.length||jobs.length!==byKey.size)fail('duplicate or missing model job keys');
  const success=[],failed=[];
  for(const job of jobs){
   const asset=byKey.get(job.key);
   if(!asset||['key','type','fileDataID','folder','stem','scaleRaw','scale'].some(k=>asset[k]!==job[k]))fail('model identity differs from inventory: '+job.key);
   if(asset.status==='converted')success.push(job);
   else if(asset.status==='failed'){
    if(typeof asset.error!=='string'||!asset.error.trim())fail('missing failed-job diagnosis: '+job.key);
    if(Object.keys(before).some(p=>p.startsWith('objects/models/'+job.folder+'/')))fail('unexpected artifacts in failed job: '+job.key);
    failed.push(job);
   }else fail('invalid job status: '+job.key);
  }
  if(!success.length||!failed.length||success.length!==original.converted||failed.length!==original.failed||original.converted!==manifest.modelExport.converted||original.failed!==manifest.modelExport.failed)fail('retry requires matching nonzero converted and failed job counts');
  const deps=jobDependencies(approved.jobs,jobs);
  progress('Checking native retry tools',0,1);
  const effective=immutableJSON(await preflight({...requested},{includeModels:true,cancel}));
  if(profileSha256(effective)!==approved.profileSha256||!same(await hashTools(effective,producerIdentity),approved.retryTools))fail('effective tool/metric/SDK/profile pin mismatch');
  const modelRoot=path.join(root,'objects','models');
  for(const job of success){cancel();await verifyAsset(modelRoot,job,byKey.get(job.key),manifest.texturePrefix);}
  let n=0;
  for(const [id,digest] of deps.all){cancel();await checkedSource(readSource,id,digest);progress('Verifying original model dependencies',++n,deps.all.size);}
  const parent=path.dirname(root),stage=await fs.mkdtemp(path.join(parent,'.retry-stage-'));
  const final=path.join(parent,path.basename(root)+'_retry_'+crypto.randomBytes(8).toString('hex'));
  let completed=false;
  try{
   // Byte copies, not hardlinks: no writes to the original bundle.
   for(const [rel,digest] of Object.entries(before)){
    cancel();
    if(['terrain-bundle.json','objects/model-export.json','retry-report.json'].includes(rel))continue;
    const dest=path.join(stage,...rel.split('/'));
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await copyFile(path.join(root,...rel.split('/')),dest,require('node:fs').constants.COPYFILE_EXCL);
    if(await fileHash(dest)!==digest)fail('copied file differs: '+rel);
   }
   const work=path.join(stage,'.retry-models'),keys=new Set(failed.map(j=>j.key));
   const rerun=await exportMapModels(inventory,{io:fs,join:path.join,root:work,objectScaling:mode,jobKeys:keys,hash:sha,cancel,progress,fatalError:e=>e.code==='RETRY_PROVENANCE'||fatalIO(e),convert:async(job,out)=>{
    const allowed=deps.byJob.get(job.key),used=new Set();let violation=null;
    const readVerifiedSource=async id=>{
     try{cancel();if(!allowed.has(id))fail('unapproved dependency '+id+' for '+job.key);
      const bytes=await checkedSource(readSource,id,allowed.get(id));used.add(id);return bytes;
     }catch(e){violation=e;throw e;}
    };
    // Host contract: all source access during conversion must use this resolver;
    // no live mutable global config, no unverified fallback CASC dependency.
    // A loader catching a dependency error cannot turn it into a verified asset.
    try{await convertModel(job,out,effective,readVerifiedSource);}catch(e){throw violation||e;}
    if(violation)throw violation;
    if(used.size!==allowed.size)fail('converter did not read the approved dependency closure: '+job.key);
   }});
   const fresh=new Map(rerun.assets.map(a=>[a.key,a]));
   if(fresh.size!==failed.length)fail('retry result keys mismatch');
   for(const job of failed){
    cancel();const a=fresh.get(job.key);
    if(!a)fail('missing retry result: '+job.key);
    if(a.status==='converted'){
     await verifyAsset(work,job,a,manifest.texturePrefix);
     await fs.rename(path.join(work,job.folder),path.join(stage,'objects','models',job.folder));
    }
   }
   await fs.rm(work,{recursive:true});
   const assets=original.assets.map(a=>fresh.get(a.key)??a);
   const merged={...original,assets,converted:assets.filter(a=>a.status==='converted').length,failed:assets.filter(a=>a.status==='failed').length};
   // The Map Creator installs textures into a shared game prefix. A new model
   // must not introduce different bytes under an existing texture filename.
   const textures=new Map();
   const registerDDS=(file,digest)=>{const name=path.posix.basename(file).toLowerCase();if(textures.has(name)&&textures.get(name)!==digest)fail('conflicting DDS bytes at game texture path: '+name);textures.set(name,digest);};
   for(const e of manifest.dds)registerDDS(e.file,e.sha256);
   for(const a of assets)if(a.status==='converted')for(const e of a.dds)registerDDS(e.file,e.sha256);
   const incomplete=bundleCoverageIncomplete(merged,inventory);
   const revised={...manifest,coverageStatusVersion:1,incomplete,modelExport:{...manifest.modelExport,converted:merged.converted,failed:merged.failed}};
   const report={version:1,sourceBundle:path.basename(root),approvalSha256,sourceBuild,originalTools:approved.originalTools,retryTools:approved.retryTools,profileSha256:approved.profileSha256,originalConverted:success.length,attempted:failed.length,converted:merged.converted,failed:merged.failed,incomplete,results:failed.map(j=>({key:j.key,previousError:byKey.get(j.key).error,status:fresh.get(j.key).status,...(fresh.get(j.key).error?{error:fresh.get(j.key).error}:{})})),preserved:success.map(j=>({key:j.key,gr2Sha256:byKey.get(j.key).gr2Sha256,amphycolSha256:byKey.get(j.key).amphycolSha256,dds:byKey.get(j.key).dds}))};
   // Recheck all preserved bytes (including terrain/ADTs) and the original.
   for(const [rel,digest] of Object.entries(before)){
    if(['terrain-bundle.json','objects/model-export.json','retry-report.json'].includes(rel))continue;
    cancel();if(await fileHash(path.join(stage,...rel.split('/')))!==digest)fail('preserved byte hash changed: '+rel);
   }
   if(!same(await snapshot(root,cancel),before))fail('original bundle changed during retry');
   if(!same(await hashTools(effective,producerIdentity),approved.retryTools))fail('native tool identity changed during retry');
   const write=(file,obj)=>fs.writeFile(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
   await write(path.join(stage,'objects','model-export.json'),merged);
   await write(path.join(stage,'terrain-bundle.json'),revised);
   await write(path.join(stage,'retry-report.json'),report);
   readBundle(stage); // existing terrain/bundle validation, never regenerate ADTs
   await snapshot(stage,cancel); // reject symlink/special-file outputs before publish
   completed=true;cancel();
   await publishBundle(stage,final,{cancel});
   return {directory:final,incomplete,attempted:failed.length,preserved:success.length,converted:merged.converted,failed:merged.failed};
  }catch(error){
   if(completed){
    const recovery=Error('Verified retry stage preserved; no revision published: '+stage+'; intended destination: '+final+'; '+error.message,{cause:error});
    recovery.code=error.code||'RETRY_PUBLICATION_FAILED';recovery.recoveryDirectory=stage;recovery.intendedDestination=final;throw recovery;
   }
   await fs.rm(stage,{recursive:true,force:true});throw error;
  }
 };
}
function retryTerrainBundle(options){
 return createRetryRunner({preflight:require('./Metin2NativeAdapters').preflightMapTools,readBundle:require('./Metin2MapConvert').readBundle,publishBundle:require('./Metin2MapExport').publishCompletedBundle})(options);
}
module.exports={retryTerrainBundle,createRetryRunner,profileSha256,snapshot};
