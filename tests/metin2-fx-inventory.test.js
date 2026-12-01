const test=require('node:test');
const assert=require('node:assert/strict');
const {readEmitterHeaders,summarizeM2Fx}=require('../src/js/3D/loaders/M2FxInventory');
function mock(words,offset=100){
 return {offset,move(n){this.offset+=n;},seek(n){this.offset=n;},readUInt32LE(){const v=words[(this.offset-132)/4];if(v===undefined)throw Error('out of range');this.offset+=4;return v;}};
}
test('emitter inventory reads header only and restores cursor',()=>{
 const data=mock([2,180,4,200]);
 assert.deepEqual(readEmitterHeaders(data,0,500),{status:'header-only',ribbons:2,particles:4});
 assert.equal(data.offset,100);
});
test('short and invalid header are not reported as zero emitters',()=>{
 const data=mock([0,0,4,499]);
 assert.deepEqual(readEmitterHeaders(data,0,130),{status:'unavailable',ribbons:null,particles:null});
 assert.deepEqual(readEmitterHeaders(data,0,500),{status:'invalid-reference',ribbons:0,particles:null});
 assert.equal(data.offset,100);
});
test('only original billboard flags are reported',()=>{
 const s=summarizeM2Fx({version:274,bones:[{flags:0x100},{flags:0x108,parentBone:0},{flags:0x20,parentBone:1}],animations:[{}]});
 assert.deepEqual(s.billboardBones,[{boneIndex:1,flags:8,parentBone:0},{boneIndex:2,flags:32,parentBone:1}]);
 assert.equal(s.runtimeSupport,'material-only');
});

test('truncated reader is non-fatal and cursor is restored',()=>{
 const data=mock([2]);
 assert.deepEqual(readEmitterHeaders(data,0,500),{status:'unavailable',ribbons:null,particles:null});
 assert.equal(data.offset,100);
});
