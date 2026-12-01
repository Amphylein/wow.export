const test=require('node:test');
const assert=require('node:assert/strict');
const {encodeColor}=require('../src/js/3D/exporters/Metin2FxColor');
const {m2Material,bindMaterials}=require('../src/js/3D/exporters/Metin2FxMaterials');
const track=(values,globalSeq=0)=>({timestamps:[[0,1000]],values:[values],globalSeq,interpolation:1});
function fixture(){return {globalLoops:[1000],animations:[{id:0,variationIndex:0,duration:2000}],materials:[{blendingMode:4,flags:1}],colors:[{color:track([[1,.5,0],[0,.5,1]]),alpha:track([0,16384],65535)}],textureWeights:[track([16384,32767])],transparencyLookup:[0]};}
const unit={materialIndex:0,colorIndex:0,textureWeightComboIndex:0};
test('preserves independent RGB, alpha and weight tracks',()=>{
 const r=encodeColor(fixture(),unit);
 assert.equal(r.timeline,'1 1000 1 2 0 1 0.5 0 1 1000 0 0.5 1 1 2000 1 2 0 0 1 1 1 1000 0.5 1 1 1 1000 1 2 0 0.5 1 1 1 1000 0.999969482421875 1 1 1');
 assert.deepEqual(r.warnings,[]);
});
test('invalid tracks reported; missing tracks do not invent effects',()=>{
 const m=fixture();m.colors[0].alpha.interpolation=2;
 assert.match(encodeColor(m,unit).warnings[0],/opacity/);
 assert.equal(encodeColor({},unit).timeline,'');
});
test('color opt-in splits materials without changing geometry or UV flag',()=>{
 const fx=m2Material(fixture(),unit),mesh={name:'flame',matName:'tex',triangles:[0,1,2],metin2Fx:fx};
 const materials=[{name:'tex',file:'tex.png'}];
 const obj={meshes:[mesh,{...mesh,name:'other',metin2Fx:{...fx,color:''}}]};
 const off=bindMaterials(obj,materials);
 assert.equal(off.report.animatedColor,0);assert.equal(off.materials.length,1);
 const on=bindMaterials(obj,materials,{animateColor:true});
 assert.equal(on.report.animatedColor,1);assert.equal(on.materials.length,2);
 assert.equal(on.obj.meshes[0].triangles,mesh.triangles);
 assert.equal(on.obj.meshes[0].matName===on.obj.meshes[1].matName,false);
 assert.equal(on.report.animatedUV,0);
});
