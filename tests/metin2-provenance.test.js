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
   getFile:async(...a)=>{calls.push(a);assert.deepEqual(a.slice(1,5),[false,true,false,false]);assert.equal(a[5],hash(sourceBytes(a[0]),'md5'));return {raw:sourceBytes(a[0])};}};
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
 const result=await runProspectiveDiagnostics({session,outputRoot:path.join(tmp,'diagnostics'),convertModel:async(job,out,options,context)=>{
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
