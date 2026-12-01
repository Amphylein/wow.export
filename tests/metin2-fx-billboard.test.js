const test=require('node:test');
const assert=require('node:assert/strict');
const {tagBillboards,expandBillboards}=require('../src/js/3D/exporters/Metin2FxBillboard');
const fixture=()=>({vertices:[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1],uv:[0,1,1,1,1,0,0,0,0,1,1,1,1,0],bones:[{flags:8,pivot:[.5,.5,0]},{flags:0,pivot:[0,0,0]}],boneIndices:Array.from({length:28},(_,i)=>i>=16&&i%4===0?1:0),boneWeights:Array.from({length:28},(_,i)=>i%4===0?255:0)});
const mesh={name:'quad',triangles:[0,1,2,0,2,3,4,5,6],vertexOffset:30,matName:'tex',metin2Fx:{mode:10,flags:1}};
test('split only rigid spherical billboard triangles; preserve every triangle',()=>{
 const tagged=tagBillboards(fixture(),mesh);
 assert.deepEqual(tagged.metin2BillboardParts.rest,[4,5,6]);
 assert.deepEqual(tagged.metin2BillboardParts.parts[0].triangles,[0,1,2,0,2,3]);
 const obj={meshes:[tagged]};
 const r=expandBillboards(obj,{point:(x,y,z)=>[x*90,y*90,z*90],normal:(...v)=>v});
 assert.equal(r.count,1);assert.equal(r.obj.meshes[1].vertexOffset,30);
 assert.equal(r.obj.meshes[1].metin2Fx.billboard,'1 45 45 0 1 0 0 0 1 0');
 assert.equal(r.obj.meshes.flatMap(m=>m.triangles).length,mesh.triangles.length);
});
test('reject cylindrical, mixed-weight and nonplanar billboards',()=>{
 const m=fixture();m.bones[0].flags=16;assert.equal(tagBillboards(m,mesh),mesh);
 const n=fixture();n.vertices[11]=.5;assert.equal(tagBillboards(n,mesh),mesh);
 const p=fixture();p.boneWeights[0]=128;p.boneWeights[1]=127;p.boneIndices[1]=1;assert.equal(tagBillboards(p,mesh),mesh);
});
test('doodad pivot and directions use different transforms',()=>{
 const r=tagBillboards(fixture(),mesh,{point:(x,y,z)=>[x+20,y+30,z+40],normal:(...v)=>v});
 assert.deepEqual(r.metin2BillboardParts.parts[0].frame.pivot,[20.5,30.5,40]);
});
