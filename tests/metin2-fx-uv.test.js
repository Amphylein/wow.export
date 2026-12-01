const test=require('node:test');
const assert=require('node:assert/strict');
const {encodeUV}=require('../src/js/3D/exporters/Metin2FxUV');
test('UV tracks preserve independent global and idle loops',()=>{
 const m={textureTransformsLookup:[0],globalLoops:[1000],animations:[{id:0,variationIndex:0,duration:2000}],textureTransforms:[{
 translation:{globalSeq:0,interpolation:1,timestamps:[[0,1000]],values:[[[0,0,0],[1,0,0]]]},
 rotation:{globalSeq:65535,interpolation:0,timestamps:[[0]],values:[[[0,0,0,1]]]}
 }]};
 const r=encodeUV(m,{textureTransformComboIndex:0});
 assert.equal(r.timeline,'1 1000 1 2 0 0 0 0 0 1000 1 0 0 0 2000 0 1 0 0 0 0 1 0 0 0');
 assert.equal(r.warnings.length,0);
 m.textureTransforms[0].translation.interpolation=2;
 assert.equal(encodeUV(m,{textureTransformComboIndex:0}).warnings.length,1);
});
