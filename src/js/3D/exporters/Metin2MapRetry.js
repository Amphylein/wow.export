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
async function toolPins(config,identity,{includeModels=true}={}){
 if(!plain(identity)||!isCommit(identity.exporterCommit)||typeof identity.metricVersion!=='string'||typeof identity.grannyVersion!=='string')fail('trusted current producer identity required');
 const paths={texconv:config.metin2TexconvPath};
 if(includeModels){const dir=path.dirname(config.metin2Gr2ConverterPath),genDir=path.dirname(config.metin2GeneratorPath);Object.assign(paths,{gr2:config.metin2Gr2ConverterPath,granny:path.join(dir,'granny2_x64.dll'),generator:config.metin2GeneratorPath,reader:path.join(genDir,process.platform==='win32'?'amphycol-converter.exe':'amphycol-converter')});}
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
async function inspectBundleContext(bundleRoot,readBundle,cancel){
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
  const bundle=readBundle(root),manifest=bundle.manifest,inventory=bundle.objectInventory;
  if(!inventory||manifest.modelExport?.path!=='objects/model-export.json')fail('model bundle required');
  if(manifest.coverageStatusVersion!==undefined&&manifest.coverageStatusVersion!==1)fail('unsupported coverage status version');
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
  if(success.length!==original.converted||failed.length!==original.failed||original.converted!==manifest.modelExport.converted||original.failed!==manifest.modelExport.failed)fail('model manifest counts disagree with inventory');
  return {root,before,bundle,manifest,inventory,original,mode,jobs,byKey,success,failed};
}

// Evidence collection is deliberately separate from approval. It never
// executes tools or CASC, generates an approval digest, or writes to a bundle.
const evidenceKinds=new Set(['runtime-log','export-log','settings','defaults','tool','build-metadata','source-manifest']);
async function inspectEvidence(input,cancel){
 if(!plain(input)||!evidenceKinds.has(input.kind)||typeof input.file!=='string'||!input.file.trim())fail('unknown or invalid evidence file');
 const file=path.resolve(input.file);
 await regular(file);
 const st=await fs.stat(file),digest=await fileHash(file);
 const evidence={kind:input.kind,file,sha256:digest,size:st.size,mtime:st.mtime.toISOString(),classification:'observed-at-audit; historical association not established'};
 if(input.kind==='runtime-log'||input.kind==='export-log'){
  const readline=require('node:readline'),stream=createReadStream(file);
  const lines=readline.createInterface({input:stream,crlfDelay:Infinity});
  const anchors=[],counts=Object.create(null);let n=0,truncated=false;
  try{
   for await(const line of lines){
    cancel();n++;
    let category=null,id=null;
    const match=/Loading (?:local|remote) CASC file (\d+)(?:\s|$)/i.exec(line);
    if(match){category='casc-read';id=Number(match[1]);}
    else if(/Loaded config defaults:|Loaded user config:/i.test(line))category='settings';
    else if(/Loading local CASC build:|Preloading remote CASC build:|BuildConfig:/i.test(line))category='build';
    else if(/Log pool overflow|log entries have been truncated/i.test(line))category='log-loss';
    else if(/Exporting (?:M2|WMO) model|Finished export|terrain bundle|model-export\.json|AMPHYCOL|No referenced geometry/i.test(line))category='export';
    if(category){
     counts[category]=(counts[category]||0)+1;
     if(anchors.length<10000)anchors.push({line:n,category,...(id===null?{}:{fileDataID:id})});else truncated=true;
    }
   }
  }finally{lines.close();stream.destroy();}
  // No raw log lines in this report: startup logs may contain private settings.
  evidence.logIndex={lines:n,counts,anchors,truncated};
 }
 cancel();
 if(await fileHash(file)!==digest)fail('evidence file changed during audit: '+file);
 return evidence;
}
async function inspectRetryBundle({bundleRoot,evidenceFiles=[],installedDDSDir=null,cancel=()=>{},progress=()=>{}}){
 const readBundle=require('./Metin2MapConvert').readBundle;
 const {root,before,manifest,inventory,mode,jobs,byKey,success,failed}=await inspectBundleContext(bundleRoot,readBundle,cancel);
 const captureProof=await require('./Metin2Provenance').inspectProvenance(root,manifest,cancel);
 const modelRoot=path.join(root,'objects','models'),observedJobs=[];
 let gr2=0,amphycol=0,dds=0,noSourceCollision=0,n=0;
 for(const job of jobs){
  cancel();const a=byKey.get(job.key);
  progress('Auditing model assets',++n,jobs.length);
  const item={key:job.key,type:job.type,fileDataID:job.fileDataID,status:a.status,sourceName:job.sourceName,scale:job.scale};
  if(a.status==='converted'){
   await verifyAsset(modelRoot,job,a,manifest.texturePrefix);
   const report=await json(path.join(modelRoot,...a.report.split('/')));
   gr2++;dds+=a.dds.length;
   if(a.collision==='generated')amphycol++;else noSourceCollision++;
   item.report={path:'objects/models/'+a.report,sha256:before['objects/models/'+a.report],units:report.units,axis:report.axis,scale:report.scale,pivotMode:report.pivotMode,rotationDegreesXYZ:report.rotationDegreesXYZ,geometryBudgetCm:report.geometryBudgetCm??null,collisionTriangles:report.collisionTriangles,validation:report.validation??null,gr2Backend:report.gr2.backend,
    // These are texture ID hints and hashes of exported DDS bytes, NOT
    // decoded CASC source bytes (see Metin2TextureStore.sourceSha256).
    textureHints:report.dds.map(d=>({file:d.file,sourceFileDataID:d.sourceFileDataID??null,sourceTexturePath:d.sourceTexturePath??null,convertedDDSHashHint:d.sourceSha256??null,outputSha256:d.sha256}))};
   item.assetHashes={gr2:a.gr2Sha256,amphycol:a.amphycolSha256,dds:a.dds};
  }else item.error=a.error;
  item.sourceClosureStatus=captureProof?.kind==='capture'?captureProof.record.jobs.find(j=>j.key===job.key)?.closureStatus??'unverified':captureProof?.kind==='retry'?'prior-approved-closure-not-current-approval':'unverified';
  observedJobs.push(item);
 }
 const modelDDSConflicts=[];
 if(installedDDSDir!==null){
  if(!path.isAbsolute(installedDDSDir))fail('select absolute installed DDS directory');
  for(let dir=path.resolve(installedDDSDir);;dir=path.dirname(dir)){
   const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())fail('installed DDS path traverses symlink/junction');if(path.dirname(dir)===dir)break;
  }
  for(const item of observedJobs.filter(j=>j.status==='converted'))for(const d of item.assetHashes.dds){
   cancel();const file=path.basename(d.file),dest=path.join(installedDDSDir,file);let stat;
   try{stat=await fs.lstat(dest);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(!stat){modelDDSConflicts.push({key:item.key,file,expectedSha256:d.sha256,status:'MISSING'});continue;}
   if(!stat.isFile()||stat.isSymbolicLink())fail('installed model DDS not regular: '+dest);
   const actualSha256=await fileHash(dest);modelDDSConflicts.push({key:item.key,file,expectedSha256:d.sha256,actualSha256,status:actualSha256===d.sha256?'IDENTICAL':'FIXED_BINDING_CONFLICT'});
  }
 }
 const evidence=[];
 for(const file of evidenceFiles){cancel();evidence.push(await inspectEvidence(file,cancel));}
 if(!same(await snapshot(root,cancel),before))fail('original bundle changed during audit');
 return {version:1,kind:'retry-provenance-audit',approvalStatus:'NOT_APPROVED',canRetry:false,
  bundle:{directory:root,mapDir:manifest.mapDir,texturePrefix:manifest.texturePrefix,objectScaling:mode,converted:success.length,failed:failed.length,incomplete:manifest.incomplete===true||bundleCoverageIncomplete(manifest.modelExport,inventory),hasPriorRetryReport:Object.hasOwn(before,'retry-report.json')},
  verifiedOutputFiles:{gr2,amphycol,dds,noSourceCollision,terrainDDS:manifest.dds.length},bundleSnapshot:before,observedJobs,evidence,...(captureProof?{capture:{kind:captureProof.kind,revisionId:captureProof.revisionId,origin:captureProof.origin,approvalStatus:'NOT_APPROVED'}}:{}),...(installedDDSDir===null?{}:{modelDDSConflicts}),
  missingHistoricalProof:captureProof?['independent INT review and approved evidence digest',...(observedJobs.some(j=>j.sourceClosureStatus==='incomplete')?['independently establish complete dependency closures for failed jobs']:[])]:['original exact source build/product/root and encoding identity','original effective options and producer source commit','original native binaries, Granny SDK and collision metric pins','complete historical decoded CASC dependency hashes for every job','independent INT review and approved evidence digest'],
  notes:['Output hashes verify existing bytes, not historical source identity.','Log anchors are line references only; startup settings and current tool hashes do not prove export-time settings.','No converter, CASC read, retry, or publication was performed.']};
}
async function auditCLI(argv){
 if(argv[0]!=='--inspect'||!argv[1])throw Error('Usage: node Metin2MapRetry.js --inspect <bundle> [--installed-dds <dir>] [--evidence <kind> <file>] ...');
 const evidenceFiles=[];let installedDDSDir=null;
 for(let i=2;i<argv.length;){
  if(argv[i]==='--installed-dds'&&argv[i+1]&&installedDDSDir===null){installedDDSDir=argv[i+1];i+=2;continue;}
  if(argv[i]!=='--evidence'||!argv[i+1]||!argv[i+2])throw Error('Expected --evidence <kind> <file> or --installed-dds <dir>');
  evidenceFiles.push({kind:argv[i+1],file:argv[i+2]});i+=3;
 }
 const report=await inspectRetryBundle({bundleRoot:argv[1],evidenceFiles,installedDDSDir});
 process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
// Factory only for test/integration dependency injection. Production entry
// always uses the established preflight, bundle reader and publication helper.
function createRetryRunner({preflight,readBundle,publishBundle,hashTools=toolPins,copyFile=fs.copyFile,resolveTools=async config=>config}){
 return async function retryTerrainBundle({bundleRoot,approvalBytes,approvalSha256,sourceBuild,producerIdentity,config,readSource,convertModel,cancel=()=>{},progress=()=>{}}){
  cancel();
  const approved=approvalRecord(approvalBytes,approvalSha256);
  if(sourceBuild!==approved.sourceBuild||typeof readSource!=='function'||typeof convertModel!=='function')fail('exact source build and trusted source/converter adapters required');
  const requested=immutableJSON(config);
  assetExportProfile(requested);
  if(profileSha256(requested)!==approved.profileSha256)fail('export profile differs from approved original');
  const {root,before,manifest,inventory,original,mode,jobs,byKey,success,failed}=await inspectBundleContext(bundleRoot,readBundle,cancel);
  if(!same(before,approved.files))fail('original bundle snapshot differs from approval');
  const captureProof=await require('./Metin2Provenance').checkCaptureApproval(root,manifest,approved,cancel);
  if(requested.metin2TexturePrefix!==manifest.texturePrefix)fail('texture prefix differs from approved bundle');
  if(!success.length||!failed.length)fail('retry requires nonzero converted and failed job counts');
  // A single originalTools pin cannot attest a revision produced by mixed
  // native tool chains. Until per-asset history is supported, reject it.
  let previousRetry=null;
  if(Object.hasOwn(before,'retry-report.json')){
   previousRetry=await json(await regular(path.join(root,'retry-report.json')));
   if(previousRetry.version!==1||!same(previousRetry.originalTools,approved.originalTools)||!same(previousRetry.retryTools,approved.originalTools)||previousRetry.sourceBuild!==approved.sourceBuild||previousRetry.profileSha256!==approved.profileSha256)
    fail('prior retry revision requires per-asset producer history approval; mixed historical tool pins cannot be collapsed');
  }
  const deps=jobDependencies(approved.jobs,jobs);
  progress('Checking native retry tools',0,1);
  // Resolve and hash the pinned tools BEFORE executing any native probe.
  const resolved=immutableJSON(await resolveTools({...requested},{includeModels:true,cancel}));
  if(profileSha256(resolved)!==approved.profileSha256||!same(await hashTools(resolved,producerIdentity),approved.retryTools))fail('effective tool/metric/SDK/profile pin mismatch');
  const effective=immutableJSON(await preflight({...resolved},{includeModels:true,cancel}));
  if(!same(effective,resolved)||!same(await hashTools(effective,producerIdentity),approved.retryTools))fail('native tool identity changed during preflight');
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
   const revised={...manifest,...(captureProof?{provenance:{version:1,path:'retry-report.json',status:'RETRY_REVISION',parentCapture:'provenance.json'}}:{}),coverageStatusVersion:1,incomplete,modelExport:{...manifest.modelExport,converted:merged.converted,failed:merged.failed}};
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
   if(previousRetry){
    const rel='retry-history/'+before['retry-report.json']+'.json',target=path.join(stage,...rel.split('/'));
    await fs.mkdir(path.dirname(target),{recursive:true});
    if(!Object.hasOwn(before,rel))await copyFile(path.join(root,'retry-report.json'),target,require('node:fs').constants.COPYFILE_EXCL);
    if(await fileHash(target)!==before['retry-report.json'])fail('previous retry report history differs');
    report.previousReport={path:rel,sha256:before['retry-report.json']};
   }
   if(captureProof){report.sourceProof={profileScope:approved.host.profileScope,origin:captureProof.origin,parentRevision:captureProof.revisionId,source:approved.host.source,jobs:approved.jobs,jobNames:approved.host.jobNames};report.parentRevisionSnapshot=sha(canonical(before));report.revisionId=sha(canonical({report,files:await snapshot(stage,cancel)}));}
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
 return createRetryRunner({preflight:require('./Metin2NativeAdapters').preflightMapTools,resolveTools:async(config,options)=>(await require('./Metin2NativeAdapters').resolveMapTools(config,options)).config,readBundle:require('./Metin2MapConvert').readBundle,publishBundle:require('./Metin2MapExport').publishCompletedBundle})(options);
}
module.exports={retryTerrainBundle,createRetryRunner,profileSha256,snapshot,inspectRetryBundle,approvalRecord,canonical,immutableJSON,toolPins,fileHash,verifyAsset};
if(require.main===module)auditCLI(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
