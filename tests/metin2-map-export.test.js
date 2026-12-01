'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selection,textureSet,usedTextureIDs}=require('../src/js/3D/exporters/Metin2MapExport');
test('selection must be rectangular and deterministic',()=>{
 assert.deepEqual(selection([65,0,64,1,1]),[0,1,64,65]);
 assert.throws(()=>selection([0,65]),/rectangular/);
 assert.throws(()=>selection([4096]),/valid/);
});
test('native texture indices preserve actual versioned DDS names',()=>{
 const set=textureSet([{sourceFileDataID:17,gr2Texture:'d:/ymir work/terrain/wow/grass_17_v123.dds'},{sourceFileDataID:21,gr2Texture:'d:/ymir work/terrain/wow/dirt_21.dds'}]);
 assert.deepEqual(set.mapping,{17:1,21:2});
 assert.match(set.text,/TextureCount 2/);assert.match(set.text,/Start Texture001/);assert.match(set.text,/grass_17_v123\.dds/);assert.match(set.text,/End Texture002/);
 assert.throws(()=>textureSet([{sourceFileDataID:1,gr2Texture:'bad".dds'}]),/Invalid/);
});
test('collect referenced IDs only, deduplicate across chunks',()=>{
 const ids=new Set();
 usedTextureIDs({texChunks:Array.from({length:256},()=>({layers:[{textureId:1}]})),diffuseTextureFileDataIDs:[3,17]},ids);
 assert.deepEqual([...ids],[17]);
 assert.throws(()=>usedTextureIDs({texChunks:[],diffuseTextureFileDataIDs:[1]},ids),/Modern/);
});
