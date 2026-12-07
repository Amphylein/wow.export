'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createCaptureSession,inspectCapture,mapOptions,runProspectiveDiagnostics,diagnosticIDs,assertNewOutputRoot}=require('../src/js/3D/exporters/Metin2Provenance');
const {exportTerrainBundle}=require('../src/js/3D/exporters/Metin2MapExport');
const {snapshot}=require('../src/js/3D/exporters/Metin2MapRetry');
const hash=(b,alg='sha256')=>crypto.createHash(alg).update(b).digest('hex');
const cfg={metin2Scale:96,metin2WriteGr2:true,metin2WriteDDS:true,metin2WriteAmphycol:true,modelsExportTextures:true,modelsExportAlpha:true,metin2TexturePrefix:'d:/ymir work/wow',metin2Gr2ConverterPath:'fixture',metin2GeneratorPath:'fixture',metin2TexconvPath:'fixture',privateToken:'never-export'};
const toolFiles=Object.fromEntries(['texconv','gr2','granny','generator','reader'].map(k=>[k,'a'.repeat(64)]));
const producerBase={version:1,exporterCommit:'b'.repeat(40),metricVersion:'test-exact',grannyVersion:'test-granny',files:toolFiles};
const source={buildKey:'fixture-key',buildName:'fixture-build',product:'wow',root:'root',encoding:'encoding',locale:2};
const sourceBytes=id=>Buffer.from('decoded source '+id);
function dds(){const b=Buffer.alloc(144);b.write('DDS ');b.writeUInt32LE(124,4);b.writeUInt32LE(1,12);b.writeUInt32LE(1,16);b.writeUInt32LE(1,28);b.writeUInt32LE(32,76);b.write('DXT5',84);return b;}
async function fixture(fn){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'wow-provenance-'));
 try{
  const packageRoot=path.join(tmp,'package');await fs.mkdir(packageRoot);
  const artifactPath=path.join(packageRoot,'app.js');await fs.writeFile(artifactPath,'fixture app');await fs.writeFile(path.join(packageRoot,'runtime.dll'),'fixture runtime');
  const producer={...producerBase,artifactSha256:hash('fixture app'),packageFiles:await snapshot(packageRoot),source};
  const producerBytes=JSON.stringify(producer),calls=[],names=new Map([[100,'world/maps/azeroth/azeroth.wdt']]);
  const casc={getBuildKey:()=>source.buildKey,getBuildName:()=>source.buildName,build:{Product:source.product},locale:source.locale,buildConfig:{root:source.root,encoding:source.encoding},
   getFileIdentity:id=>({contentKey:hash(sourceBytes(id),'md5'),encodingKey:hash('encoded '+id,'md5'),localeFlags:2,contentFlags:0}),
   getFile:async(...a)=>{calls.push(a);assert.deepEqual(a.slice(1,5),[false,true,false,false]);assert.equal(a[5],hash(sourceBytes(a[0]),'md5'));return {raw:Buffer.alloc(1),processAllBlocks(){this.raw=sourceBytes(a[0]);}};}};
  const listfile={getByID:id=>names.get(id)??('world/model_'+id+'.m2'),getByFilename:n=>[...names].find(([,name])=>name===n)?.[0]};
  let probes=0;
  const opts={config:{...cfg},casc,listfile,wrap:b=>({raw:b,writeToFile:f=>fs.writeFile(f,b)}),producerBytes,producerDigest:hash(producerBytes),artifactPath,packageRoot,includeModels:true,
   resolveTools:async c=>({config:c}),hashTools:async(c,p,{includeModels})=>({exporterCommit:p.exporterCommit,metricVersion:p.metricVersion,grannyVersion:p.grannyVersion,files:includeModels?toolFiles:{texconv:toolFiles.texconv}}),preflight:async c=>{probes++;return c;}};
  await fn({tmp,opts,casc,calls,names,producer,probes:()=>probes});
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
async function modelOutput(job,out){
 const stem=out.replace(/\.obj$/,'.metin2'),tex=dds(),texName='texture_'+job.fileDataID+'.dds';
 await fs.writeFile(stem+'.gr2','synthetic native '+job.key);await fs.writeFile(path.join(path.dirname(stem),texName),tex);
 await fs.writeFile(stem+'.collision.json',JSON.stringify({version:2,source:{type:job.type,fileDataID:job.fileDataID},units:'centimetres',axis:'Z-up',scale:job.scale,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:1},collisionTriangles:0,amphycolWritten:false,dds:[{file:texName,sha256:hash(tex),width:1,height:1,mips:1,format:'BC3_UNORM'}],materialBindings:[{texture:cfg.metin2TexturePrefix+'/'+texName}]}));
}
test('prospective diagnostic uses exactly 12 IDs; successful closures and failed partial observations remain distinct',async()=>fixture(async({tmp,opts,calls,probes})=>{
 const session=await createCaptureSession(opts),keys=[];
 await assert.rejects(runProspectiveDiagnostics({session,outputRoot:path.join(tmp,'wrong-tools'),convertModel:async()=>{}}),/diagnostic tool identity mismatch/);
 const result=await runProspectiveDiagnostics({session,expectedToolPins:{generator:toolFiles.generator,reader:toolFiles.reader},outputRoot:path.join(tmp,'diagnostics'),convertModel:async(job,out,options,context)=>{
  keys.push(job.key);assert.ok(Object.isFrozen(options));assert.equal(options.privateToken,undefined);
  await context.casc.getFile(job.fileDataID,'root');await context.casc.getFile(job.fileDataID+1000000,job.type==='M2'?'skin':'wmo-group');
  if(job.fileDataID===195951){await context.diagnostic('source-geometry',{renderTriangles:0,particleRecords:1});throw Error('No referenced geometry to measure');}
  await context.casc.getFile(job.fileDataID+2000000,'texture');await modelOutput(job,out);
 }});
 assert.equal(probes(),1);assert.deepEqual([...keys].sort(),[...diagnosticIDs].sort());assert.equal(result.converted,11);assert.equal(result.failed,1);assert.equal(result.canRetry,false);
 const record=await inspectCapture(result.directory);assert.equal(record.kind,'prospective-diagnostic-only');assert.equal(record.canRetry,false);assert.equal(record.approvalStatus,'NOT_APPROVED');
 assert.equal(record.effectiveOptions.privateToken,undefined);assert.equal(record.producer.packageFiles['runtime.dll'],hash('fixture runtime'));
 const failed=record.jobs.find(j=>j.fileDataID===195951);assert.equal(failed.closureStatus,'incomplete');assert.equal(failed.failure.class,'NO_REFERENCED_GEOMETRY');assert.equal(failed.dependencies.length,2);
 const success=record.jobs.find(j=>j.fileDataID===189904);assert.equal(success.closureStatus,'observed-complete');assert.deepEqual(success.reads.map(d=>d.role),['root','skin','texture']);assert.equal(success.outputs.dds.length,1);
 assert.ok(calls.every(a=>a[3]===false&&a[4]===false));
 await assert.rejects(fs.lstat(path.join(result.directory,'terrain-bundle.json')),{code:'ENOENT'});
 await fs.writeFile(path.join(result.directory,'diagnostic-models.json'),'changed');await assert.rejects(inspectCapture(result.directory),/snapshot differs/);
}));
test('actual terrain export capture binds raw WDT/ADT roles, DDS and revision; no model tools for terrain-only',async()=>fixture(async({tmp,opts})=>{
 const session=await createCaptureSession({...opts,includeModels:false});
 const result=await exportTerrainBundle({tiles:[0],mapDir:'azeroth',outputRoot:path.join(tmp,'exports'),config:session.config,capture:session,
  casc:opts.casc,listfile:opts.listfile,WDTLoader:class{async load(){this.entries=[{rootADT:101,tex0ADT:102}];}},ADTLoader:class{loadTex(){this.texChunks=Array.from({length:256},()=>({layers:[{textureId:0}]}));this.diffuseTextureFileDataIDs=[123];}},BLPFile:class{async saveToPNG(file){await fs.writeFile(file,'synthetic png');}},
  prepare:async(materials,dir,stem,work,config)=>{const file='grass_123.dds',bytes=dds();await fs.writeFile(path.join(work,file),bytes);return {materials:[{...materials[0],gr2Texture:config.metin2TexturePrefix+'/'+file}],files:[file],details:[{sourceFileDataID:123,file,sha256:hash(bytes),width:1,height:1,mips:1,format:'BC3_UNORM'}],roots:[],entries:[]};},mirror:async()=>({enabled:false}),publish:async()=>{}});
 const record=await inspectCapture(result.directory);assert.equal(record.kind,'prospective-map-bundle');assert.equal(record.jobs.length,0);assert.deepEqual(Object.keys(record.tools.files),['texconv']);
 assert.deepEqual(record.terrain.reads.map(d=>d.role),['wdt','adt-root','adt-tex0','terrain-texture']);assert.equal(record.terrain.rawArtifacts.length,3);assert.equal(record.terrain.rawArtifacts[1].sha256,hash(sourceBytes(101)));
 const manifest=JSON.parse(await fs.readFile(path.join(result.directory,'terrain-bundle.json'),'utf8'));assert.equal(manifest.provenance.status,'OBSERVED_NOT_APPROVED');assert.equal(manifest.incomplete,false);
 await assert.rejects(assertNewOutputRoot(path.join(result.directory,'nested')),/existing bundle/);
}));
test('producer digest, package dependencies and tool pins fail before native probes or source access',async()=>fixture(async({opts,calls,probes})=>{
 await assert.rejects(createCaptureSession({...opts,producerDigest:'0'.repeat(64)}),/producer manifest digest/);
 await assert.rejects(createCaptureSession({...opts,hashTools:async()=>({...producerBase,files:{...toolFiles,granny:'0'.repeat(64)}})}),/native tool identity mismatch/);
 await fs.writeFile(path.join(opts.packageRoot,'runtime.dll'),'different');
 await assert.rejects(createCaptureSession(opts),/packaged exporter files/);assert.equal(probes(),0);assert.deepEqual(calls,[]);
}));
test('changed root, decoded content mismatch, unannotated read, changed listfile and cancellation fail closed',async()=>fixture(async({opts,casc,names,tmp})=>{
 const a=await createCaptureSession(opts);casc.buildConfig.root='changed';await assert.rejects(a.terrainContext.casc.getFile(1,'wdt'),/root/);casc.buildConfig.root=source.root;
 const b=await createCaptureSession(opts);await assert.rejects(b.terrainContext.casc.getFile(1),/unannotated/);
 const original=casc.getFile;casc.getFile=async()=>({raw:Buffer.from('wrong')});const c=await createCaptureSession(opts);await assert.rejects(c.terrainContext.casc.getFile(1,'wdt'),/decoded content key/);casc.getFile=original;
 const d=await createCaptureSession(opts);assert.equal(d.terrainContext.names.getByID(100),'world/maps/azeroth/azeroth.wdt');names.set(100,'changed');
 await assert.rejects(d.preflight(d.config,true),/listfile ID changed/);
 let cancelled=false;const e=await createCaptureSession({...opts,cancel:()=>{if(cancelled)throw Error('cancelled');}});cancelled=true;await assert.rejects(e.terrainContext.casc.getFile(1,'root'),/cancelled/);
 const mapped=mapOptions(cfg);assert.ok(Object.isFrozen(mapped));assert.equal(mapped.privateToken,undefined);
}));

test('captured model bundle feeds independently approved host retry, keeps prior capture and repeated homogeneous lineage',async()=>fixture(async({tmp,opts,casc,producer})=>{
 const session=await createCaptureSession(opts);
 const adapter=async(job,out,options,context)=>{
  await context.casc.getFile(job.fileDataID,'root');context.names.getByID(job.fileDataID);
  await context.casc.getFile(job.fileDataID+1000,'skin');
  if(job.fileDataID!==17)throw Error('fixture incomplete');
  await context.casc.getFile(job.fileDataID+2000,'texture');await modelOutput(job,out);
 };
 const exported=await exportTerrainBundle({tiles:[0],mapDir:'azeroth',outputRoot:path.join(tmp,'exports'),config:session.config,capture:session,includeObjectInventory:true,objectScaling:'instance',convertModel:adapter,
  casc:opts.casc,listfile:opts.listfile,WDTLoader:class{async load(){this.entries=[{rootADT:101,tex0ADT:102,obj0ADT:103}];}},ADTLoader:class{loadTex(){this.texChunks=Array.from({length:256},()=>({layers:[{textureId:0}]}));this.diffuseTextureFileDataIDs=[123];}loadObj(){this.models=[17,18,19].map(id=>({uniqueId:id,mmidEntry:id,scale:1024,flags:0,position:[1,2,3],rotation:[0,0,0]}));}},BLPFile:class{async saveToPNG(file){await fs.writeFile(file,'synthetic png');}},
  prepare:async(materials,dir,stem,work,config)=>{const file='grass_123.dds',bytes=dds();await fs.writeFile(path.join(work,file),bytes);return {materials:[{...materials[0],gr2Texture:config.metin2TexturePrefix+'/'+file}],files:[file],details:[{sourceFileDataID:123,file,sha256:hash(bytes),width:1,height:1,mips:1,format:'BC3_UNORM'}],roots:[],entries:[]};},mirror:async()=>({enabled:false}),publish:async()=>{}});
 const root=exported.directory,proof=await inspectCapture(root),before=await snapshot(root);
 assert.deepEqual(exported.modelExport,{converted:1,failed:2});
 assert.equal(proof.jobs.find(j=>j.fileDataID===18).closureStatus,'incomplete');
 const {createRetryRunner,inspectRetryBundle}=require('../src/js/3D/exporters/Metin2MapRetry'),{createHostRetryRunner,verifyHostApproval}=require('../src/js/3D/exporters/Metin2ExportContext');
 const {readBundle}=require('../src/js/3D/exporters/Metin2MapConvert'),{publishCompletedBundle}=require('../src/js/3D/exporters/Metin2MapExport');
 // Test-only independent synthetic source graph, not inferred from failed observations.
 const dep=(id,role)=>({id,role,sha256:hash(sourceBytes(id)),...casc.getFileIdentity(id)});
 const approval={version:1,sourceBuild:source.product+':'+source.buildKey,profileSha256:proof.profileSha256,originalTools:proof.tools,retryTools:proof.tools,files:before,
  jobs:Object.fromEntries([17,18,19].map(id=>['M2:'+id,[dep(id,'root'),dep(id+1000,'skin'),dep(id+2000,'texture')]])),
  host:{profileScope:proof.profileScope,captureRevisionId:proof.revisionId,source,artifactSha256:producer.artifactSha256,packageFiles:producer.packageFiles,names:[],jobNames:Object.fromEntries(proof.jobs.map(j=>[j.key,j.names]))}};
 const seen=[];
 const runner=createHostRetryRunner(createRetryRunner({preflight:async c=>c,readBundle,publishBundle:publishCompletedBundle,hashTools:async()=>proof.tools}));
 const options=(approval,bundleRoot,stillFail)=>{const bytes=JSON.stringify(approval);return {...opts,bundleRoot,approvalBytes:bytes,approvalSha256:hash(bytes),
  createM2:(data,id,context)=>({exportAsOBJ:async(out,collision,helper,manifest,native,scale)=>{seen.push(id);context.names.getByID(id);await context.casc.getFile(id+1000,'skin');await context.casc.getFile(id+2000,'texture');if(stillFail&&id===19)throw Error('still failed');await modelOutput({key:'M2:'+id,type:'M2',fileDataID:id,scale},out);}})}};
 const bad={...approval,jobs:{...approval.jobs,'M2:17':[...approval.jobs['M2:17'],dep(999,'texture')]}};
 await assert.rejects(verifyHostApproval(options(bad,root,false)),/successful closure differs/);
 const first=await runner(options(approval,root,true));assert.equal(first.converted,2);assert.equal(first.failed,1);assert.deepEqual(seen,[18,19]);assert.deepEqual(await snapshot(root),before);
 const audit=await inspectRetryBundle({bundleRoot:first.directory});assert.equal(audit.capture.kind,'retry');assert.equal(audit.canRetry,false);
 const firstSnapshot=await snapshot(first.directory);
 assert.equal(firstSnapshot['provenance.json'],before['provenance.json']);
 const next={...approval,files:firstSnapshot,host:{...approval.host,captureRevisionId:audit.capture.revisionId}};
 const second=await runner(options(next,first.directory,false));assert.equal(second.converted,3);assert.equal(second.failed,0);assert.deepEqual(seen,[18,19,19]);
 assert.deepEqual(await snapshot(first.directory),firstSnapshot);
 assert.equal((await inspectRetryBundle({bundleRoot:second.directory})).capture.origin,proof.revisionId);
}));
test('approved role and name decisions cannot be silently skipped',async()=>{
 const {createExportContext}=require('../src/js/3D/exporters/Metin2ExportContext');
 const args={config:{},dependencies:[{id:1,role:'root'},{id:2,role:'skin'}],names:[],nameAccess:[{kind:'name',key:'alias.skin',value:2}],requireRoles:true,readVerifiedSource:async()=>Buffer.from('x'),wrap:b=>b};
 const c=createExportContext(args);await c.casc.getFile(1,'root');assert.throws(()=>c.assertComplete(),/role\/name closure/);
 await c.casc.getFileByName('alias.skin','skin');c.assertComplete();
 const bad=createExportContext(args);await assert.rejects(bad.casc.getFile(1,'texture'),/unapproved dependency role/);assert.throws(()=>bad.assertVerified(),/unapproved dependency role/);
});
