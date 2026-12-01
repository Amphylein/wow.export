const test=require('node:test');
const assert=require('node:assert/strict');
const {ddsIdentity}=require('../src/js/3D/exporters/Metin2NativeAdapters');
const {bindMaterials}=require('../src/js/3D/exporters/Metin2FxMaterials');
test('DDS identity is content-based, not material order',()=>{const a=Buffer.from('stone'),b=Buffer.from('flame');assert.equal(ddsIdentity(a),ddsIdentity(Buffer.from('stone')));assert.notEqual(ddsIdentity(a),ddsIdentity(b));assert.match(ddsIdentity(a),/^m2tex_[a-f0-9]{64}\.dds$/);});
test('ambiguous source materials are rejected and UV is opt-in',()=>{const mesh={name:'flame',matName:'mat_1',metin2Fx:{mode:10,flags:1,uv:'1 0 0 0'}};const mat={name:'mat_1',file:'one.png'};assert.throws(()=>bindMaterials({meshes:[mesh]},[mat,{...mat,file:'two.png'}]),/Conflicting source material/);assert.equal(bindMaterials({meshes:[mesh]},[mat]).report.animatedUV,0);assert.equal(bindMaterials({meshes:[mesh]},[mat],{animateUV:true}).report.animatedUV,1);});
