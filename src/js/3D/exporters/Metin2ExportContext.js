'use strict';
// A host context never replaces global core.view.config/CASC/listfile. All
// name decisions and source bytes must be explicitly present in INT evidence.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {approvalRecord,profileSha256,retryTerrainBundle,inspectRetryBundle}=require('./Metin2MapRetry');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const fail=m=>Object.assign(Error('Verified export context: '+m),{code:'RETRY_PROVENANCE'});
const clone=v=>JSON.parse(JSON.stringify(v));
function freeze(v){if(v&&typeof v==='object'){for(const child of Object.values(v))freeze(child);Object.freeze(v);}return v;}
const normalizeName=n=>String(n).replace(/\\/g,'/').replace(/\0+$/,'').toLowerCase();
function createExportContext({config,dependencies=[],names=[],readVerifiedSource,wrap,cancel=()=>{},capture=null,nameAccess=null,requireRoles=false}){
 const cfg=freeze(clone(config)),allowed=new Set(dependencies.map(d=>d.id)),idNames=new Map(),nameIDs=new Map();
 if(!Array.isArray(names)||typeof readVerifiedSource!=='function'||typeof wrap!=='function'||capture&&(typeof capture.byID!=='function'||typeof capture.byName!=='function'))throw fail('missing name/reader evidence');
 for(const item of names){
  if(!Number.isSafeInteger(item?.id)||item.id<=0||idNames.has(item.id)||!(item.name===null||typeof item.name==='string'&&item.name.trim()))throw fail('invalid or duplicate approved name');
  idNames.set(item.id,item.name??undefined);
  if(item.name!==null){const n=normalizeName(item.name);if(nameIDs.has(n))throw fail('ambiguous approved name: '+n);nameIDs.set(n,item.id);}
 }
 const decisions=nameAccess===null?null:new Map(require('./Metin2Provenance').uniqueNames(nameAccess).map(n=>[n.kind+':'+n.key,n.value]));
 if(!decisions)for(const id of allowed)if(!idNames.has(id))throw fail('missing approved name decision for '+id);
 const expectedRoles=new Set(dependencies.map(d=>d.role+':'+d.id)),usedRoles=new Set(),usedNames=new Set();
 const approvedName=(kind,key)=>{const k=kind+':'+key;if(!decisions.has(k))throw fail('unapproved name decision '+k);usedNames.add(k);return decisions.get(k)??undefined;};
 let violation=null;
 const guard=fn=>{try{return fn();}catch(e){violation=e;throw e;}};
 const getByID=id=>guard(()=>{if(capture)return capture.byID(id);if(decisions)return approvedName('id',id);if(!allowed.has(id)||!idNames.has(id))throw fail('unapproved name lookup '+id);return idNames.get(id);});
 const getByFilename=name=>guard(()=>{if(capture)return capture.byName(normalizeName(name));if(decisions)return approvedName('name',normalizeName(name));const id=nameIDs.get(normalizeName(name));if(!allowed.has(id))throw fail('unapproved named read '+name);return id;});
 const getFile=async(id,role='unspecified')=>{try{cancel();if(!capture&&!allowed.has(id))throw fail('unapproved dependency '+id);const key=role+':'+id;if(requireRoles&&!expectedRoles.has(key))throw fail('unapproved dependency role '+key);const b=await readVerifiedSource(id,role);usedRoles.add(key);cancel();return wrap(Buffer.from(b));}catch(e){violation=e;throw e;}};
 const namesView=Object.freeze({getByID,getByFilename,getByIDOrUnknown:(id,ext)=>getByID(id)??('unknown/'+id+ext),formatUnknownFile:(id,ext='')=>'unknown/'+id+ext});
 return Object.freeze({config:cfg,names:namesView,casc:Object.freeze({getFile,getFileByName:(name,role)=>getFile(getByFilename(name),role)}),diagnostic:capture?.diagnostic,assertVerified(){if(violation)throw violation;cancel();},assertComplete(){if(violation)throw violation;if(requireRoles&&(usedRoles.size!==expectedRoles.size||decisions&&usedNames.size!==decisions.size))throw fail('converter did not observe approved role/name closure');cancel();}});
}
function identity(casc){
 if(!casc||typeof casc.getBuildKey!=='function'||typeof casc.getBuildName!=='function')throw fail('no active pinned CASC source');
 return {buildKey:casc.getBuildKey(),buildName:casc.getBuildName(),product:casc.build?.Product??casc.build?.product??casc.build?.Branch??null,locale:casc.locale,root:casc.buildConfig?.root,encoding:casc.buildConfig?.encoding};
}
function matchSource(casc,expected){
 const actual=identity(casc);
 for(const k of ['buildKey','buildName','product','locale','root','encoding'])if(expected?.[k]===undefined||expected[k]===null||actual[k]!==expected[k])throw fail('source identity mismatch: '+k);
 return actual;
}
async function verifyHostApproval({bundleRoot,approvalBytes,approvalSha256,config,casc,artifactPath,packageRoot,cancel=()=>{}}){
 const approval=approvalRecord(approvalBytes,approvalSha256);
 if(!approval.host||!Array.isArray(approval.host.names)||!approval.host.source||!(/^[a-f0-9]{64}$/.test(approval.host.artifactSha256??'')))throw fail('INT-approved host artifact, source and name decisions required');
 const manifest=JSON.parse(await fs.readFile(path.join(bundleRoot,'terrain-bundle.json'),'utf8'));
 const captureProof=await require('./Metin2Provenance').checkCaptureApproval(bundleRoot,manifest,approval,cancel);
 if(captureProof){
  config=require('./Metin2Provenance').mapOptions(config);
  const {snapshot,canonical}=require('./Metin2MapRetry');
  if(!path.isAbsolute(packageRoot??'')||!approval.host.packageFiles||canonical(await snapshot(packageRoot,cancel))!==canonical(approval.host.packageFiles))throw fail('current packaged files differ from independently approved producer');
 }
 if(profileSha256(config)!==approval.profileSha256)throw fail('current effective options differ from approved original');
 const cfg=freeze(clone(config));
 if(profileSha256(cfg)!==approval.profileSha256)throw fail('effective options are not stable JSON');
 if(!path.isAbsolute(artifactPath)||hash(await fs.readFile(artifactPath))!==approval.host.artifactSha256)throw fail('running packaged app artifact differs from approved producer');
 const active=matchSource(casc,approval.host.source);
 if(approval.sourceBuild!==active.product+':'+active.buildKey)throw fail('sourceBuild must match approved product:buildKey');
 const audit=await inspectRetryBundle({bundleRoot,cancel});
 const a=audit.bundleSnapshot,b=approval.files;
 if(Object.keys(a).length!==Object.keys(b).length||Object.keys(a).some(k=>a[k]!==b[k]))throw fail('bundle differs from independently approved evidence');
 if(!audit.bundle.converted||!audit.bundle.failed)throw fail('bundle has no eligible retry subset');
 return {approval,audit,config:cfg,captureProof};
}
function createHostRetryRunner(runRetry=retryTerrainBundle){
 return async function retryFromHost(options){
 const {casc,cancel=()=>{},progress=()=>{},createM2,createWMO,wrap}=options;
 const verified=await verifyHostApproval(options),{approval,config,captureProof}=verified;
 const sourcePins=new Map();
 if(captureProof)for(const deps of Object.values(approval.jobs))for(const d of deps){
  const p={contentKey:d.contentKey,encodingKey:d.encodingKey,localeFlags:d.localeFlags,contentFlags:d.contentFlags};if(sourcePins.has(d.id)&&JSON.stringify(sourcePins.get(d.id))!==JSON.stringify(p))throw fail('conflicting dependency root/encoding pins');sourcePins.set(d.id,p);
 }
 const readSource=async id=>{
  cancel();matchSource(casc,approval.host.source);
  const pin=sourcePins.get(id),checkPin=()=>{if(captureProof){if(!pin)throw fail('missing source pin: '+id);const actual=require('./Metin2Provenance').sourceFilePin(casc,id);if(Object.keys(pin).some(k=>actual[k]!==pin[k]))throw fail('root/encoding dependency mismatch: '+id);}};
  checkPin();const data=pin?await casc.getFile(id,false,true,false,false,pin.contentKey):await casc.getFile(id,false,true,false,false);
  checkPin();matchSource(casc,approval.host.source);cancel();
  if(!Buffer.isBuffer(data?.raw))throw fail('CASC did not return decoded bytes: '+id);
  const bytes=Buffer.from(data.raw);if(pin&&crypto.createHash('md5').update(bytes).digest('hex')!==pin.contentKey.toLowerCase())throw fail('decoded content key mismatch: '+id);return bytes;
 };
 let attempted=0;
 const helper=Object.freeze({isCancelled:()=>{cancel();return false;},setCurrentTaskName:()=>{},setCurrentTaskMax:()=>{},setCurrentTaskValue:()=>{},clearCurrentTask:()=>{}});
 return runRetry({...options,config,sourceBuild:approval.sourceBuild,producerIdentity:{exporterCommit:approval.retryTools.exporterCommit,metricVersion:approval.retryTools.metricVersion,grannyVersion:approval.retryTools.grannyVersion},readSource,
  convertModel:async(job,out,effective,readVerifiedSource)=>{
   const context=createExportContext({config:effective,dependencies:approval.jobs[job.key],names:approval.host.names,readVerifiedSource,wrap,cancel,nameAccess:captureProof?approval.host.jobNames[job.key]:null,requireRoles:!!captureProof});
   try{
    const data=await context.casc.getFile(job.fileDataID,'root');
    if(job.type==='M2')await createM2(data,job.fileDataID,context).exportAsOBJ(out,false,helper,[],true,job.scale,effective);
    else if(job.type==='WMO')await createWMO(data,job.fileDataID,context).exportAsOBJ(out,helper,[],false,true,job.scale,effective);
    else throw fail('unsupported model type');
    context.assertComplete();
   }finally{context.assertVerified();progress('Processed failed model jobs',++attempted,verified.audit.bundle.failed);}
  }});
 };
}
const retryFromHost=createHostRetryRunner();
module.exports={createExportContext,verifyHostApproval,retryFromHost,matchSource,createHostRetryRunner,identity};
