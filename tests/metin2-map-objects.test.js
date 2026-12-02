'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourcePlacements,buildObjectInventory}=require('../src/js/3D/exporters/Metin2MapObjects');
const listfile={getByID:id=>'world/'+id+'.m2',getByFilename:name=>name==='tree.m2'?10:0};
const m2={mmidEntry:10,uniqueId:1,position:[1,2,3],rotation:[4,5,6],scale:1024,flags:64};
const wmo={mwidEntry:20,uniqueId:2,position:[10,20,30],rotation:[0,90,0],scale:0,flags:128,doodadSet:3,nameSet:0,lowerBounds:[0,0,0],upperBounds:[1,2,3]};
test('retain source transforms and WMO set metadata without native placement',()=>{
 const part=sourcePlacements({models:[m2],worldModels:[wmo],doodadSets:[1,3]},listfile,'a');
 const inv=buildObjectInventory([part]);
 assert.equal(inv.readyForNativePlacement,false);assert.equal(inv.assets.length,2);
 assert.deepEqual(inv.placements[0].position,[1,2,3]);assert.equal(inv.placements[0].scaleRaw,1024);
 assert.deepEqual(inv.placements[1].adtDoodadSets,[1,3]);assert.equal(inv.placements[1].scaleRaw,0);
});
test('deduplicate instances across tiles but retain distinct placements and flag conflicts',()=>{
 const a=sourcePlacements({models:[m2]},listfile,'a');
 const b=sourcePlacements({models:[m2,{...m2,uniqueId:3},{...m2,position:[9,2,3]}]},listfile,'b');
 const inv=buildObjectInventory([a,b]);
 assert.equal(inv.assets[0].placementCount,2);assert.equal(inv.placements.length,2);
 assert.deepEqual(inv.placements[0].tiles,['a','b']);assert.equal(inv.conflicts.length,1);
});
test('resolve name tables and report missing source IDs without silent substitution',()=>{
 const part=sourcePlacements({m2Names:{12:'tree.m2',20:'missing.m2'},m2Offsets:[12,20],models:[{...m2,mmidEntry:0},{...m2,mmidEntry:1,uniqueId:4}]},listfile,'a');
 assert.equal(part.placements[0].fileDataID,10);assert.equal(part.unresolved.length,1);
 assert.throws(()=>sourcePlacements({models:[{...m2,position:[NaN,0,0]}]},listfile,'a'),/Invalid object transform/);
});
