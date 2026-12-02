'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selection,textureSet,usedTextureIDs,nativeUVScale,textureScalePlan}=require('../src/js/3D/exporters/Metin2MapExport');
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

const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {exportTerrainBundle}=require('../src/js/3D/exporters/Metin2MapExport');
function fixture(outputRoot){
 const reads=[];
 const fake=id=>({id,writeToFile:dest=>fs.writeFile(dest,String(id))});
 return {reads,options:{
  tiles:[0,1],mapDir:'Kalimdor',outputRoot,config:{metin2TexturePrefix:'d:/ymir work/terrain/wow'},
  casc:{getFileByName:async()=>fake(100),getFile:async id=>{reads.push(id);return fake(id);}},
  listfile:{getByFilename:()=>0,getByID:id=>'world/terrain/grass_'+id+'.blp'},
  WDTLoader:class{async load(){this.entries=[{rootADT:101,tex0ADT:102},{rootADT:103,tex0ADT:104}];}},
  ADTLoader:class{loadTex(){this.texChunks=Array.from({length:256},()=>({layers:[{textureId:0}]}));this.diffuseTextureFileDataIDs=[123];}},
  BLPFile:class{async saveToPNG(file,mask){assert.equal(mask,0b0111);await fs.writeFile(file,'png');}},
  prepare:async(materials,dir,stem,work,config)=>{
   assert.equal(materials.length,1);assert.equal(materials[0].terrainOpaque,true);assert.equal(config.metin2DDSFormat,'BC3_UNORM');assert.equal(config.metin2WriteDDS,true);
   const name='grass_123.dds';await fs.writeFile(path.join(work,name),'fake-dds');
   return {materials:[{...materials[0],gr2Texture:config.metin2TexturePrefix+'/'+name}],files:[name],details:[],roots:[],entries:[]};
  },
  mirror:async()=>({enabled:false}),publish:async()=>{}
 }};
}
test('bundle orchestration extracts each referenced BLP only once and writes native set',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-test-'));
 try{
  const {options,reads}=fixture(root),result=await exportTerrainBundle(options);
  assert.equal(result.textureCount,1);assert.deepEqual(reads,[101,102,103,104,123]);
  const names=await fs.readdir(result.directory);assert.deepEqual(names.sort(),['dds','raw','terrain-bundle.json','texture-map.json','textureset']);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(result.directory,'texture-map.json'),'utf8')),{123:1});
  assert.equal((await fs.readdir(path.join(result.directory,'dds')))[0],'grass_123.dds');
  assert.equal((await fs.readdir(path.join(result.directory,'raw'))).length,5);
  const setName=result.textureSet.split('\\')[1];
  assert.match(await fs.readFile(path.join(result.directory,'textureset',setName),'utf8'),/grass_123\.dds/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('failed conversion leaves no partial bundle',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-terrain-test-'));
 try{
  const {options}=fixture(root);options.prepare=async()=>{throw Error('texconv failed');};
  await assert.rejects(exportTerrainBundle(options),/texconv failed/);
  assert.deepEqual(await fs.readdir(root),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('native UV frequency matches WoW preview and reports per-ID conflicts',()=>{
 assert.equal(nativeUVScale(),8);
 assert.equal(nativeUVScale(0x10),4);
 assert.equal(nativeUVScale(0x30),1);
 assert.equal(nativeUVScale(0xf0),8/32768);
 assert.throws(()=>nativeUVScale(-1),/Invalid/);
 const counts=new Map(),ids=new Set();
 const adt={texChunks:Array.from({length:256},()=>({layers:[{textureId:0}]})),diffuseTextureFileDataIDs:[17],texParams:[{flags:0x10}]};
 usedTextureIDs(adt,ids,counts);
 usedTextureIDs({...adt,texParams:[{flags:0x30}]},ids,counts);
 usedTextureIDs(adt,ids,counts);
 const p=textureScalePlan(counts);
 assert.equal(p.scales.get(17),4);
 assert.deepEqual(p.conflicts,[{sourceFileDataID:17,chosen:4,observed:[{scale:4,count:512},{scale:1,count:256}]}]);
 const result=textureSet([{sourceFileDataID:17,gr2Texture:'d:/ymir work/terrain/wow/grass_17.dds'}],p.scales);
 assert.match(result.text,/4\.000000000\r?\n    4\.000000000/);
 const tie=new Map();tie.set(17,new Map([[8,1],[4,1]]));
 assert.equal(textureScalePlan(tie).scales.get(17),4);
});
