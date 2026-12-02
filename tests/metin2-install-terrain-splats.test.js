'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {boundSector,isOpaqueDDS}=require('../tools/metin2-install-terrain-splats.cjs');
test('bound header carries legacy tile and texture order without modifying WSPL',()=>{
 const tile=Buffer.alloc(258*258,1),paths=['d:/ymir work/grass.dds','d:/ymir work/rock.dds'],splat=Buffer.from('WSPL fixture');
 const data=boundSector(tile,paths,splat);
 assert.equal(data.toString('ascii',0,4),'WSB1');assert.equal(data.readUInt16LE(4),1);assert.equal(data.readUInt16LE(6),2);
 assert.deepEqual(data.subarray(8,8+tile.length),tile);
 let p=8+tile.length;for(const name of paths){const n=data.readUInt16LE(p);p+=2;assert.equal(data.toString('ascii',p,p+n),name);p+=n;}
 assert.deepEqual(data.subarray(p),splat);
 assert.throws(()=>boundSector(tile,[],splat),/count/);
});
test('DDS opacity validation covers actual BC3 alpha indices',()=>{
 const d=Buffer.alloc(144);d.write('DDS ');d.writeUInt32LE(124,4);d.writeUInt32LE(1,12);d.writeUInt32LE(1,16);d.writeUInt32LE(1,28);d.writeUInt32LE(32,76);d.write('DXT5',84);
 d[128]=255;assert.equal(isOpaqueDDS(d),true);
 d[130]=1;assert.equal(isOpaqueDDS(d),false);
 d[128]=0;d[129]=255;d.fill(255,130,136);assert.equal(isOpaqueDDS(d),true);
 d[130]=0;assert.equal(isOpaqueDDS(d),false);
});
