const test=require('node:test');
const assert=require('node:assert/strict');
const {readParticleDefinitions,particleSource}=require('../src/js/3D/loaders/M2ParticleDefinitions');
function fixture(){
 const bytes=new ArrayBuffer(2048),v=new DataView(bytes);
 const put=(o,n)=>v.setUint32(o,n,true),f=(o,n)=>v.setFloat32(o,n,true),s=(o,n)=>v.setUint16(o,n,true);
 const off=200;
 put(140,1);put(144,off);put(off,0xffffffff);put(off+4,0x100);f(off+8,1.25);f(off+12,-2);f(off+16,3);s(off+20,7);s(off+22,9);
 v.setUint8(off+40,4);v.setUint8(off+41,1);s(off+48,2);s(off+50,4);
 // emission rate: one animation, two keys
 const track=off+176;
 s(track,1);s(track+2,65535);put(track+4,1);put(track+8,800);put(track+12,1);put(track+16,808);
 put(800,2);put(804,816);put(808,2);put(812,824);put(816,0);put(820,1000);f(824,3);f(828,5);
 const col=off+260;put(col,2);put(col+4,832);put(col+8,2);put(col+12,836);s(832,0);s(834,65535);f(836,1);f(840,.5);f(844,0);f(848,0);f(852,.5);f(856,1);
 const d={offset:100,seek(o){this.offset=o;}};
 for(const [name,width,get] of [['UInt8',1,'getUint8'],['UInt16LE',2,'getUint16'],['UInt32LE',4,'getUint32'],['Int16LE',2,'getInt16'],['FloatLE',4,'getFloat32']])d['read'+name]=function(){const x=v[get](this.offset,true);this.offset+=width;return x;};
 return {d,v,m:{version:272,animations:[{flags:0x20}],textures:[{fileDataID:123}],globalLoops:[],metin2EmitterHeaders:{particles:1}}};
}
test('reads extended particle definitions and restores original cursor',()=>{
 const {d,m}=fixture(),r=readParticleDefinitions(d,0,2048,m);
 assert.equal(r.status,'decoded');assert.equal(d.offset,100);assert.equal(r.records.length,1);
 const p=r.records[0];assert.deepEqual(p.position,[1.25,-2,3]);assert.equal(p.bone,7);assert.equal(p.texturePacked,9);assert.equal(p.blend,4);assert.equal(p.columns,4);
 assert.deepEqual(p.tracks.rate.slots[0],{timestamps:[0,1000],values:[3,5]});
 assert.deepEqual(p.life.color,{timestamps:[0,65535],values:[[1,.5,0],[0,.5,1]]});
 m.metin2ParticleDefinitions=r;assert.deepEqual(particleSource(m).textureFileDataIDs,[123]);
});
test('malformed key offset is rejected without breaking static export',()=>{
 const {d,v,m}=fixture();v.setUint32(812,2047,true);
 const r=readParticleDefinitions(d,0,2048,m);
 assert.equal(r.status,'partial');assert.equal(r.records.length,0);assert.equal(r.errors.length,1);assert.equal(d.offset,100);
});
test('external animation references are retained, not read from MD21',()=>{
 const {d,v,m}=fixture();m.animations[0].flags=0;v.setUint32(812,999999,true);
 const r=readParticleDefinitions(d,0,2048,m);assert.equal(r.status,'decoded');assert.equal(r.records[0].tracks.rate.slots[0].external,true);
});
test('unknown version or truncated record never guesses layout',()=>{
 const {d,m}=fixture();assert.equal(readParticleDefinitions(d,0,600,m).status,'invalid-reference');m.version=264;
 assert.equal(readParticleDefinitions(d,0,2048,m).status,'unsupported-version');assert.equal(d.offset,100);
});
