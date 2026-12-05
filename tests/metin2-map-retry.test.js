'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createRetryRunner,profileSha256,snapshot}=require('../src/js/3D/exporters/Metin2MapRetry');
const {modelJobs}=require('../src/js/3D/exporters/Metin2MapAssets');
const {readBundle}=require('../src/js/3D/exporters/Metin2MapConvert');
const {publishCompletedBundle}=require('../src/js/3D/exporters/Metin2MapExport');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const config={metin2WriteGr2:true,metin2WriteDDS:true,metin2WriteAmphycol:true,modelsExportTextures:true,modelsExportAlpha:true,metin2Scale:96,metin2TexturePrefix:'d:/ymir work/wow',metin2Gr2ConverterPath:'fixture',metin2GeneratorPath:'fixture',metin2TexconvPath:'fixture'};
const pin={exporterCommit:'a'.repeat(40),metricVersion:'exact-test',grannyVersion:'fixture',files:Object.fromEntries(['texconv','gr2','granny','generator','reader'].map(k=>[k,'b'.repeat(64)]))};
const identity={exporterCommit:pin.exporterCommit,metricVersion:pin.metricVersion,grannyVersion:pin.grannyVersion};
function dds(){
 const b=Buffer.alloc(144);b.write('DDS ');b.writeUInt32LE(124,4);b.writeUInt32LE(1,12);b.writeUInt32LE(1,16);b.writeUInt32LE(1,28);b.writeUInt32LE(32,76);b.write('DXT5',84);return b;
}
async function output(job,out){
 const stem=out.replace(/\.obj$/,'.metin2'),tex=dds(),texName='texture_'+job.fileDataID+'.dds';
 const gr2=Buffer.from('synthetic GR2 '+job.key);
 await fs.writeFile(stem+'.gr2',gr2);await fs.writeFile(path.join(path.dirname(stem),texName),tex);
 const report={version:2,source:{type:job.type,fileDataID:job.fileDataID},units:'centimetres',axis:'Z-up',scale:job.scale,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:1},collisionTriangles:0,amphycolWritten:false,dds:[{file:texName,sha256:sha(tex),width:1,height:1,mips:1,format:'BC3_UNORM'}],materialBindings:[{texture:config.metin2TexturePrefix+'/'+texName}]};
 await fs.writeFile(stem+'.collision.json',JSON.stringify(report));
 return {...job,status:'converted',gr2:job.folder+'/'+job.stem+'.metin2.gr2',gr2Sha256:sha(gr2),collision:'no-source-collision',amphycol:null,amphycolSha256:null,report:job.folder+'/'+job.stem+'.metin2.collision.json',dds:[{file:job.folder+'/'+texName,sha256:sha(tex)}]};
}
async function fixture(fn){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'wow-retry-test-')),root=path.join(tmp,'bundle');
 try{
  for(const p of ['objects/models','raw','dds','textureset'])await fs.mkdir(path.join(root,p),{recursive:true});
  const inventory={version:1,assets:[17,18,19].map(fileDataID=>({type:'M2',fileDataID,sourceName:'model'+fileDataID+'.m2'})),placements:[17,18,19].map(fileDataID=>({type:'M2',fileDataID,uniqueId:fileDataID,scaleRaw:1024,position:[1,2,3],rotation:[0,0,0]})),unresolved:[],conflicts:[]};
  const jobs=modelJobs(inventory,'instance'),j=jobs[0],dir=path.join(root,'objects','models',j.folder);await fs.mkdir(dir);
  const converted=await output(j,path.join(dir,j.stem+'.obj')),assets=[converted,...jobs.slice(1).map(j=>({...j,status:'failed',error:'native failure'}))];
  const exp={version:2,objectScaling:'instance',converted:1,failed:2,assets};
  const texture=dds(),terrain={sourceFileDataID:7,file:'grass.dds',sha256:sha(texture),width:1,height:1,mips:1,format:'BC3_UNORM'};
  const manifest={version:1,mapDir:'azeroth',rawDirectory:'raw',wdt:'azeroth.wdt',textureSet:'textureset\\old.txt',texturePrefix:config.metin2TexturePrefix,dds:[terrain],objectInventory:{path:'objects/inventory.json',assetCount:3,placementCount:3,unresolved:0,conflicts:0},modelExport:{path:'objects/model-export.json',converted:1,failed:2,objectScaling:'instance'}};
  const write=(rel,obj)=>fs.writeFile(path.join(root,rel),JSON.stringify(obj));
  await write('objects/inventory.json',inventory);await write('objects/model-export.json',exp);await write('terrain-bundle.json',manifest);await write('texture-map.json',{7:1});
  await fs.writeFile(path.join(root,'textureset','old.txt'),['TextureSet','TextureCount 1','Start Texture001','"'+config.metin2TexturePrefix+'/grass.dds"','1','1','0','0','1','0','0','End Texture001',''].join('\n'));
  await fs.writeFile(path.join(root,'dds','grass.dds'),texture);await fs.writeFile(path.join(root,'raw','azeroth.wdt'),'original WDT');await fs.writeFile(path.join(root,'raw','azeroth_0_0.adt'),'original ADT');
  const before=await snapshot(root),approved={version:1,sourceBuild:'fixture-build',profileSha256:profileSha256(config),originalTools:pin,retryTools:pin,files:before,jobs:Object.fromEntries(jobs.map(j=>[j.key,[{id:j.fileDataID,role:'root',sha256:sha(Buffer.from('source '+j.fileDataID))}]]))};
  const calls=[],reads=[],readSource=async id=>{reads.push(id);return Buffer.from('source '+id);};
  const opts={bundleRoot:root,approvalBytes:JSON.stringify(approved),approvalSha256:sha(JSON.stringify(approved)),sourceBuild:approved.sourceBuild,producerIdentity:identity,config,readSource,convertModel:async(job,out,cfg,read)=>{calls.push(job.key);assert.equal(cfg,config);await read(job.fileDataID);await output(job,out);}};
  const make=(overrides={})=>createRetryRunner({preflight:async()=>config,readBundle,publishBundle:publishCompletedBundle,hashTools:async()=>pin,...overrides});
  await fn({tmp,root,before,approved,opts,calls,reads,make,jobs,converted});
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
test('retry only failed keys, preserve all original bytes, create new Map Creator-readable revision',async()=>fixture(async({root,before,opts,calls,make,converted})=>{
 const result=await make()(opts);
 assert.notEqual(result.directory,root);assert.equal(result.preserved,1);assert.equal(result.attempted,2);assert.equal(result.converted,3);assert.equal(result.failed,0);assert.equal(result.incomplete,false);
 assert.deepEqual(calls,['M2:18','M2:19']);assert.deepEqual(await snapshot(root),before);
 const reopened=readBundle(result.directory);assert.equal(reopened.manifest.incomplete,false);assert.equal(reopened.manifest.modelExport.converted,3);
 const after=await snapshot(result.directory);for(const [rel,digest] of Object.entries(before))if(!['terrain-bundle.json','objects/model-export.json'].includes(rel))assert.equal(after[rel],digest,rel);
 const report=JSON.parse(await fs.readFile(path.join(result.directory,'retry-report.json'),'utf8'));assert.deepEqual(report.preserved[0].dds,converted.dds);
}));
test('missing approval, changed profile/build, changed tool or source, corrupted original all fail before conversion',async()=>fixture(async({root,tmp,opts,calls,make})=>{
 for(const change of [{approvalSha256:undefined},{sourceBuild:'wrong'},{config:{...config,metin2DDSFormat:'B8G8R8A8_UNORM'}},{readSource:async()=>Buffer.from('wrong')}])await assert.rejects(make()({...opts,...change}),/Retry provenance/);
 await assert.rejects(make({hashTools:async()=>({...pin,metricVersion:'other'})})(opts),/tool\/metric/);
 await fs.writeFile(path.join(root,'raw','azeroth.wdt'),'changed');
 await assert.rejects(make()(opts),/snapshot differs/);
 assert.deepEqual(calls,[]);assert.deepEqual(await fs.readdir(tmp),['bundle']);
}));
test('failed retry persists partial counts; no successful source asset is rerun',async()=>fixture(async({root,before,opts,make})=>{
 const called=[];
 const r=await make()({...opts,convertModel:async(job,out,cfg,read)=>{called.push(job.key);await read(job.fileDataID);if(job.fileDataID===19)throw Error('still unsupported FX');await output(job,out);}});
 assert.deepEqual(called,['M2:18','M2:19']);assert.equal(r.incomplete,true);assert.equal(r.converted,2);assert.equal(r.failed,1);
 const manifest=readBundle(r.directory).manifest;assert.equal(manifest.incomplete,true);assert.equal(manifest.modelExport.failed,1);assert.deepEqual(await snapshot(root),before);
}));
test('unapproved source dependency or cancellation aborts and leaves original unchanged',async()=>fixture(async({tmp,root,before,opts,make})=>{
 await assert.rejects(make()({...opts,convertModel:async(job,out,cfg,read)=>read(777)}),/unapproved dependency/);
 let cancelled=false;
 await assert.rejects(make()({...opts,cancel:()=>{if(cancelled)throw Error('cancelled');},convertModel:async()=>{cancelled=true;throw Error('cancelled');}}),/cancelled/);
 assert.deepEqual(await fs.readdir(tmp),['bundle']);assert.deepEqual(await snapshot(root),before);
}));
test('disk full aborts safely instead of publishing incomplete retry from fatal IO',async()=>fixture(async({tmp,root,before,opts,make})=>{
 const full=()=>Object.assign(Error('disk full'),{code:'ENOSPC'});
 await assert.rejects(make({copyFile:async()=>{throw full();}})(opts),{code:'ENOSPC'});
 await assert.rejects(make()({...opts,convertModel:async()=>{throw full();}}),{code:'ENOSPC'});
 assert.deepEqual(await fs.readdir(tmp),['bundle']);assert.deepEqual(await snapshot(root),before);
}));
test('completed-stage EPERM and existing destination preserve both original and verified retry stage',async()=>fixture(async({root,before,opts,make})=>{
 let saved,final;
 await assert.rejects(make({publishBundle:async(s,f)=>{saved=s;final=f;await fs.mkdir(f);await fs.writeFile(path.join(f,'sentinel'),'old');await publishCompletedBundle(s,f);}})(opts),e=>e.code==='EEXIST'&&e.recoveryDirectory===saved&&e.intendedDestination===final);
 assert.equal(await fs.readFile(path.join(final,'sentinel'),'utf8'),'old');assert.equal(readBundle(saved).manifest.modelExport.converted,3);
 assert.deepEqual(await snapshot(root),before);
 await assert.rejects(make({publishBundle:async()=>{throw Object.assign(Error('sharing violation'),{code:'EPERM'});}})(opts),e=>e.code==='EPERM'&&typeof e.recoveryDirectory==='string');
}));
