'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selection,textureSet,usedTextureIDs,nativeUVScale,textureScalePlan}=require('../src/js/3D/exporters/Metin2MapExport');
test('selection must be rectangular and deterministic',()=>{
 assert.deepEqual(selection([65,0,64,1,1]),[0,1,64,65]);
 assert.throws(()=>selection([0,65]),/rectangular/);
 assert.throws(()=>selection([4096]),/valid/);
});
test('native texture indices preserve actual versioned DDS names',()=>{
 const set=textureSet([{sourceFileDataID:17,gr2Texture:'d:/ymir work/terrain/wow/grass_17_v123.dds'},{sourceFileDataID:21,gr2Texture:'d:/ymir work/terrain/wow/dirt_21.dds'}]);
 assert.deepEqual(set.mapping,{17:1,21:2});
 assert.match(set.text,/TextureCount 2/);assert.match(set.text,/Start Texture001/);assert.match(set.text,/grass_17_v123\.dds/);assert.match(set.text,/End Texture002/);
 assert.throws(()=>textureSet([{sourceFileDataID:1,gr2Texture:'bad".dds'}]),/Invalid/);
});
test('collect referenced IDs only, deduplicate across chunks',()=>{
 const ids=new Set();
 usedTextureIDs({texChunks:Array.from({length:256},()=>({layers:[{textureId:1}]})),diffuseTextureFileDataIDs:[3,17]},ids);
 assert.deepEqual([...ids],[17]);
 assert.throws(()=>usedTextureIDs({texChunks:[],diffuseTextureFileDataIDs:[1]},ids),/Modern/);
});

const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {exportTerrainBundle}=require('../src/js/3D/exporters/Metin2MapExport');
function fixture(outputRoot){
 const reads=[];
 const fake=id=>({id,writeToFile:dest=>fs.writeFile(dest,String(id))});
 return {reads,options:{
  tiles:[0,1],mapDir:'Kalimdor',outputRoot,config:{metin2TexturePrefix:'d:/ymir work/terrain/wow'},
  casc:{getFileByName:async()=>fake(100),getFile:async id=>{reads.push(id);return fake(id);}},
  listfile:{getByFilename:()=>0,getByID:id=>'world/terrain/grass_'+id+'.blp'},
  WDTLoader:class{async load(){this.entries=[{rootADT:101,tex0ADT:102},{rootADT:103,tex0ADT:104}];}},
  ADTLoader:class{loadTex(){this.texChunks=Array.from({length:256},()=>({layers:[{textureId:0}]}));this.diffuseTextureFileDataIDs=[123];}},
  BLPFile:class{async saveToPNG(file,mask){assert.equal(mask,0b0111);await fs.writeFile(file,'png');}},
  prepare:async(materials,dir,stem,work,config)=>{
   assert.equal(materials.length,1);assert.equal(materials[0].terrainOpaque,true);assert.equal(config.metin2DDSFormat,'BC3_UNORM');assert.equal(config.metin2WriteDDS,true);
   const name='grass_123.dds';await fs.writeFile(path.join(work,name),'fake-dds');
   return {materials:[{...materials[0],gr2Texture:config.metin2TexturePrefix+'/'+name}],files:[name],details:[],roots:[],entries:[]};
  },
  preflight:async config=>config, // synthetic texture converter fixture
  mirror:async()=>({enabled:false}),publish:async()=>{}
 }};
}
test('bundle orchestration extracts each referenced BLP only once and writes native set',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-test-'));
 try{
  const {options,reads}=fixture(root),result=await exportTerrainBundle(options);
  assert.equal(result.textureCount,1);assert.deepEqual(reads,[101,102,103,104,123]);
  const names=await fs.readdir(result.directory);assert.deepEqual(names.sort(),['dds','raw','terrain-bundle.json','texture-map.json','textureset']);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(result.directory,'texture-map.json'),'utf8')),{123:1});
  assert.equal((await fs.readdir(path.join(result.directory,'dds')))[0],'grass_123.dds');
  assert.equal((await fs.readdir(path.join(result.directory,'raw'))).length,5);
  const setName=result.textureSet.split('\\')[1];
  assert.match(await fs.readFile(path.join(result.directory,'textureset',setName),'utf8'),/grass_123\.dds/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('failed conversion leaves no partial bundle',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-test-'));
 try{
  const {options}=fixture(root);options.prepare=async()=>{throw Error('texconv failed');};
  await assert.rejects(exportTerrainBundle(options),/texconv failed/);
  assert.deepEqual(await fs.readdir(root),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('native UV frequency matches WoW preview and reports per-ID conflicts',()=>{
 assert.equal(nativeUVScale(),8);
 assert.equal(nativeUVScale(0x10),4);
 assert.equal(nativeUVScale(0x30),1);
 assert.equal(nativeUVScale(0xf0),8/32768);
 assert.throws(()=>nativeUVScale(-1),/Invalid/);
 const counts=new Map(),ids=new Set();
 const adt={texChunks:Array.from({length:256},()=>({layers:[{textureId:0}]})),diffuseTextureFileDataIDs:[17],texParams:[{flags:0x10}]};
 usedTextureIDs(adt,ids,counts);
 usedTextureIDs({...adt,texParams:[{flags:0x30}]},ids,counts);
 usedTextureIDs(adt,ids,counts);
 const p=textureScalePlan(counts);
 assert.equal(p.scales.get(17),4);
 assert.deepEqual(p.conflicts,[{sourceFileDataID:17,chosen:4,observed:[{scale:4,count:512},{scale:1,count:256}]}]);
 const result=textureSet([{sourceFileDataID:17,gr2Texture:'d:/ymir work/terrain/wow/grass_17.dds'}],p.scales);
 assert.match(result.text,/4\.000000000\r?\n    4\.000000000/);
 const tie=new Map();tie.set(17,new Map([[8,1],[4,1]]));
 assert.equal(textureScalePlan(tie).scales.get(17),4);
});

const {publishCompletedBundle}=require('../src/js/3D/exporters/Metin2MapExport');
const err=code=>Object.assign(Error(code),{code});
test('completed publication retries transient Windows errors with bounded backoff',async()=>{
 const waits=[];let calls=0,checks=0;
 const io={lstat:async()=>{checks++;throw err('ENOENT');},rename:async()=>{calls++;if(calls<=3)throw err(['EPERM','EBUSY','EACCES'][calls-1]);}};
 await publishCompletedBundle('stage','final',{io,wait:async ms=>waits.push(ms)});
 assert.equal(calls,4);assert.equal(checks,4);assert.deepEqual(waits,[250,500,1000]);
});
test('persistent lock stops after seven attempts; permanent errors do not retry',async()=>{
 let calls=0;const waits=[];
 const io={lstat:async()=>{throw err('ENOENT');},rename:async()=>{calls++;throw err('EPERM');}};
 await assert.rejects(publishCompletedBundle('stage','final',{io,wait:async ms=>waits.push(ms)}),{code:'EPERM'});
 assert.equal(calls,7);assert.deepEqual(waits,[250,500,1000,2000,4000,8000]);
 calls=0;io.rename=async()=>{calls++;throw err('EXDEV');};
 await assert.rejects(publishCompletedBundle('stage','final',{io,wait:async()=>{throw Error('must not wait');}}),{code:'EXDEV'});
 assert.equal(calls,1);
});
test('destination appearing between retries is never overwritten',async()=>{
 let checks=0,calls=0;
 const io={lstat:async()=>{if(++checks===1)throw err('ENOENT');return {};},rename:async()=>{calls++;throw err('EPERM');}};
 await assert.rejects(publishCompletedBundle('stage','final',{io,wait:async()=>{}}),{code:'EEXIST'});
 assert.equal(checks,2);assert.equal(calls,1);
});
test('failed final publication preserves complete bundle and external texture files for recovery',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-recovery-'));
 try{
  const {options,reads}=fixture(root);
  const external=path.join(root,'published-texture.dds');
  options.mirror=async(files,work,dds,cfg,created)=>{await fs.writeFile(external,'mirrored');created.push(external);return {enabled:true};};
  let stage,final;
  options.publishBundle=async(s,f)=>{stage=s;final=f;throw err('EPERM');};
  await assert.rejects(exportTerrainBundle(options),e=>e.code==='EPERM'&&e.recoveryDirectory===stage&&e.intendedDestination===final&&e.message.includes(stage)&&e.message.includes(final));
  assert.deepEqual(reads,[101,102,103,104,123]);
  const manifest=JSON.parse(await fs.readFile(path.join(stage,'terrain-bundle.json'),'utf8'));
  assert.equal(manifest.mapDir,'Kalimdor');
  assert.equal(await fs.readFile(path.join(stage,'dds','grass_123.dds'),'utf8'),'fake-dds');
  assert.equal(await fs.readFile(external,'utf8'),'mirrored');
  assert.equal((await fs.readdir(path.join(stage,'raw'))).length,5);
  await assert.rejects(fs.lstat(final),{code:'ENOENT'});
  await publishCompletedBundle(stage,final);
  assert.equal(await fs.readFile(path.join(final,'dds','grass_123.dds'),'utf8'),'fake-dds');
  assert.equal(await fs.readFile(external,'utf8'),'mirrored');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('failed final publication with existing destination preserves both directories',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-conflict-'));
 try{
  const {options}=fixture(root);let stage,final;
  options.publishBundle=async(s,f)=>{stage=s;final=f;await fs.mkdir(f);await fs.writeFile(path.join(f,'sentinel'),'existing');await publishCompletedBundle(s,f);};
  await assert.rejects(exportTerrainBundle(options),{code:'EEXIST'});
  assert.equal(await fs.readFile(path.join(final,'sentinel'),'utf8'),'existing');
  assert.equal(JSON.parse(await fs.readFile(path.join(stage,'terrain-bundle.json'),'utf8')).version,1);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('native preflight fails before CASC reads or output directory creation',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-preflight-order-'));
 try{
  const output=path.join(root,'new-output'),{options,reads}=fixture(output);
  delete options.preflight;
  options.config.metin2TexconvPath=path.join(root,'missing.exe');
  let wdtReads=0;options.casc.getFileByName=async()=>{wdtReads++;throw Error('unexpected CASC access');};
  await assert.rejects(exportTerrainBundle(options),/texconv.*cannot use/);
  assert.equal(wdtReads,0);assert.deepEqual(reads,[]);await assert.rejects(fs.lstat(output),{code:'ENOENT'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
function modelFixture(root,convert){
 const {options}=fixture(root);
 options.includeObjectInventory=true;options.objectScaling='instance';options.convertModel=convert;
 Object.assign(options.config,{metin2WriteGr2:true,metin2WriteDDS:true,metin2WriteAmphycol:true,modelsExportTextures:true,modelsExportAlpha:true,metin2Scale:96});
 options.WDTLoader=class{async load(){this.entries=[{rootADT:101,tex0ADT:102,obj0ADT:105},{rootADT:103,tex0ADT:104,obj0ADT:106}];}};
 options.ADTLoader=class extends options.ADTLoader{loadObj(){this.models=[17,18].map(id=>({uniqueId:id,mmidEntry:id,scale:1024,flags:0,position:[1,2,3],rotation:[0,0,0]}));}};
 return options;
}
async function verifiedFixture(job,out){
 const stem=out.replace(/\.obj$/,'.metin2');
 await fs.writeFile(stem+'.gr2','fixture');
 await fs.writeFile(stem+'.collision.json',JSON.stringify({version:2,source:{type:job.type,fileDataID:job.fileDataID},units:'centimetres',axis:'Z-up',scale:96,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:1},collisionTriangles:0,amphycolWritten:false,dds:[]}));
}
test('all model jobs failed: no publish, complete diagnostic stage and old bundle preserved',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-zero-models-'));
 try{
  const old=path.join(root,'old');await fs.mkdir(old);await fs.writeFile(path.join(old,'sentinel'),'old');
  const options=modelFixture(root,async()=>{throw Error('native failure');});
  let published=0;options.publishBundle=async()=>{published++;};
  let recovery;await assert.rejects(exportTerrainBundle(options),e=>{recovery=e.recoveryDirectory;return e.code==='NO_VERIFIED_MODELS'&&e.modelExport.failed===2;});
  assert.equal(published,0);assert.equal(await fs.readFile(path.join(old,'sentinel'),'utf8'),'old');
  const report=JSON.parse(await fs.readFile(path.join(recovery,'objects','model-export.json'),'utf8'));
  assert.equal(report.converted,0);assert.equal(report.failed,2);
  assert.ok(report.assets.every(a=>a.error==='native failure'));
  assert.equal(JSON.parse(await fs.readFile(path.join(recovery,'terrain-bundle.json'),'utf8')).modelExport.failed,2);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('partial model bundle retains successful model and reports incomplete; positive fixture complete',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-partial-models-'));
 try{
  const calls=[];
  const opts=modelFixture(root,async(job,out,cfg)=>{calls.push(cfg.metin2Gr2ConverterPath);if(job.fileDataID===18)throw Error('failed');await verifiedFixture(job,out);});
  opts.preflight=async config=>Object.freeze({...config,metin2Gr2ConverterPath:'checked-path'});
  const partial=await exportTerrainBundle(opts);
  assert.deepEqual(calls,['checked-path','checked-path']);assert.equal(partial.incomplete,true);
  const persisted=JSON.parse(await fs.readFile(path.join(partial.directory,'terrain-bundle.json'),'utf8'));
  assert.equal(persisted.incomplete,true);assert.equal(persisted.coverageStatusVersion,1);
  assert.deepEqual(partial.modelExport,{converted:1,failed:1});
  assert.ok((await fs.readdir(path.join(partial.directory,'objects','models'))).includes('m2_17'));
  const complete=await exportTerrainBundle(modelFixture(root,verifiedFixture));
  assert.equal(complete.incomplete,false);assert.equal(JSON.parse(await fs.readFile(path.join(complete.directory,'terrain-bundle.json'),'utf8')).incomplete,false);assert.deepEqual(complete.modelExport,{converted:2,failed:0});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
