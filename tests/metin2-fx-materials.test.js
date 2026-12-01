const test=require('node:test');
const assert=require('node:assert/strict');
const {m2Material,wmoMaterial,bindMaterials}=require('../src/js/3D/exporters/Metin2FxMaterials');
test('M2 additive modes and render flags are canonicalized',()=>{
 assert.deepEqual(m2Material({materials:[{blendingMode:3,flags:0x15}]},{materialIndex:0}),{mode:10,flags:11,source:'M2'});
 assert.equal(m2Material({materials:[{blendingMode:4,flags:0}]},{materialIndex:0}).mode,3);
 assert.deepEqual(wmoMaterial({blendMode:3,flags:5}),{mode:3,flags:3,source:'WMO'});
});
test('same texture may have opaque and additive mesh bindings',()=>{
 const materials=[{name:'stone',file:'stone.png'}];
 const obj={meshes:[{name:'solid',matName:'stone'},{name:'fx',matName:'stone',metin2Fx:{mode:10,flags:3,source:'M2'}},{name:'fx2',matName:'stone',metin2Fx:{mode:10,flags:3,source:'M2'}}]};
 const r=bindMaterials(obj,materials);
 assert.equal(r.materials.length,2);
 assert.equal(r.obj.meshes[0].matName,'stone');
 assert.notEqual(r.obj.meshes[1].matName,'stone');
 assert.equal(r.obj.meshes[1].matName,r.obj.meshes[2].matName);
 assert.equal(r.materials[1].fxMode,10);assert.equal(r.materials[1].fxFlags,3);
 assert.deepEqual(r.report.meshCounts,{10:2});
 assert.equal(obj.meshes[1].matName,'stone');
});
