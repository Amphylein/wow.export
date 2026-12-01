const test=require('node:test');
const assert=require('node:assert/strict');
const {makeRig}=require('../src/js/3D/exporters/Metin2Rig');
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
