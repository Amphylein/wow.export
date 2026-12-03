'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourcePlacements,buildObjectInventory,planObjectPositions}=require('../src/js/3D/exporters/Metin2MapObjects');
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

test('position plan shares terrain origin and scale and preserves out-of-map objects',()=>{
 const base=51200/3,origin=[base-1000,base-2000];
 const make=(uniqueId,dx,dy,z)=>({...m2,uniqueId,position:[1000+dx,z,2000+dy]});
 const part=sourcePlacements({models:[make(1,0,0,20),make(2,300,100,30),make(3,-1,0,20),make(4,0,600,20)]},listfile,'a');
 const plan=planObjectPositions(buildObjectInventory([part]),{sourceOrigin:origin,verticalOrigin:10,mapSize:[2,2]});
 assert.equal(plan.readyForNativePlacement,false);
 assert.deepEqual(plan.positions[0].mapLocalCm,[0,0,1960]);
 assert.deepEqual(plan.positions[1].mapLocalCm,[28800,9600,2920]);
 assert.deepEqual(plan.positions[1].sector,[1,0]);
 assert.equal(plan.outside.length,2);
});
test('position plan uses water-adjusted vertical origin and blocks conflicting instances',()=>{
 const p={...m2,position:[1000,20,2000]},base=51200/3;
 const a=sourcePlacements({models:[p]},listfile,'a'),b=sourcePlacements({models:[{...p,scale:512}]},listfile,'b');
 const meta={sourceOrigin:[base-1000,base-2000],verticalOrigin:-10,mapSize:[2,2]};
 const inv=buildObjectInventory([a,b]);
 const plan=planObjectPositions(inv,meta);
 assert.equal(plan.positions.length,0);assert.equal(plan.blocked.length,1);
 assert.equal(plan.blocked[0].mapLocalCm[2],3880);
 assert.throws(()=>planObjectPositions(inv,{...meta,cmPerWowUnit:100}),/Invalid terrain origin/);
});

test('scaled position plans require actual source extent, never use padding for placements',()=>{
 const base=51200/3,origin=[base-1000,base-2000];
 const part=sourcePlacements({models:[{...m2,position:[1100,25,2100]},{...m2,uniqueId:2,position:[1550,25,2100]}]},listfile,'a');
 const inv=buildObjectInventory([part]);
 for(const cm of [80,85,90,96,100]){
  const extent=16*100*cm/3,mapSize=[Math.ceil(extent/25600),Math.ceil(extent/25600)];
  const p=planObjectPositions(inv,{sourceOrigin:origin,verticalOrigin:20,mapSize,cmPerWowUnit:cm,sourceExtentCm:[extent,extent]});
  assert.deepEqual(p.positions[0].mapLocalCm,[100*cm,100*cm,1000+5*cm]);assert.equal(p.outside.length,1);
 }
});
