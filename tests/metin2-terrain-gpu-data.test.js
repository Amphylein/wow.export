'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {encodeTexture,encodeSectorMaterial,TILE_BYTES,MASK_W,TINT_W,MASK_BYTES,TINT_BYTES,HEADER}=require('../src/js/3D/exporters/Metin2TerrainGpuData');
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
test('WTX1 keeps original RGBA level 0 and generates a full independent-channel mip chain',()=>{
 const pixels=Uint8Array.from([10,20,30,0,20,40,60,64,30,60,90,128,40,80,120,255]);
 const b=encodeTexture({width:2,height:2,data:pixels}),v=view(b);
 assert.equal(String.fromCharCode(...b.slice(0,4)),'WTX1');assert.equal(v.getUint16(6,true),2);
 assert.equal(v.getUint32(8,true),2);assert.deepEqual([...b.slice(20,36)],[...pixels]);
 assert.deepEqual([...b.slice(36)],[25,50,75,112]);
 const odd=encodeTexture({width:3,height:1,data:Uint8Array.from([0,0,0,0,30,30,30,30,60,60,60,60])});
 assert.deepEqual([...odd.slice(-4)],[30,30,30,30]);
 assert.throws(()=>encodeTexture({width:0,height:1,data:[]}),/dimensions/);
});
function fixture(){
 const grid=new Map(),colors=new Uint8Array(580);colors.set([11,22,33,44],0);colors.set([55,66,77,88],9*4);
 const alpha=new Uint8Array(4096);alpha[0]=23;alpha[63]=45;alpha[64]=67;
 const base={id:7,uvScale:8,heightScale:1,heightOffset:.5},top={id:8,heightFileDataID:9,uvScale:4,heightScale:2,heightOffset:.25,alpha};
 for(let y=0;y<8;y++)for(let x=0;x<8;x++)grid.set(x+','+y,{layers:[base,top],vertexColors:x===0&&y===0?colors:null});
 const paths=new Map([7,8,9].map(n=>[n,'d:/ymir work/wow/terrain_materials/mat_'+n+'_'+'a'.repeat(64)+'.wtx']));
 return {grid,paths};
}
test('WMT1 retains ordered layer slots, full MCAL and original MCCV vertex data',()=>{
 const {grid,paths}=fixture(),tile=new Uint8Array(TILE_BYTES).fill(2),b=encodeSectorMaterial({grid},0,0,tile,paths,true),v=view(b);
 assert.equal(String.fromCharCode(...b.slice(0,4)),'WMT1');assert.equal(v.getUint16(10,true),1);assert.equal(v.getUint16(12,true),3);
 assert.deepEqual(b.slice(HEADER,HEADER+TILE_BYTES),tile);
 let p=HEADER+TILE_BYTES;for(let i=0;i<3;i++){const n=v.getUint16(p,true);p+=2+n;}
 assert.equal(b[p],2);assert.equal(v.getUint16(p+4,true),1);assert.equal(v.getUint16(p+20,true),2);
 assert.equal(v.getUint16(p+22,true),3);assert.equal(v.getFloat32(p+24,true),4);assert.equal(v.getFloat32(p+28,true),2);
 const mo=b.length-MASK_BYTES-TINT_BYTES,to=b.length-TINT_BYTES;
 assert.equal(b[mo],23);assert.equal(b[mo+63*4],45);assert.equal(b[mo+MASK_W*4],67);
 assert.deepEqual([...b.slice(to,to+4)],[11,22,33,44]);assert.deepEqual([...b.slice(to+TINT_W*4,to+TINT_W*4+4)],[55,66,77,88]);
 assert.deepEqual([...b.slice(to+16*4,to+16*4+4)],[127,127,127,255]);
 const legacy=encodeSectorMaterial({grid},0,0,tile,paths,false);assert.equal(view(legacy).getUint16(12,true),2);
 grid.get('0,0').layers.push(...Array(3).fill(grid.get('0,0').layers[1]));
 assert.throws(()=>encodeSectorMaterial({grid},0,0,tile,paths,true),/1\.\.4/);
});
