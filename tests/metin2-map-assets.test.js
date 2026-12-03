'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assetExportProfile,modelJobs,checkModelReport,exportMapModels}=require('../src/js/3D/exporters/Metin2MapAssets');
const item={type:'M2',fileDataID:17,sourceName:'world/tree.m2'};
const inv={version:1,assets:[item,item,{...item,type:'WMO'}]};
const profile={metin2WriteGr2:true,metin2WriteDDS:true,metin2WriteAmphycol:true,modelsExportTextures:true,modelsExportAlpha:true,metin2Gr2ConverterPath:'gr2.exe',metin2GeneratorPath:'col.exe',metin2TexconvPath:'texconv.exe',metin2Scale:96,metin2TexturePrefix:'d:/ymir work/wow'};
const report=(j,n=1)=>({version:2,source:{type:j.type,fileDataID:j.fileDataID},units:'centimetres',axis:'Z-up',scale:96,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:3},collisionTriangles:n,amphycolWritten:!!n,validation:n?'reader-validated':'not-run',dds:[]});
test('map profile enforces matching unit scale and no external side effects',()=>{
 assetExportProfile(profile);
 assert.throws(()=>assetExportProfile({...profile,metin2Scale:100}),/scale 96/);
 assert.throws(()=>assetExportProfile({...profile,metin2MirrorDDS:true}),/mirror/);
 assert.throws(()=>assetExportProfile({...profile,metin2IncludeDoodads:true}),/doodad/);
 for(const opt of [{metin2WriteRig:true},{metin2AnimateWmoDoodads:true},{metin2PlatformBone:0},{metin2PlatformBone:-2}])assert.throws(()=>assetExportProfile({...profile,...opt}),/static map export/);
 assetExportProfile({...profile,metin2WriteRig:false,metin2AnimateWmoDoodads:false,metin2PlatformBone:-1});
});
test('deduplicate model assets by type and ID, sanitize source basename',()=>{
 const jobs=modelJobs(inv);assert.equal(jobs.length,2);
 assert.equal(jobs[0].stem,'tree_17');assert.equal(jobs[1].folder,'wmo_17');
 assert.equal(modelJobs({version:1,assets:[{...item,sourceName:'../../bad name!.m2'}]})[0].stem,'bad_name_17');
 assert.throws(()=>modelJobs({version:1,assets:[{...item,fileDataID:-1}]}),/Invalid/);
});
test('reject invalid native reports; no original collision is explicit',()=>{
 const j=modelJobs(inv)[0];
 assert.equal(checkModelReport(j,report(j)),'generated');
 assert.equal(checkModelReport(j,report(j,0)),'no-source-collision');
 assert.throws(()=>checkModelReport(j,{...report(j),scale:1}),/transform/);
 assert.throws(()=>checkModelReport(j,{...report(j),amphycolWritten:false}),/collision/);
});
test('convert once per unique model, clean failures, preserve successful assets',async()=>{
 const dirs=new Set(),data=new Map(),calls=[];
 const io={mkdir:async p=>{if(dirs.has(p))throw Error('exists');dirs.add(p);},readFile:async p=>{if(!data.has(p))throw Error('missing');return data.get(p);},lstat:async p=>({isFile:()=>data.has(p),size:1}),rm:async p=>{dirs.delete(p);for(const k of data.keys())if(k.startsWith(p+'/'))data.delete(k);}};
 const join=(...a)=>a.join('/');
 const r=await exportMapModels(inv,{io,join,root:'models',hash:v=>'digest:'+v,convert:async(j,out)=>{
  calls.push(j.key);const stem=out.replace(/\.obj$/,'.metin2');
  data.set(stem+'.gr2','gr2');
  if(j.type==='WMO')throw Error('native failure');
  data.set(stem+'.collision.json',JSON.stringify(report(j,0)));
 }});
 assert.deepEqual(calls,['M2:17','WMO:17']);assert.equal(r.converted,1);assert.equal(r.failed,1);
 assert.equal(r.assets[0].collision,'no-source-collision');assert.equal(r.assets[0].gr2Sha256,'digest:gr2');assert.equal(r.assets[0].amphycolSha256,null);assert.equal(r.assets[1].status,'failed');
 assert.equal(dirs.has('models/wmo_17'),false);assert.equal(dirs.has('models/m2_17'),true);
});

test('exact source scale variants are deduplicated and validated',()=>{
 const jobs=modelJobs({version:1,assets:[item],placements:[{...item,scaleRaw:512},{...item,scaleRaw:512},{...item,scaleRaw:1024},{...item,scaleRaw:0}]});
 assert.equal(jobs.length,2);assert.equal(jobs[0].key,'M2:17:512');assert.equal(jobs[0].scale,48);
 assert.equal(jobs[1].key,'M2:17');assert.equal(jobs[1].scale,96);
 assert.equal(checkModelReport(jobs[0],{...report(jobs[0]),scale:48}),'generated');
 assert.throws(()=>checkModelReport(jobs[0],report(jobs[0])),/transform/);
});

test('native instance jobs deduplicate scale variants and keep canonical 96 cm export',()=>{
 const asset={type:'M2',fileDataID:17,sourceName:'tree.m2'};
 const inventory={version:1,assets:[asset],placements:[0,1,512,1024,1536,2048,65535].map(scaleRaw=>({...asset,scaleRaw}))};
 const jobs=modelJobs(inventory,'instance');
 assert.equal(jobs.length,1);
 assert.equal(jobs[0].key,'M2:17');
 assert.equal(jobs[0].scaleRaw,1024);
 assert.equal(jobs[0].scale,96);
 assert.equal(modelJobs(inventory).length,6);
 assert.equal(modelJobs({...inventory,placements:[{...asset,scaleRaw:1}]},'instance').length,0);
 assert.throws(()=>modelJobs(inventory,'unknown'),/Unknown/);
});

test('native mode reduces 1900 baked variants to 98 canonical conversion jobs',()=>{
 const assets=Array.from({length:98},(_,i)=>({type:'M2',fileDataID:i+1}));
 const placements=Array.from({length:1900},(_,i)=>({...assets[i%98],scaleRaw:512+Math.floor(i/98)}));
 const inventory={version:1,assets,placements};
 assert.equal(modelJobs(inventory).length,1900);
 assert.equal(modelJobs(inventory,'instance').length,98);
});
test('native mode exports one canonical asset and writes a v2 manifest',async()=>{
 const dirs=new Set(),data=new Map(),calls=[];
 const io={mkdir:async p=>{if(dirs.has(p))throw Error('exists');dirs.add(p);},readFile:async p=>{if(!data.has(p))throw Error('missing');return data.get(p);},lstat:async p=>({isFile:()=>data.has(p),size:1}),rm:async p=>{dirs.delete(p);for(const k of data.keys())if(k.startsWith(p+'/'))data.delete(k);}};
 const inventory={version:1,assets:[item],placements:[512,1024,1536].map(scaleRaw=>({...item,scaleRaw}))};
 const result=await exportMapModels(inventory,{io,join:(...a)=>a.join('/'),root:'models',objectScaling:'instance',hash:v=>'digest:'+v,convert:async(j,out)=>{
  calls.push([j.key,j.scale]);const stem=out.replace(/\.obj$/,'.metin2');
  data.set(stem+'.gr2','gr2');data.set(stem+'.amphycol','collision');data.set(stem+'.collision.json',JSON.stringify(report(j)));
 }});
 assert.deepEqual(calls,[['M2:17',96]]);
 assert.equal(result.version,2);assert.equal(result.objectScaling,'instance');assert.equal(result.converted,1);assert.equal(result.failed,0);
 assert.equal(result.assets[0].scaleRaw,1024);assert.equal(result.assets[0].amphycolSha256,'digest:collision');
});
