const test=require('node:test');
const assert=require('node:assert/strict');
const {makeRig,resolveSlot,loadRigAnimations}=require('../src/js/3D/exporters/Metin2Rig');
const track=(values,timestamps=[0,1000])=>({interpolation:1,globalSeq:65535,timestamps:[timestamps],values:[values]});
function fixture(){return {bones:[{parentBone:-1,pivot:[0,0,0]},{parentBone:0,pivot:[1,2,3],translation:track([[0,0,0],[0,2,0]]),rotation:track([[0,0,0,1],[0,0,1,0]])}],boneWeights:[255,0,0,0,128,127,0,0,255,0,0,0],boneIndices:[0,0,0,0,0,1,0,0,1,0,0,0],animations:[{id:0,variationIndex:0,duration:1000,flags:0x20}]};}
const t={scale:90,point:(x,y,z)=>[x*90-10,-z*90-20,y*90-30],normal:(x,y,z)=>[x,-z,y]};
test('native rig compact vertices, original weights, pivots, translation and rotation',()=>{
 const r=makeRig(fixture(),[2,0,1,2],t),lines=r.text.trim().split('\n');
 assert.equal(lines[1],'2 3 1');
 assert.equal(lines[2],'0 -10 -20 -30');assert.equal(lines[3],'1 80 -290 150');
 assert.equal(lines[4],'255 0 0 0 1 0 0 0');assert.equal(lines[5],'128 127 0 0 1 2 0 0');
 assert.equal(lines[6],'255 0 0 0 2 0 0 0');
 const key=lines.at(-1).split(' ').map(Number);assert.deepEqual(key.slice(0,8),[1,90,-270,360,0,-1,0,0]);assert.equal(r.report.animationCount,1);
});
test('reject invalid weights, hierarchy and skinned billboards',()=>{
 for(const patch of [m=>m.boneWeights[0]=1,m=>m.bones[0].parentBone=1,m=>m.bones[0].flags=8]){const m=fixture();patch(m);assert.throws(()=>makeRig(m,[0,1,2],t));}
});
test('unsupported clips reported instead of silently converted',()=>{
 const m=fixture();m.animations.push({id:1,variationIndex:0,duration:1000,flags:0});
 const r=makeRig(m,[0,1,2],t);assert.equal(r.report.skipped[0].name,'M2_1_0');
 m.animations[0].flags=0;assert.throws(()=>makeRig(m,[0,1,2],t),/No supported/);
});

test('valid aliases use source slots and cycles are rejected',()=>{
 const m=fixture();m.animations.push({id:1,variationIndex:0,duration:1000,flags:0x40,aliasNext:0});
 assert.equal(resolveSlot(m,1),0);assert.equal(makeRig(m,[0,1,2],t).report.animationCount,2);
 m.animations[1].aliasNext=1;assert.throws(()=>resolveSlot(m,1),/alias chain/);
 assert.equal(makeRig(m,[0,1,2],t).report.animationCount,1);
});
test('loaded external slots require the actual source counts',()=>{
 const m=fixture();m.animations[0].flags=0;m.animFiles=new Map([[0,{}]]);
 const tr=m.bones[1].translation;tr.timestampOffsets=[{count:2}];tr.valueOffsets=[{count:2}];
 assert.equal(makeRig(m,[0,1,2],t).report.animationCount,1);
 tr.values[0]=[];assert.throws(()=>makeRig(m,[0,1,2],t),/Unloaded source track offsets/);
});
test('external loader called once per original slot, reports failure',async()=>{
 const m=fixture();m.animations[0].flags=0;m.animations.push({id:1,variationIndex:0,duration:1000,flags:0x40,aliasNext:0});
 const calls=[];m.loadAnimsForIndex=async i=>{calls.push(i);return false;};
 await loadRigAnimations(m);assert.deepEqual(calls,[0]);assert.equal(m.metin2RigFailedExternal.has(0),true);
});

test('ambient global tracks export a common-period loop, independent of ordinary slots',()=>{
 const m=fixture();m.animations=[];m.globalLoops=[1000,1500];
 m.bones[1].rotation=undefined;
 m.bones[1].translation=track([[0,0,0],[0,2,0]]);m.bones[1].translation.globalSeq=0;
 m.bones[0].translation=track([[0,0,0],[0,0,2]],[0,1500]);m.bones[0].translation.globalSeq=1;
 const r=makeRig(m,[0,1,2],t);assert.deepEqual(r.report.clips,[{name:'M2_-1_0',duration:3}]);
 const lines=r.text.trim().split('\n');assert.equal(lines.filter(x=>x.startsWith('1 ')).length>=2,true);
 assert.equal(lines.at(-1).split(' ')[0],'3');
});
test('step bone tracks retain the pre-transition key and reject unsupported spline tracks',()=>{
 const m=fixture();m.bones[1].rotation=undefined;m.bones[1].translation.interpolation=0;
 const r=makeRig(m,[0,1,2],t),lines=r.text.trim().split('\n');
 assert.equal(lines.at(-2).split(' ')[0],'0.999');
 assert.equal(Number(lines.at(-2).split(' ')[3]),180);assert.equal(Number(lines.at(-1).split(' ')[3]),360);
 m.bones[1].translation.interpolation=2;assert.throws(()=>makeRig(m,[0,1,2],t),/Spline/);
});
