'use strict';
// Prospective observations, not an INT approval and not historical proof.
// Uses the same ExportContext, source selection, preflight and output verifier
// as the approved retry path. No decoded CASC source bytes are stored in JSON.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {createExportContext,identity,matchSource}=require('./Metin2ExportContext');
const {canonical,immutableJSON,toolPins,fileHash,snapshot,verifyAsset,profileSha256}=require('./Metin2MapRetry');
const {resolveMapTools,preflightMapTools}=require('./Metin2NativeAdapters');
const {assetExportProfile,modelJobs,exportMapModels}=require('./Metin2MapAssets');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const digest=v=>sha(canonical(v));
const isSha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const fail=m=>Object.assign(Error('Prospective provenance: '+m),{code:'RETRY_PROVENANCE'});
const clean=v=>JSON.parse(JSON.stringify(v));
const same=(a,b)=>canonical(a)===canonical(b);
const roles=new Set(['root','skin','wmo-group','texture','animation','wdt','adt-root','adt-tex0','adt-obj0','terrain-texture']);
// An explicit versioned projection; only these settings reach the static
// native map path. Do not copy unrelated UI settings/URLs/account credentials.
const profileScope='metin2-static-map-v1';
// INT-ACCEPTANCE-2026-12-06: final isolated 6659039 Windows tool pair.
const diagnosticToolPins=Object.freeze({generator:'c8557c667c0c007e461c4b9b2567bd1aefb76bde3e0c16644b68a8fd8cdbea85',reader:'5b18d8eea75831257d2bb8e22e251fd592730db00829b6a999cb82f98f373d8a'});
const optionKeys=('metin2Scale metin2IncludeDoodads metin2WritePreview metin2WriteGr2 metin2PreserveFx metin2AnimateUV metin2AnimateColor metin2Billboards metin2Particles metin2WriteRig metin2AnimateWmoDoodads metin2PlatformBone metin2PlatformClip metin2PlatformWhole metin2WriteDDS metin2DDSFormat metin2TexconvPath metin2Gr2ConverterPath metin2GeneratorPath metin2TexturePrefix metin2MirrorDDS metin2DDSMirrorDirectory metin2AllowNonDDS metin2RotationX metin2RotationY metin2RotationZ metin2Pivot metin2PivotX metin2PivotY metin2PivotZ metin2WriteAmphycol modelsExportTextures modelsExportAlpha modelsExportUV2 modelsExportCollision modelsExportWMOGroups modelsExportSkin modelsExportSkel modelsExportBone modelsExportAnim modelsExportAnimations exportM2Bones exportM2Meta exportWMOMeta overwriteFiles pathFormat removePathSpaces enableSharedChildren enableSharedTextures enableAbsoluteCSVPaths').split(' ');
function mapOptions(config){return immutableJSON(Object.fromEntries(optionKeys.filter(k=>Object.hasOwn(config,k)).map(k=>[k,config[k]])));}
function parseProducer(bytes,pin,includeModels){
 if(!(Buffer.isBuffer(bytes)||typeof bytes==='string')||!isSha(pin)||sha(bytes)!==pin)throw fail('independently recorded producer manifest digest required');
 let p;try{p=JSON.parse(bytes.toString());}catch{throw fail('invalid producer manifest');}
 if(p?.version!==1||!(/^[a-f0-9]{40,64}$/.test(p.exporterCommit??''))||!isSha(p.artifactSha256)||!p.files||typeof p.files!=='object'||!p.packageFiles||typeof p.packageFiles!=='object'||Array.isArray(p.packageFiles)||!Object.keys(p.packageFiles).length||Object.values(p.packageFiles).some(v=>!isSha(v)))throw fail('complete exporter/package/tool identity required');
 if(includeModels&&(typeof p.metricVersion!=='string'||!p.metricVersion.trim()||typeof p.grannyVersion!=='string'||!p.grannyVersion.trim()))throw fail('model producer needs Granny and metric identity');
 return immutableJSON(includeModels?p:{...p,metricVersion:'not-applicable',grannyVersion:'not-applicable'});
}
const writeJSON=(file,v)=>fs.writeFile(file,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
function failureClass(e){const s=String(e?.message??e??'');return /No referenced geometry to measure/i.test(s)?'NO_REFERENCED_GEOMETRY':/AMPHYCOL|Generator report/i.test(s)?'COLLISION_VALIDATION':/GR2|Granny/i.test(s)?'NATIVE_GR2':/DDS|texture|BLP/i.test(s)?'TEXTURE':/source|dependency|CASC|root entry|encoding/i.test(s)?'SOURCE_DEPENDENCY':'OTHER';}
function assertSourceIdentity(source){
 for(const k of ['buildKey','buildName','product','root','encoding'])if(typeof source[k]!=='string'||!source[k].trim())throw fail('missing active source '+k);
 if(!Number.isSafeInteger(source.locale)||source.locale<=0)throw fail('missing source locale');
}
function sourceFilePin(casc,id){
 if(!Number.isSafeInteger(id)||id<1||id>0xffffffff||typeof casc.getFileIdentity!=='function')throw fail('missing exact CASC file identity for '+id);
 const p=casc.getFileIdentity(id);
 if(!p||!(/^[a-f0-9]{32}$/i.test(p.contentKey??''))||!(/^[a-f0-9]{32}$/i.test(p.encodingKey??''))||!Number.isInteger(p.localeFlags)||!Number.isInteger(p.contentFlags))throw fail('invalid root/encoding selection for '+id);
 return immutableJSON(p);
}
async function createCaptureSession({config,casc,listfile,wrap,producerBytes,producerDigest,artifactPath,packageRoot,includeModels=false,expectedToolPins=null,cancel=()=>{},resolveTools=resolveMapTools,hashTools=toolPins,preflight=preflightMapTools}){
 if(typeof wrap!=='function'||typeof listfile?.getByID!=='function'||typeof listfile?.getByFilename!=='function')throw fail('source adapters required');
 const producer=parseProducer(producerBytes,producerDigest,includeModels),source=immutableJSON(identity(casc));
 if(expectedToolPins)for(const [k,v] of Object.entries(expectedToolPins))if(producer.files[k]!==v)throw fail('diagnostic producer tool pin mismatch: '+k);
 assertSourceIdentity(source);if(producer.source)matchSource(casc,producer.source);
 const cfg=mapOptions(config);
 if(cfg.metin2MirrorDDS)throw fail('disable DDS mirror for isolated provenance capture');
 if(includeModels)assetExportProfile(cfg);
 if(!path.isAbsolute(artifactPath)||!path.isAbsolute(packageRoot??''))throw fail('absolute packaged exporter identity required');
 const artifactRel=path.relative(packageRoot,artifactPath).split(path.sep).join('/');
 if(artifactRel.startsWith('../')||!Object.hasOwn(producer.packageFiles,artifactRel)||producer.packageFiles[artifactRel]!==producer.artifactSha256||await fileHash(artifactPath)!==producer.artifactSha256)throw fail('packaged exporter artifact mismatch');
 const resolved=immutableJSON((await resolveTools(cfg,{includeModels,cancel})).config);
 const checkPins=async()=>{
  cancel();matchSource(casc,source);
  if(await fileHash(artifactPath)!==producer.artifactSha256||!same(await snapshot(packageRoot,cancel),producer.packageFiles))throw fail('packaged exporter files changed or differ from producer manifest');
  const actual=await hashTools(resolved,producer,{includeModels});
  for(const [k,v] of Object.entries(actual.files))if(!isSha(producer.files[k])||producer.files[k]!==v)throw fail('native tool identity mismatch: '+k);
  if(!same(actual,{exporterCommit:producer.exporterCommit,metricVersion:producer.metricVersion,grannyVersion:producer.grannyVersion,files:actual.files}))throw fail('producer identity mismatch');
  return immutableJSON(actual);
 };
 const tools=await checkPins(); // before any native probe
 const effective=immutableJSON(await preflight(resolved,{includeModels,cancel}));
 if(!same(effective,resolved)||!same(await checkPins(),tools))throw fail('tool/options changed during preflight');
 const nameByID=new Map(),idByName=new Map(),sourceByID=new Map(),jobs=new Map();
 let diagnosticRoot=null,finished=false;
 const lookup=(kind,key)=>{
  cancel();matchSource(casc,source);
  const map=kind==='id'?nameByID:idByName;
  const raw=kind==='id'?listfile.getByID(key):listfile.getByFilename(key);
  const value=raw??null;
  if(value!==null&&(kind==='id'?typeof value!=='string'||!value.trim():!Number.isSafeInteger(value)||value<1))throw fail('invalid listfile decision: '+key);
  if(map.has(key)&&map.get(key)!==value)throw fail('listfile decision changed: '+key);
  map.set(key,value);return value;
 };
 const terrain={key:'terrain',status:'pending',reads:[],names:[],observations:[],rawArtifacts:[]};
 const contextFor=(record,model)=>{
  const remember=(kind,key)=>{
   const v=lookup(kind,key);
   record.names.push({kind,key,value:v});
   if(model&&kind==='name'&&v===null)throw Error('Missing source name: '+key);
   return v??undefined;
  };
  return createExportContext({config:effective,wrap,cancel,capture:{byID:id=>remember('id',id),byName:name=>remember('name',name),diagnostic:async(event,data)=>{
   if(event==='collision-input'){
    const {text,...rest}=data,observed={event,...clean(rest),sha256:sha(text)};
    if(diagnosticRoot&&data.triangles){const file=record.folder+'.phys.obj';await fs.writeFile(path.join(diagnosticRoot,file),text,{flag:'wx'});observed.file=file;}
    record.observations.push(observed);
   }else{
    const observed={event,...clean(data)};
    if(['generator-failure','generator-report'].includes(event)&&diagnosticRoot&&typeof data.nativeReport==='string'){
     const file=record.folder+'.'+event+'.json';await fs.writeFile(path.join(diagnosticRoot,file),data.nativeReport,{flag:'wx'});observed.nativeReportFile=file;observed.nativeReportSha256=sha(data.nativeReport);
    }
    record.observations.push(observed);
   }
  }},readVerifiedSource:async(id,role)=>{
   const item={id:Number.isSafeInteger(id)?id:null,role,status:'attempted'};record.reads.push(item);
   try{
    cancel();matchSource(casc,source);
    if(!roles.has(role))throw fail('unannotated source dependency role: '+role);
    const pin=sourceFilePin(casc,id);Object.assign(item,pin);
    const raw=await casc.getFile(id,false,true,false,false,pin.contentKey);
    matchSource(casc,source);
    if(!same(sourceFilePin(casc,id),pin))throw fail('root/encoding decision changed during read: '+id);
    if(!Buffer.isBuffer(raw?.raw))throw fail('CASC returned no decoded buffer: '+id);
    const bytes=Buffer.from(raw.raw);
    if(crypto.createHash('md5').update(bytes).digest('hex')!==pin.contentKey.toLowerCase())throw fail('decoded content key mismatch: '+id);
    const proof={...pin,sha256:sha(bytes),size:bytes.length};
    if(sourceByID.has(id)&&!same(sourceByID.get(id),proof))throw fail('decoded dependency changed: '+id);
    sourceByID.set(id,proof);Object.assign(item,proof,{status:'read'});cancel();return bytes;
   }catch(e){item.status='failed';item.error=String(e.message||e);throw e;}
  }});
 };
 const terrainContext=contextFor(terrain,false);
 const recordTerrainArtifact=async(role,file,relative)=>{const entry=terrain.reads.filter(r=>r.role===role&&r.status==='read').at(-1);if(!entry||await fileHash(file)!==entry.sha256)throw fail('saved raw terrain bytes differ from source: '+relative);terrain.rawArtifacts.push({role,id:entry.id,path:relative,sha256:entry.sha256});};
 const assertStable=async()=>{
  if(!same(await checkPins(),tools))throw fail('native tool pins changed');
  for(const [k,v] of nameByID)if((listfile.getByID(k)??null)!==v)throw fail('listfile ID changed: '+k);
  for(const [k,v] of idByName)if((listfile.getByFilename(k)??null)!==v)throw fail('listfile name changed: '+k);
  for(const [id,p] of sourceByID){const {sha256,size,...pin}=p;if(!same(sourceFilePin(casc,id),pin))throw fail('root/encoding changed: '+id);}
 };
 const convert=async(job,out,adapter)=>{
  if(finished||jobs.has(job.key))throw fail('duplicate or closed model job: '+job.key);
  const record={key:job.key,type:job.type,fileDataID:job.fileDataID,folder:job.folder,scaleRaw:job.scaleRaw,scale:job.scale,sourceName:job.sourceName,status:'pending',reads:[],names:[],observations:[]};jobs.set(job.key,record);
  const context=contextFor(record,true);
  try{await adapter(job,out,effective,context);context.assertVerified();record.status='converted-pending-output-check';}
  catch(e){record.status='failed';record.failure={class:failureClass(e),message:String(e.message||e)};try{context.assertVerified();}catch(v){if(v.code==='RETRY_PROVENANCE')throw v;}throw e;}
 };
 const finalize=async({root,modelExport,selection,terrainConfig,kind='bundle'})=>{
  if(finished)throw fail('capture already finalized');finished=true;
  cancel();terrainContext.assertVerified();await assertStable();
  if(kind==='bundle')terrain.status='observed-complete';else terrain.status='not-requested';
  const modelRoot=path.join(root,kind==='bundle'?'objects/models':'models');
  const assets=modelExport?.assets??[];
  if(assets.length!==jobs.size)throw fail('missing model job observations');
  for(const a of assets){
   cancel();const j=jobs.get(a.key);if(!j)throw fail('unobserved model job '+a.key);
   if(a.status==='converted'){
    if(j.status!=='converted-pending-output-check'||!j.reads.some(d=>d.role==='root'&&d.id===a.fileDataID&&d.status==='read')||j.reads.some(d=>d.status!=='read'))throw fail('converted job has incomplete observed dependency closure: '+a.key);
    await verifyAsset(modelRoot,a,a,effective.metin2TexturePrefix);
    const report=JSON.parse(await fs.readFile(path.join(modelRoot,...a.report.split('/')),'utf8'));
    if(a.collision==='generated'&&report.validation!=='reader-validated')throw fail('official collision reader required: '+a.key);
    j.status='converted';j.closureStatus='observed-complete';
    j.outputs={gr2:a.gr2Sha256,amphycol:a.amphycolSha256,dds:a.dds,reportSha256:await fileHash(path.join(modelRoot,...a.report.split('/')))};
    j.geometry={units:report.units,axis:report.axis,scale:report.scale,pivotMode:report.pivotMode,pivotBeforeRebaseCm:report.pivotBeforeRebaseCm??null,rotationDegreesXYZ:report.rotationDegreesXYZ,sourceMeasurement:report.sourceMeasurement??null,renderBoundsCm:report.renderBoundsCm??null,collisionTriangles:report.collisionTriangles,geometryBudgetCm:report.geometryBudgetCm??null,groups:report.groups??[],materialBindings:report.materialBindings};
   }else{j.status='failed';j.closureStatus='incomplete';j.failure??={class:failureClass(a.error),message:a.error};}
   const unique=new Map();for(const read of j.reads.filter(r=>r.status==='read')){const {status,...dep}=read;unique.set(dep.role+':'+dep.id,dep);}
   j.dependencies=[...unique.values()].sort((a,b)=>a.id-b.id||a.role.localeCompare(b.role));
  }
  if(kind==='bundle'){
   // Canonical existing consumer verifies terrain DDS, inventory and texture set.
   require('./Metin2MapConvert').readBundle(root);
  }
  const files=await snapshot(root,cancel);
  for(const a of terrain.rawArtifacts)if(files[a.path]!==a.sha256)throw fail('raw terrain artifact changed: '+a.path);
  if(Object.hasOwn(files,'provenance.json'))throw fail('existing provenance record');
  const record={version:1,kind:kind==='bundle'?'prospective-map-bundle':'prospective-diagnostic-only',approvalStatus:'NOT_APPROVED',canRetry:false,
   source,producer:{exporterCommit:producer.exporterCommit,artifactSha256:producer.artifactSha256,manifestSha256:producerDigest,packageSnapshotSha256:digest(producer.packageFiles),packageFiles:producer.packageFiles,metricVersion:producer.metricVersion,grannyVersion:producer.grannyVersion},tools,
   profileScope,effectiveOptions:effective,profileSha256:profileSha256(effective),terrainOptions:terrainConfig??null,selection:selection??null,
   sourceDecisions:{byID:[...nameByID.entries()].sort((a,b)=>a[0]-b[0]),byName:[...idByName.entries()].sort((a,b)=>a[0].localeCompare(b[0]))},
   terrain,jobs:[...jobs.values()],files,bundleId:crypto.randomUUID(),parentRevision:null};
  // Canonical digest excludes itself and the provenance file (no hash cycle).
  record.sourceDecisionsSha256=digest(record.sourceDecisions);record.revisionId=digest(record);
  await writeJSON(path.join(root,'provenance.json'),record);
  return record;
 };
 return Object.freeze({config:effective,source,tools,terrainContext,recordTerrainArtifact,convert,finalize,preflight:async(requested,mode)=>{
  if(!same(requested,effective)||mode!==includeModels)throw fail('capture options or tool mode changed');await assertStable();return effective;
 },diagnosticRoot:dir=>{if(finished||jobs.size||diagnosticRoot)throw fail('invalid diagnostic root');diagnosticRoot=dir;}});
}
async function readOriginalCapture(root){
 const file=path.join(root,'provenance.json');
 const bytes=await fs.readFile(file),record=JSON.parse(bytes);
 const {revisionId,...body}=record;
 if(record.version!==1||!isSha(revisionId)||digest(body)!==revisionId||record.approvalStatus!=='NOT_APPROVED'||record.canRetry!==false)throw fail('invalid provenance identity');
 return record;
}
async function inspectCapture(root,cancel=()=>{}){
 const record=await readOriginalCapture(root),files=await snapshot(root,cancel);delete files['provenance.json'];
 if(!same(files,record.files))throw fail('provenance snapshot differs');
 return record;
}
async function inspectProvenance(root,manifest,cancel=()=>{}){
 const meta=manifest.provenance;
 if(!meta)return null;
 if(meta.version!==1)throw fail('unsupported provenance version');
 if(meta.status==='OBSERVED_NOT_APPROVED'&&meta.path==='provenance.json'){
  const record=await inspectCapture(root,cancel);
  if(record.kind!=='prospective-map-bundle')throw fail('diagnostic is not a map bundle');
  return {kind:'capture',record,revisionId:record.revisionId,origin:record.revisionId};
 }
 if(meta.status==='RETRY_REVISION'&&meta.path==='retry-report.json'&&meta.parentCapture==='provenance.json'){
  const origin=await readOriginalCapture(root),report=JSON.parse(await fs.readFile(path.join(root,'retry-report.json'),'utf8'));
  const {revisionId,...body}=report,files=await snapshot(root,cancel);delete files['retry-report.json'];
  if(report.version!==1||!isSha(revisionId)||digest({report:body,files})!==revisionId||report.sourceProof?.origin!==origin.revisionId||report.sourceProof.profileScope!==profileScope||!same(report.sourceProof.source,origin.source)||report.profileSha256!==origin.profileSha256)throw fail('invalid retry revision identity');
  return {kind:'retry',record:report,revisionId,origin:origin.revisionId};
 }
 throw fail('unknown or inconsistent provenance marker');
}
function uniqueNames(values){
 if(!Array.isArray(values))throw fail('missing approved per-job name decisions');
 const result=new Map();
 for(const n of values){
  if(!['id','name'].includes(n?.kind)||n.kind==='id'&&(!Number.isSafeInteger(n.key)||n.key<1||!(n.value===null||typeof n.value==='string'))||n.kind==='name'&&(typeof n.key!=='string'||!(n.value===null||Number.isSafeInteger(n.value)&&n.value>0)))throw fail('invalid per-job name decision');
  const key=n.kind+':'+n.key;if(result.has(key)&&!same(result.get(key),n))throw fail('contradictory per-job name decision');result.set(key,n);
 }
 return [...result.values()].sort((a,b)=>(a.kind+':'+a.key).localeCompare(b.kind+':'+b.key));
}
function depKeys(values){
 if(!Array.isArray(values)||!values.length)throw fail('missing approved dependency closure');
 const result=new Map();
 for(const d of values){
  if(!Number.isSafeInteger(d?.id)||d.id<1||!['root','skin','wmo-group','texture','animation'].includes(d.role)||!isSha(d.sha256)||!(/^[a-f0-9]{32}$/i.test(d.contentKey??''))||!(/^[a-f0-9]{32}$/i.test(d.encodingKey??''))||!Number.isInteger(d.localeFlags)||!Number.isInteger(d.contentFlags))throw fail('missing exact role/content/encoding dependency proof');
  const key=d.role+':'+d.id,entry={id:d.id,role:d.role,sha256:d.sha256,contentKey:d.contentKey,encodingKey:d.encodingKey,localeFlags:d.localeFlags,contentFlags:d.contentFlags};
  if(result.has(key))throw fail('duplicate approved dependency role: '+key);result.set(key,entry);
 }
 return result;
}
async function checkCaptureApproval(root,manifest,approval,cancel=()=>{}){
 const proof=await inspectProvenance(root,manifest,cancel);
 if(!proof){if(approval.host?.profileScope!==undefined)throw fail('scoped evidence requires a captured bundle');return null;}
 if(approval.host?.profileScope!==profileScope||approval.host.captureRevisionId!==proof.revisionId||!approval.host.jobNames)throw fail('independently approved capture revision and per-job names required');
 const record=proof.record,source=proof.kind==='capture'?record.source:record.sourceProof.source,originalTools=proof.kind==='capture'?record.tools:record.originalTools;
 if(record.profileSha256!==approval.profileSha256||!same(originalTools,approval.originalTools)||!same(source,approval.host.source))throw fail('approved source/profile/tools differ from captured revision');
 if(proof.kind==='capture'){
  for(const j of record.jobs){
   const approved=depKeys(approval.jobs[j.key]),names=uniqueNames(approval.host.jobNames[j.key]);
   const observedNames=uniqueNames(j.names),observed=new Map(j.dependencies.map(d=>[d.role+':'+d.id,d]));
   for(const [key,d] of observed){const a=approved.get(key);if(!a||Object.keys(a).some(k=>a[k]!==d[k]))throw fail('approved closure contradicts observed dependency: '+j.key);}
   for(const n of observedNames)if(!names.some(a=>same(a,n)))throw fail('approved names contradict observation: '+j.key);
   if(j.closureStatus==='observed-complete'&&(approved.size!==observed.size||!same(names,observedNames)))throw fail('approved successful closure differs from observed closure: '+j.key);
  }
 }else{
  for(const [key,deps] of Object.entries(record.sourceProof.jobs)){
   const a=depKeys(approval.jobs[key]),b=depKeys(deps);
   if(a.size!==b.size||[...b].some(([k,v])=>!a.has(k)||!same(a.get(k),v))||!same(uniqueNames(approval.host.jobNames[key]),uniqueNames(record.sourceProof.jobNames[key])))throw fail('approved closure differs from prior revision: '+key);
  }
 }
 return proof;
}
async function assertNewOutputRoot(outputRoot){
 if(!path.isAbsolute(outputRoot))throw fail('absolute export output root required');
 for(let dir=path.resolve(outputRoot);;dir=path.dirname(dir)){
  let st;try{st=await fs.lstat(dir);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(st){if(!st.isDirectory()||st.isSymbolicLink())throw fail('non-plain output ancestor: '+dir);for(const name of ['terrain-bundle.json','provenance.json','diagnostic-models.json']){try{await fs.lstat(path.join(dir,name));throw fail('output root must not be within an existing bundle/diagnostic: '+dir);}catch(e){if(e.code!=='ENOENT')throw e;}}}
  if(path.dirname(dir)===dir)break;
 }
}
const diagnosticIDs=Object.freeze(['M2:189904','WMO:108238','WMO:219592','WMO:322057','WMO:326705','WMO:331156','M2:195951','M2:199929','M2:321456','M2:321594','M2:321678','M2:326722']);
async function runProspectiveDiagnostics({session,outputRoot,convertModel,cancel=()=>{},progress=()=>{},expectedToolPins=diagnosticToolPins}){
 for(const [k,v] of Object.entries(expectedToolPins))if(session.tools.files[k]!==v)throw fail('diagnostic tool identity mismatch: '+k);
 await assertNewOutputRoot(outputRoot);
 await fs.mkdir(outputRoot,{recursive:true});
 const root=await fs.mkdtemp(path.join(outputRoot,'stormwind-diagnostic-'));
 try{
  const diag=path.join(root,'diagnostics');await fs.mkdir(diag);session.diagnosticRoot(diag);
  const inventory={version:1,assets:diagnosticIDs.map(key=>{const [type,id]=key.split(':');return {type,fileDataID:Number(id),sourceName:session.terrainContext.names.getByID(Number(id))??null};})};
  const result=await exportMapModels(inventory,{io:fs,join:path.join,root:path.join(root,'models'),objectScaling:'instance',hash:sha,cancel,progress,fatalError:e=>e.code==='RETRY_PROVENANCE',convert:(j,out)=>session.convert(j,out,convertModel)});
  await writeJSON(path.join(root,'diagnostic-models.json'),result);
  const proof=await session.finalize({root,modelExport:result,kind:'diagnostic',selection:{keys:diagnosticIDs}});
  return {directory:root,converted:result.converted,failed:result.failed,revisionId:proof.revisionId,canRetry:false,diagnosticOnly:true};
 }catch(e){
  // Unique diagnostic directory, never publish a terrain bundle or claim a
  // completed observation after cancellation/fatal failure.
  await writeJSON(path.join(root,'ABORTED.json'),{status:'ABORTED_DIAGNOSTIC_ONLY',error:String(e.message||e)}).catch(()=>{});
  e.message+='; isolated diagnostic directory: '+root;throw e;
 }
}
module.exports={createCaptureSession,inspectCapture,inspectProvenance,checkCaptureApproval,mapOptions,profileScope,runProspectiveDiagnostics,diagnosticIDs,failureClass,assertNewOutputRoot,sourceFilePin,uniqueNames,diagnosticToolPins};
