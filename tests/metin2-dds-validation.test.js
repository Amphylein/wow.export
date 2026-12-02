'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inspectDDS}=require('../src/js/3D/exporters/Metin2DDSValidation');
function fixture(width,height,format='BC3_UNORM'){
 const mips=1+Math.floor(Math.log2(Math.max(width,height)));
 let length=128,w=width,h=height;
 for(let i=0;i<mips;i++){length+=format==='BC3_UNORM'?Math.ceil(w/4)*Math.ceil(h/4)*16:w*h*4;w=Math.max(1,w>>1);h=Math.max(1,h>>1);}
 const b=Buffer.alloc(length);b.write('DDS ');b.writeUInt32LE(124,4);b.writeUInt32LE(height,12);b.writeUInt32LE(width,16);b.writeUInt32LE(mips,28);b.writeUInt32LE(32,76);
 if(format==='BC3_UNORM')b.write('DXT5',84);else{for(const [offset,value] of [[80,0x40],[88,32],[92,0xff0000],[96,0xff00],[100,0xff],[104,0xff000000]])b.writeUInt32LE(value,offset);}
 return b;
}
test('complete rectangular BC3 mip chain',()=>assert.deepEqual(inspectDDS(fixture(8,4),'BC3_UNORM'),{width:8,height:4,mips:4,format:'BC3_UNORM'}));
test('single-block and non-power-of-two BC3',()=>{for(const [w,h] of [[1,1],[7,3]])assert.equal(inspectDDS(fixture(w,h),'BC3_UNORM').width,w);});
test('reject incomplete mips, truncated or surplus payload',()=>{const b=fixture(8,4);b.writeUInt32LE(3,28);assert.throws(()=>inspectDDS(b,'BC3_UNORM'),/mip chain/);const good=fixture(8,4);assert.throws(()=>inspectDDS(good.subarray(0,-1),'BC3_UNORM'),/payload/);assert.throws(()=>inspectDDS(Buffer.concat([good,Buffer.alloc(1)]),'BC3_UNORM'),/payload/);});
test('reject invalid header and format',()=>{const b=fixture(8,4);b.write('DX10',84);assert.throws(()=>inspectDDS(b,'BC3_UNORM'),/DXT5/);b.writeUInt32LE(0,4);assert.throws(()=>inspectDDS(b,'BC3_UNORM'),/header/);});
test('existing BGRA model contract preserved',()=>assert.equal(inspectDDS(fixture(4,2,'B8G8R8A8_UNORM'),'B8G8R8A8_UNORM').mips,3));
