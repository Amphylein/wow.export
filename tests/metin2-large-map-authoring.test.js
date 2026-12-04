'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {makeGrid,nativeHeight,nativeTiles,paddingAttributes}=require('../src/js/3D/exporters/Metin2MapConvert');
const {planObjectPositions}=require('../src/js/3D/exporters/Metin2MapObjects');
const {buildPlacementRows,areaText}=require('../src/js/3D/exporters/Metin2MapNativeObjects');
const {requireModelImport}=require('../src/js/3D/exporters/Metin2MapCapabilities');

test('7x5 ADTs at scale 85 produce 13x9 sectors, seam-consistent terrain and absolute-Z native placements on the far edge',()=>{
 const all=[],h=new Array(145).fill(20),layers=[{id:7}];
 for(let y=0;y<80;y++)for(let x=0;x<112;x++)
  all.push({x:-x*100/3,y:-y*100/3,h,holesLow:0,flags:0,layers});
 const g=makeGrid(all,85);
 assert.deepEqual([g.countX,g.countY],[13,9]);
 const cap=requireModelImport([g.countX,g.countY],85,{objectScaling:'instance'},true);
 assert.equal(cap.sectors,117);assert.equal(cap.joltSizeSupported,false);
 const last=nativeHeight(g,12,8,.5),left=nativeHeight(g,11,8,.5),above=nativeHeight(g,12,7,.5);
 const height=(b,x,y)=>new DataView(b.buffer).getUint16(((y+1)*131+x+1)*2,true);
 for(let i=-1;i<=129;i++){
  for(let j=127;j<=129;j++){
   assert.equal(height(left,j,i),height(last,j-128,i));
   assert.equal(height(above,i,j),height(last,i,j-128));
  }
 }
 assert.equal(height(last,128,128),2000);
 const tile=nativeTiles(g,12,8,{7:1});assert.equal(tile.length,258*258);assert.ok(tile.every(v=>v===1));
 const attr=paddingAttributes(new Uint8Array(6+65536),g,12,8);
 assert.equal(attr[6],0);assert.equal(attr.at(-1),1);
 const origin=51200/3,px=310000,py=220000;
 const inventory={version:1,unresolved:[],conflicts:[],placements:[
  {type:'M2',fileDataID:17,uniqueId:1,scaleRaw:1024,position:[origin+px/85,30,origin+py/85],rotation:[0,90,0]},
  {type:'M2',fileDataID:17,uniqueId:2,scaleRaw:1024,position:[origin+(g.extentCm[0]+100)/85,30,origin+py/85],rotation:[0,90,0]}
 ]};
 const plan=planObjectPositions(inventory,{sourceOrigin:[g.maxX,g.maxY],verticalOrigin:g.minH,mapSize:[13,9],cmPerWowUnit:85,sourceExtentCm:g.extentCm});
 const result=buildPlacementRows(plan,new Map([['M2:17',{crc:1234}]]),'instance');
 assert.equal(result.placed.length,1);assert.equal(result.skipped.length,1);
 const rows=result.rows.get('012008');assert.equal(rows.length,1);
 assert.deepEqual(rows[0].position,[310000,-220000,1850]);
 assert.equal(rows[0].scale,Math.fround(85/96));assert.match(areaText(rows),/ObjectScaleVersion 1/);
});
