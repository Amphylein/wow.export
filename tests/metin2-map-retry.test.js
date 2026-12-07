'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createRetryRunner,profileSha256,snapshot,inspectRetryBundle}=require('../src/js/3D/exporters/Metin2MapRetry');
const {modelJobs}=require('../src/js/3D/exporters/Metin2MapAssets');
const {readBundle,runConverter}=require('../src/js/3D/exporters/Metin2MapConvert');
const {publishCompletedBundle}=require('../src/js/3D/exporters/Metin2MapExport');
const {spawnSync}=require('node:child_process');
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
  const inventory={version:1,assets:[17,18,19].map(fileDataID=>({type:'M2',fileDataID,sourceName:'model'+fileDataID+'.m2'})),placements:[17,18,19].map(fileDataID=>({type:'M2',fileDataID,uniqueId:fileDataID,scaleRaw:1024,position:[51200/3+100,25,51200/3+100],rotation:[0,90,0]})),unresolved:[],conflicts:[]};
  const jobs=modelJobs(inventory,'instance'),j=jobs[0],dir=path.join(root,'objects','models',j.folder);await fs.mkdir(dir);
  const converted=await output(j,path.join(dir,j.stem+'.obj')),assets=[converted,...jobs.slice(1).map(j=>({...j,status:'failed',error:'native failure'}))];
  const exp={version:2,objectScaling:'instance',converted:1,failed:2,assets};
  const texture=dds(),terrain={sourceFileDataID:7,file:'grass.dds',sha256:sha(texture),width:1,height:1,mips:1,format:'BC3_UNORM'};
  const manifest={version:1,mapDir:'azeroth',rawDirectory:'raw',wdt:'azeroth.wdt',textureSet:'textureset\\old.txt',texturePrefix:config.metin2TexturePrefix,dds:[terrain],objectInventory:{path:'objects/inventory.json',assetCount:3,placementCount:3,unresolved:0,conflicts:0},modelExport:{path:'objects/model-export.json',converted:1,failed:2,objectScaling:'instance'}};
  const write=(rel,obj)=>fs.writeFile(path.join(root,rel),JSON.stringify(obj));
  await write('objects/inventory.json',inventory);await write('objects/model-export.json',exp);await write('terrain-bundle.json',manifest);await write('texture-map.json',{7:1});
  await fs.writeFile(path.join(root,'textureset','old.txt'),['TextureSet','TextureCount 1','Start Texture001','"'+config.metin2TexturePrefix+'/grass.dds"','1','1','0','0','1','0','0','End Texture001',''].join('\n'));
  await fs.writeFile(path.join(root,'dds','grass.dds'),texture);
  const chunk=(tag,bytes)=>{const h=Buffer.alloc(8);h.write(tag.split('').reverse().join(''));h.writeUInt32LE(bytes.length,4);return Buffer.concat([h,bytes]);};
  const ver=Buffer.alloc(4);ver.writeUInt32LE(18,0);const roots=[chunk('MVER',ver)],texs=[chunk('MVER',ver)];
  const mdid=Buffer.alloc(4);mdid.writeUInt32LE(7,0);texs.push(chunk('MDID',mdid));
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
   const h=Buffer.alloc(128);h.writeUInt32LE(x,4);h.writeUInt32LE(y,8);h.writeFloatLE(-y*100/3,104);h.writeFloatLE(-x*100/3,108);h.writeFloatLE(20,112);
   roots.push(chunk('MCNK',Buffer.concat([h,chunk('MCVT',Buffer.alloc(580))])));
   texs.push(chunk('MCNK',chunk('MCLY',Buffer.alloc(16))));
  }
  const flags=Buffer.alloc(4);flags.writeUInt32LE(0x84,0);
  await fs.writeFile(path.join(root,'raw','azeroth.wdt'),chunk('MPHD',flags));
  await fs.writeFile(path.join(root,'raw','azeroth_0_0.adt'),Buffer.concat(roots));
  await fs.writeFile(path.join(root,'raw','azeroth_0_0_tex0.adt'),Buffer.concat(texs));
  const before=await snapshot(root),approved={version:1,sourceBuild:'fixture-build',profileSha256:profileSha256(config),originalTools:pin,retryTools:pin,files:before,jobs:Object.fromEntries(jobs.map(j=>[j.key,[{id:j.fileDataID,role:'root',sha256:sha(Buffer.from('source '+j.fileDataID))}]]))};
  const calls=[],reads=[],readSource=async id=>{reads.push(id);return Buffer.from('source '+id);};
  const opts={bundleRoot:root,approvalBytes:JSON.stringify(approved),approvalSha256:sha(JSON.stringify(approved)),sourceBuild:approved.sourceBuild,producerIdentity:identity,config,readSource,convertModel:async(job,out,cfg,read)=>{calls.push(job.key);assert.deepEqual(cfg,config);assert.ok(Object.isFrozen(cfg));await read(job.fileDataID);await output(job,out);}};
  const make=(overrides={})=>createRetryRunner({preflight:async()=>config,readBundle,publishBundle:publishCompletedBundle,hashTools:async()=>pin,...overrides});
  await fn({tmp,root,before,approved,opts,calls,reads,make,jobs,converted});
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
test('retry only failed keys, preserve all original bytes, create new Map Creator-readable revision',async()=>fixture(async({tmp,root,before,opts,calls,make,converted})=>{
 const result=await make()(opts);
 assert.notEqual(result.directory,root);assert.equal(result.preserved,1);assert.equal(result.attempted,2);assert.equal(result.converted,3);assert.equal(result.failed,0);assert.equal(result.incomplete,false);
 assert.deepEqual(calls,['M2:18','M2:19']);assert.deepEqual(await snapshot(root),before);
 const reopened=readBundle(result.directory);assert.equal(reopened.manifest.incomplete,false);assert.equal(reopened.manifest.modelExport.converted,3);
 const after=await snapshot(result.directory);for(const [rel,digest] of Object.entries(before))if(!['terrain-bundle.json','objects/model-export.json'].includes(rel))assert.equal(after[rel],digest,rel);
 const report=JSON.parse(await fs.readFile(path.join(result.directory,'retry-report.json'),'utf8'));assert.deepEqual(report.preserved[0].dds,converted.dds);
 const ymir=path.join(tmp,'ymir'),property=path.join(tmp,'Property');await fs.mkdir(ymir);await fs.mkdir(property);
 const map=runConverter(['--bundle',result.directory,'--textureset-dir',path.join(ymir,'textureset'),'--dds-dir',path.join(ymir,'wow'),'--ymir-root',ymir,'--property-dir',property,'--out',path.join(ymir,'retried_map')]);
 assert.equal(map.objectImport.placed,3);assert.equal(map.incomplete,false);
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

test('converter cannot swallow provenance failure or omit approved dependency reads',async()=>fixture(async({tmp,root,before,opts,make})=>{
 await assert.rejects(make()({...opts,convertModel:async(job,out,cfg,read)=>{try{await read(777);}catch{}await read(job.fileDataID);await output(job,out);}}),/unapproved dependency/);
 await assert.rejects(make()({...opts,convertModel:async(job,out)=>output(job,out)}),/did not read the approved dependency closure/);
 assert.deepEqual(await fs.readdir(tmp),['bundle']);assert.deepEqual(await snapshot(root),before);
}));
test('new texture bytes cannot overwrite preserved DDS even under same filename',async()=>fixture(async({tmp,root,before,opts,make})=>{
 await assert.rejects(make()({...opts,convertModel:async(job,out,cfg,read)=>{
  await read(job.fileDataID);await output(job,out);
  const stem=out.replace(/\.obj$/,'.metin2'),file=path.join(path.dirname(stem),'texture_'+job.fileDataID+'.dds'),data=await fs.readFile(file);data[128]=44;
  const report=JSON.parse(await fs.readFile(stem+'.collision.json','utf8'));report.dds[0].file='grass.dds';report.dds[0].sha256=sha(data);report.materialBindings[0].texture=cfg.metin2TexturePrefix+'/grass.dds';
  await fs.writeFile(path.join(path.dirname(stem),'grass.dds'),data);await fs.writeFile(stem+'.collision.json',JSON.stringify(report));
 }}),/conflicting DDS bytes/);
 assert.deepEqual(await fs.readdir(tmp),['bundle']);assert.deepEqual(await snapshot(root),before);
}));
test('hard process interruption leaves original intact and never publishes an incomplete stage',async()=>fixture(async({tmp,root,before,opts,approved})=>{
 const stateFile=path.join(tmp,'child-options.json');
 await fs.writeFile(stateFile,JSON.stringify({bundleRoot:root,approvalBytes:opts.approvalBytes,approvalSha256:opts.approvalSha256,sourceBuild:opts.sourceBuild,producerIdentity:opts.producerIdentity,config:opts.config,pin:approved.retryTools}));
 const child=String.raw`
const fs=require('node:fs');
const {createRetryRunner}=require(process.argv[2]),{readBundle}=require(process.argv[3]),{publishCompletedBundle}=require(process.argv[4]);
const o=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
const run=createRetryRunner({preflight:async()=>o.config,readBundle,publishBundle:publishCompletedBundle,hashTools:async()=>o.pin});
run({...o,readSource:async id=>Buffer.from('source '+id),convertModel:async(job,out,cfg,read)=>{await read(job.fileDataID);fs.writeFileSync(out,'partial work');process.exit(97);}}).catch(e=>{console.error(e);process.exit(1);});
`;
 const result=spawnSync(process.execPath,['-e',child,stateFile,require.resolve('../src/js/3D/exporters/Metin2MapRetry'),require.resolve('../src/js/3D/exporters/Metin2MapConvert'),require.resolve('../src/js/3D/exporters/Metin2MapExport')],{encoding:'utf8'});
 assert.equal(result.status,97,result.stderr);
 const names=await fs.readdir(tmp),stages=names.filter(n=>n.startsWith('.retry-stage-'));
 assert.equal(stages.length,1);assert.equal(names.some(n=>n.startsWith('bundle_retry_')),false);
 await assert.rejects(fs.lstat(path.join(tmp,stages[0],'terrain-bundle.json')),{code:'ENOENT'});
 await assert.rejects(fs.lstat(path.join(tmp,stages[0],'retry-report.json')),{code:'ENOENT'});
 assert.deepEqual(await snapshot(root),before);
}));

test('symlink or junction to a bundle is rejected before any conversion',async()=>fixture(async({tmp,root,before,opts,make,calls})=>{
 const alias=path.join(tmp,'bundle_alias');
 try{await fs.symlink(root,alias,process.platform==='win32'?'junction':'dir');}
 catch(e){if(e.code==='EPERM'||e.code==='EACCES')return;throw e;}
 await assert.rejects(make()({...opts,bundleRoot:alias}),/symlinks or junctions/);
 assert.deepEqual(calls,[]);assert.deepEqual(await snapshot(root),before);
 await fs.unlink(alias).catch(async e=>{if(process.platform==='win32')await fs.rmdir(alias);else throw e;});
}));

test('read-only audit inventories verified outputs and source hints without approving anything',async()=>fixture(async({tmp,root,before,opts,calls})=>{
 const log=path.join(tmp,'runtime.log'),settings=path.join(tmp,'config.json'),tool=path.join(tmp,'generator.exe');
 await fs.writeFile(log,'[10:00:00] Loading local CASC build: example\n[10:00:01] Loaded user config: secret=do-not-output\n[10:00:02] Loading local CASC file 17 (model.m2)\n[10:00:03] Log pool overflow\n');
 await fs.writeFile(settings,'{"metin2Scale":96,"secret":"do-not-output"}');await fs.writeFile(tool,'fixture tool');
 const r=await inspectRetryBundle({bundleRoot:root,evidenceFiles:[{kind:'runtime-log',file:log},{kind:'settings',file:settings},{kind:'tool',file:tool}]});
 assert.equal(r.approvalStatus,'NOT_APPROVED');assert.equal(r.canRetry,false);
 assert.equal(r.bundle.converted,1);assert.equal(r.bundle.failed,2);
 assert.deepEqual(r.verifiedOutputFiles,{gr2:1,amphycol:0,dds:1,noSourceCollision:1,terrainDDS:1});
 assert.deepEqual(r.observedJobs.filter(j=>j.status==='failed').map(j=>j.key),['M2:18','M2:19']);
 assert.ok(r.observedJobs.every(j=>j.sourceClosureStatus==='unverified'));
 assert.equal(r.evidence[0].logIndex.anchors.find(a=>a.category==='casc-read').fileDataID,17);
 assert.equal(r.evidence[0].logIndex.counts['log-loss'],1);assert.equal(r.evidence[2].sha256,sha('fixture tool'));
 assert.ok(!JSON.stringify(r).includes('do-not-output'));assert.equal(r.approvalSha256,undefined);
 assert.deepEqual(r.bundleSnapshot,before);assert.deepEqual(await snapshot(root),before);assert.deepEqual(calls,[]);
 const cli=spawnSync(process.execPath,[require.resolve('../src/js/3D/exporters/Metin2MapRetry'),'--inspect',root,'--evidence','runtime-log',log],{encoding:'utf8'});
 assert.equal(cli.status,0,cli.stderr);assert.equal(JSON.parse(cli.stdout).canRetry,false);
 assert.deepEqual(await snapshot(root),before);
}));
test('audit rejects corrupt success hash and mismatched counts without modifying anything',async()=>fixture(async({root})=>{
 const f=path.join(root,'objects','models','m2_17','model17_17.metin2.gr2');
 await fs.writeFile(f,'tampered');const changed=await snapshot(root);
 await assert.rejects(inspectRetryBundle({bundleRoot:root}),/GR2 hash mismatch/);
 assert.deepEqual(await snapshot(root),changed);
}));
test('repeated homogeneous retry preserves previous report byte-for-byte; mixed producer history fails closed',async()=>fixture(async({root,opts,approved,make,before})=>{
 const partial=await make()({...opts,convertModel:async(job,out,cfg,read)=>{await read(job.fileDataID);if(job.fileDataID===19)throw Error('still failed');await output(job,out);}});
 const prior=await snapshot(partial.directory),previousReport=prior['retry-report.json'];
 const nextApproval={...approved,files:prior},bytes=JSON.stringify(nextApproval);
 const next={...opts,bundleRoot:partial.directory,approvalBytes:bytes,approvalSha256:sha(bytes)};
 const mixed={...nextApproval,originalTools:{...pin,metricVersion:'unproven-previous-metric'},compatibilityApproval:'fixture reviewer'};
 const mixedBytes=JSON.stringify(mixed);
 await assert.rejects(make()({...next,approvalBytes:mixedBytes,approvalSha256:sha(mixedBytes)}),/per-asset producer history approval/);
 const result=await make()(next),after=await snapshot(result.directory);
 assert.equal(result.attempted,1);assert.equal(result.preserved,2);assert.equal(result.failed,0);
 assert.equal(after['retry-history/'+previousReport+'.json'],previousReport);
 assert.deepEqual(await snapshot(partial.directory),prior);assert.deepEqual(await snapshot(root),before);
}));

test('unapproved tool hashes are rejected before native preflight executes',async()=>fixture(async({opts,make,calls})=>{
 let probes=0;
 await assert.rejects(make({hashTools:async()=>({...pin,metricVersion:'unapproved'}),preflight:async()=>{probes++;return config;}})(opts),/tool\/metric/);
 assert.equal(probes,0);assert.deepEqual(calls,[]);
}));
test('installed model DDS inventory distinguishes identical, missing and fixed-binding conflicts read-only',async()=>fixture(async({tmp,root,before,converted})=>{
 const d=path.join(tmp,'installed'),name=path.basename(converted.dds[0].file),src=path.join(root,'objects','models',...converted.dds[0].file.split('/'));await fs.mkdir(d);
 let a=await inspectRetryBundle({bundleRoot:root,installedDDSDir:d});assert.equal(a.modelDDSConflicts[0].status,'MISSING');
 await fs.copyFile(src,path.join(d,name));a=await inspectRetryBundle({bundleRoot:root,installedDDSDir:d});assert.equal(a.modelDDSConflicts[0].status,'IDENTICAL');
 await fs.writeFile(path.join(d,name),'different');a=await inspectRetryBundle({bundleRoot:root,installedDDSDir:d});assert.equal(a.modelDDSConflicts[0].status,'FIXED_BINDING_CONFLICT');assert.equal(a.modelDDSConflicts[0].key,'M2:17');
 assert.equal(await fs.readFile(path.join(d,name),'utf8'),'different');assert.deepEqual(await snapshot(root),before);assert.equal(a.canRetry,false);
}));

test('host approval checks independent digest, exact packaged artifact, source, options and snapshot before reads',async()=>fixture(async({tmp,root,opts,approved,before})=>{
 const {verifyHostApproval}=require('../src/js/3D/exporters/Metin2ExportContext');
 const artifact=path.join(tmp,'app.js');await fs.writeFile(artifact,'fixture packaged app');
 const source={buildKey:'fixture-build-key',buildName:'fixture-build',product:'wow',locale:2,root:'root-key',encoding:'encoding-key'},calls=[];
 const casc={getBuildKey:()=>source.buildKey,getBuildName:()=>source.buildName,build:{Product:source.product},locale:source.locale,buildConfig:{root:source.root,encoding:source.encoding},getFile:async(...a)=>{calls.push(a);throw Error('no reads during approval');}};
 const evidence={...approved,sourceBuild:source.product+':'+source.buildKey,host:{source,artifactSha256:sha('fixture packaged app'),names:[17,18,19].map(id=>({id,name:'model'+id+'.m2'}))}},bytes=JSON.stringify(evidence);
 const o={...opts,artifactPath:artifact,casc,approvalBytes:bytes,approvalSha256:sha(bytes)};
 const v=await verifyHostApproval(o);assert.equal(v.audit.bundle.converted,1);assert.equal(v.audit.canRetry,false);
 await assert.rejects(verifyHostApproval({...o,approvalSha256:'0'.repeat(64)}),/approved evidence digest/);
 await assert.rejects(verifyHostApproval({...o,config:{...opts.config,metin2DDSFormat:'B8G8R8A8_UNORM'}}),/options differ/);
 casc.locale=4;await assert.rejects(verifyHostApproval(o),/locale/);casc.locale=2;
 await fs.writeFile(artifact,'different app');await assert.rejects(verifyHostApproval(o),/packaged app artifact/);
 assert.deepEqual(calls,[]);assert.deepEqual(await snapshot(root),before);
}));
test('actual host runner enforces strict CASC calls and uses only failed model adapters in a new revision',async()=>fixture(async({tmp,root,opts,approved,make,before})=>{
 const {createHostRetryRunner}=require('../src/js/3D/exporters/Metin2ExportContext');
 const artifact=path.join(tmp,'app.js');await fs.writeFile(artifact,'fixture packaged app');
 const source={buildKey:'fixture-build-key',buildName:'fixture-build',product:'wow',locale:2,root:'root-key',encoding:'encoding-key'},calls=[],jobs=[],progress=[];
 const casc={getBuildKey:()=>source.buildKey,getBuildName:()=>source.buildName,build:{Product:source.product},locale:source.locale,buildConfig:{root:source.root,encoding:source.encoding},
  getFile:async(...a)=>{calls.push(a);assert.deepEqual(a.slice(1),[false,true,false,false]);return {raw:Buffer.alloc(1),processAllBlocks(){this.raw=Buffer.from('source '+a[0]);}};}};
 const evidence={...approved,sourceBuild:source.product+':'+source.buildKey,host:{source,artifactSha256:sha('fixture packaged app'),names:[17,18,19].map(id=>({id,name:'model'+id+'.m2'}))}},bytes=JSON.stringify(evidence);
 const runner=createHostRetryRunner(make());
 const createM2=(data,id,context)=>({exportAsOBJ:async(out,collision,helper,manifest,native,scale,config)=>{
  assert.equal(data.toString(),'source '+id);assert.equal(native,true);assert.equal(collision,false);
  assert.ok(Object.isFrozen(context.config));assert.equal(context.config.metin2Scale,96);
  const dependency=await context.casc.getFileByName('MODEL'+id+'.M2');assert.equal(dependency.toString(),'source '+id);
  jobs.push(id);await output({type:'M2',fileDataID:id,key:'M2:'+id,folder:'m2_'+id,stem:'model'+id+'_'+id,scaleRaw:1024,scale},out);
 }});
 const o={...opts,artifactPath:artifact,casc,approvalBytes:bytes,approvalSha256:sha(bytes),createM2,createWMO:()=>{throw Error('unexpected WMO');},wrap:b=>b,progress:(...a)=>progress.push(a)};
 const result=await runner(o);assert.deepEqual(jobs,[18,19]);assert.equal(result.attempted,2);assert.equal(result.preserved,1);assert.equal(result.converted,3);assert.equal(result.failed,0);
 assert.ok(calls.some(a=>a[0]===17));assert.ok(progress.some(a=>a[0]==='Processed failed model jobs'&&a[1]===2&&a[2]===2));assert.deepEqual(await snapshot(root),before);
 assert.equal(readBundle(result.directory).manifest.modelExport.converted,3);
 const bad={...o,createM2:(data,id,context)=>({exportAsOBJ:async()=>{try{await context.casc.getFileByName('not-approved.blp');}catch{}}})};
 await assert.rejects(runner(bad),/unapproved named read/);assert.deepEqual(await snapshot(root),before);
}));
