'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path').win32;
const {mapCreatorArgs,waterSummary,runMapWorker}=require('../src/js/3D/exporters/Metin2MapCreator');
const form={bundle:'C:/some bundle',mapParent:'D:/ymir work',mapName:'metin2_map_test',textureSets:'D:/ymir work/textureset',dds:'D:/ymir work/terrain/wow',environmentDir:'D:/ymir work/environment',environment:'c1.msenv',waterTypes:'2, 5,2'};
test('map creator builds argument arrays without shell quoting',()=>{
 assert.deepEqual(mapCreatorArgs(form,true,path),['--inspect','--bundle',form.bundle,'--water-types','2,5']);
 const a=mapCreatorArgs(form,false,path);
 assert.equal(a[a.indexOf('--out')+1],path.join(form.mapParent,form.mapName));
 assert.equal(a[a.indexOf('--dds-dir')+1],form.dds);
 assert.throws(()=>mapCreatorArgs({...form,mapName:'../bad'},false,path),/Map name/);
 assert.throws(()=>mapCreatorArgs({...form,waterTypes:'2;5'},true,path),/Water IDs/);
});
test('summarize liquid layer eligibility across tiles',()=>{
 const l={flat:8,nonFlat:2,empty:0,invalidDimensions:0};
 assert.deepEqual(waterSummary({liquidSummary:[{byType:{5:l}},{byType:{2:{...l,flat:93},5:{...l,flat:19}}}]}),[{id:2,flat:93,nonFlat:2,invalidDimensions:0,empty:0},{id:5,flat:27,nonFlat:4,invalidDimensions:0,empty:0}]);
});
test('worker progress and success are delivered; failure rejects',async()=>{
 class FakeWorker{
  constructor(filename,options){this.handlers={};this.args=options.workerData.args;Promise.resolve().then(()=>{this.handlers.message({type:'progress',label:'writing',value:1,max:1});this.handlers.message(this.args[0]==='fail'?{type:'error',message:'bad bundle'}:{type:'result',result:{output:'done'}});this.handlers.exit(0);});}
  on(name,fn){this.handlers[name]=fn;}
 }
 const progress=[];assert.deepEqual(await runMapWorker(FakeWorker,'worker',['ok'],p=>progress.push(p.value)),{output:'done'});assert.deepEqual(progress,[1]);
 await assert.rejects(runMapWorker(FakeWorker,'worker',['fail']),/bad bundle/);
});

test('optional environment omits both arguments and native install requires explicit folders',()=>{
 const args=mapCreatorArgs({...form,environment:'',environmentDir:''},false,path);
 assert.equal(args.includes('--environment'),false);assert.equal(args.includes('--environment-dir'),false);
 assert.throws(()=>mapCreatorArgs({...form,environment:'bad.txt'},false,path),/msenv/);
 assert.throws(()=>mapCreatorArgs({...form,installModels:true,ymirRoot:'D:/ymir work',propertyDir:''},false,path),/Property/);
 const n=mapCreatorArgs({...form,environment:'',installModels:true,ymirRoot:'D:/ymir work',propertyDir:'C:/WorldEditor/Property'},false,path);
 assert.equal(n[n.indexOf('--property-dir')+1],'C:/WorldEditor/Property');
});

test('world scale is passed to inspect and creation, invalid values rejected',()=>{
 const args=mapCreatorArgs({...form,worldScale:85},true,path);assert.deepEqual(args.slice(0,5),['--inspect','--bundle',form.bundle,'--world-scale','85']);
 assert.ok(mapCreatorArgs({...form,worldScale:80},false,path).includes('80'));
 assert.throws(()=>mapCreatorArgs({...form,worldScale:0},true,path),/World scale/);
});

test('large authoring acknowledgement is explicit and only sent with models',()=>{
 const f={...form,installModels:true,largeMapAuthoring:true,worldScale:85,ymirRoot:'D:/ymir work',propertyDir:'C:/WorldEditor/Property'};
 const args=mapCreatorArgs(f,false,path);
 assert.equal(args[args.indexOf('--large-map-authoring')+1],'yes');
 assert.ok(!mapCreatorArgs(f,true,path).includes('--large-map-authoring'));
 assert.ok(!mapCreatorArgs({...f,installModels:false},false,path).includes('--large-map-authoring'));
});
