'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {opaqueBC3,replaceTerrainPaths}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
const {sourceIdentity}=require('../src/js/3D/exporters/Metin2TextureStore');
test('all BC3 mip alpha blocks become opaque without altering header or RGB',()=>{
 const data=Buffer.alloc(224,37);data.write('DDS ');data.writeUInt32LE(124,4);data.writeUInt32LE(8,12);data.writeUInt32LE(4,16);data.writeUInt32LE(4,28);data.writeUInt32LE(32,76);data.write('DXT5',84);
 // 8x4, 4x2, 2x1, 1x1: 5 blocks, 80 bytes.
 const input=data.subarray(0,208),copy=Buffer.from(input),out=opaqueBC3(input);
 assert.deepEqual(input,copy);assert.deepEqual(out.subarray(0,128),input.subarray(0,128));
 for(let i=128;i<out.length;i+=16){
  assert.deepEqual([...out.subarray(i,i+8)],[255,255,0,0,0,0,0,0]);
  assert.deepEqual(out.subarray(i+8,i+16),input.subarray(i+8,i+16));
 }
 assert.deepEqual(opaqueBC3(out),out);
 assert.throws(()=>opaqueBC3(input.subarray(0,207)),/payload/);
});
test('terrain and model DDS source identity are separate',()=>{
 const material={sourceFileDataID:17,sourceTexturePath:'world/grass.blp'};
 const normal=sourceIdentity(material,'grass.png','BC3_UNORM','abc');
 const terrain=sourceIdentity({...material,terrainOpaque:true},'grass.png','BC3_UNORM','abc');
 assert.notEqual(normal.base,terrain.base);assert.notEqual(normal.identity,terrain.identity);
 assert.equal(normal.base,'grass_17');assert.equal(terrain.base,'grass_17_terrain_opaque');
});
test('repair retains TextureSet indices, UV and splat fields',()=>{
 const prefix='d:/ymir work/assets/wow',entry={sourceFileDataID:17,file:'grass_17.dds'};
 const text=['TextureSet','TextureCount 1','Start Texture001','    "'+prefix+'/grass_17.dds"','    8.0','    4.0','    0','    0','    1','    0','    0','End Texture001',''].join('\r\n');
 const next=replaceTerrainPaths(text,[entry],{17:1},prefix,new Map([['grass_17.dds','opaque.dds']]));
 assert.equal(next,text.replace('grass_17.dds','opaque.dds'));
 assert.throws(()=>replaceTerrainPaths(text.replace('grass_17.dds','edited.dds'),[entry],{17:1},prefix,new Map([['grass_17.dds','opaque.dds']])),/path\/index/);
});
