const test=require('node:test');
const assert=require('node:assert/strict');
const {collectParticles,encodeParticles}=require('../src/js/3D/exporters/Metin2FxParticles');
const track=v=>({globalSeq:65535,slots:[{values:[v],timestamps:[0]}]});
const curve=(...v)=>({timestamps:v.length===1?[0]:[0,65535],values:v});
const t={scale:90,point:(x,y,z)=>[x*90,-z*90,y*90],normal:(x,y,z)=>[x,-z,y]};
function fixture(){
 const r={index:0,position:[1,2,3],emitterType:1,texturePacked:0,geometryModel:'',childEmitterModel:'',colorIndex:0,flags:0x20000,tailLength:1,twinkleSpeed:0,wind:[0,0,0],inheritVelocityScale:0,blend:2,rows:1,columns:2,lifespanVariation:0,rateVariation:0,drag:0,baseSpin:0,baseSpinVariation:0,spinSpeed:0,spinSpeedVariation:0,scaleVariation:[0,0],tracks:Object.fromEntries(Object.entries({rate:10,lifespan:1,speed:2,speedVariation:0,areaWidth:0,areaLength:0,verticalRange:0,horizontalRange:0,gravity:1,zSource:0,enabled:1}).map(([k,v])=>[k,track(v)])),life:{color:curve([255,128,0],[0,0,0]),alphaRaw:curve(32767,0),scale:curve([.5,.25]),headCellRaw:curve(0,1)}};
 return {type:'M2',fileDataID:42,sourceParticles:{status:'decoded',textureFileDataIDs:[123],records:[r],errors:[],animations:[{id:0,variationIndex:0}]}};
}
const materials=[{name:'mat_123',file:'source.png',gr2Texture:'d:/ymir work/assets/particle.dds'}];
test('original particle texture dependency and transformed source parameters',()=>{
 const res=collectParticles(fixture(),materials,t);
 assert.equal(res.report.embedded,1);assert.deepEqual(res.report.skipped,[]);
 assert.equal(res.extra[0],materials[0]);
 assert.deepEqual(res.records[0].params.slice(0,12),[90,180,270,1,0,0,0,1,0,0,0,1]);
 assert.equal(res.records[0].params.length,34);assert.equal(res.records[0].params[16],180);
 assert.equal(res.records[0].curves[2],1);assert.equal(res.records[0].curves[3],128/255);
 assert.match(encodeParticles(res.records,materials),/^2 1 1 "d:\/ymir work\/assets\/particle.dds" /);
});
test('WMO placement transforms particle origin and size exactly once',()=>{
 const src=fixture().sourceParticles;
 const m={type:'WMO',sourceParticleModels:{42:src},doodadInstances:[{fileDataID:42,instanceIndex:8,position:[10,20,30],rotation:[0,0,0,1],scale:2}]};
 const result=collectParticles(m,[{...materials[0],name:'doodad_42_mat_123'}],t);
 assert.equal(result.records.length,1);assert.deepEqual(result.records[0].params.slice(0,3),[1080,2160,3240]);
 assert.equal(result.records[0].params[16],360);
});
test('reject unsupported flags and varying rate explicitly rather than fake particle',()=>{
 const f=fixture();f.sourceParticles.records[0].flags|=0x80000000;
 assert.match(collectParticles(f,materials,t).report.skipped[0].reason,/flags/);
 const g=fixture();g.sourceParticles.records[0].tracks.rate.slots[0].values=[10,20];
 assert.match(collectParticles(g,materials,t).report.skipped[0].reason,/Animated rate/);
 assert.equal(collectParticles(fixture(),[],t).report.embedded,0);
});

test('real M2 lifetime endpoints, duplicate cells, float RGB overshoot and multi-texture layers',()=>{
 const f=fixture(),r=f.sourceParticles.records[0];
 f.sourceParticles.textureFileDataIDs=[123,124,125];
 r.flags=0x70820031;r.texturePacked=2080;r.multiTexScaleRaw=[32,32];r.multiTexScrollRaw=Array(8).fill(0);
 r.twinkleSpeed=.1;r.twinklePercent=1;r.twinkleScale=[.3,.3];r.rows=4;r.columns=4;r.tracks.zSource=track(255);r.tracks.gravity=track(0);
 r.life.color={timestamps:[0,16384,32767],values:[[160,160,160],[245,129,76],[255.000015,234,177]]};
 r.life.headCellRaw={timestamps:[0,16384,16384,32767],values:[0,7,8,16]};
 const mats=[...materials,{name:'mat_124',gr2Texture:'d:/ymir work/assets/layer1.dds'},{name:'mat_125',gr2Texture:'d:/ymir work/assets/layer2.dds'}];
 const result=collectParticles(f,mats,t);
 assert.equal(JSON.stringify(result.report.skipped),'[]');assert.equal(result.report.embedded,1);assert.equal(result.report.multiTexture,1);assert.equal(result.extra.length,3);
 assert.deepEqual(result.records[0].extended,[1,.1,1,.3,.3,22950,1,1]);
 assert.deepEqual(result.records[0].curves.slice(-7),[3,0,0,32769,8,65535,16]);
 assert.match(encodeParticles(result.records,mats),/^2 1 3 "d:\/ymir work\/assets\/particle.dds"/);
});
test('spherical emitter and source twinkle are retained',()=>{
 const f=fixture(),r=f.sourceParticles.records[0];
 r.emitterType=2;r.flags=0x20210;r.twinkleSpeed=10;r.twinklePercent=1;r.twinkleScale=[1,1];
 assert.equal(collectParticles(f,materials,t).report.spherical,1);
});
