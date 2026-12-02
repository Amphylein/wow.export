'use strict';
// Shared legacy DDS validation for model export and terrain import.
function inspectDDS(data,format){
 if(data.length<128||data.toString('ascii',0,4)!=='DDS '||data.readUInt32LE(4)!==124||data.readUInt32LE(76)!==32)
  throw new Error('Invalid DDS header');
 const width=data.readUInt32LE(16),height=data.readUInt32LE(12),mips=Math.max(1,data.readUInt32LE(28));
 if(!width||!height||width>16384||height>16384)throw new Error('Invalid DDS dimensions');
 const expectedMips=1+Math.floor(Math.log2(Math.max(width,height)));
 if(mips!==expectedMips)throw new Error('Incomplete DDS mip chain');
 if(format==='BC3_UNORM'&&data.toString('ascii',84,88)!=='DXT5')throw new Error('Expected legacy DXT5 header');
 if(format==='B8G8R8A8_UNORM'&&(!(data.readUInt32LE(80)&0x40)||data.readUInt32LE(88)!==32||
 data.readUInt32LE(92)!==0x00ff0000||data.readUInt32LE(96)!==0x0000ff00||data.readUInt32LE(100)!==0x000000ff||data.readUInt32LE(104)!==0xff000000))throw new Error('Expected legacy 32-bit BGRA header');
 let size=128,w=width,h=height;
 for(let i=0;i<mips;i++){
  size+=format==='BC3_UNORM'?Math.ceil(w/4)*Math.ceil(h/4)*16:w*h*4;
  w=Math.max(1,w>>1);h=Math.max(1,h>>1);
 }
 if(data.length!==size)throw new Error('DDS payload length mismatch');
 return {width,height,mips,format};
}
module.exports={inspectDDS};
