'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {sourceIdentity,chooseTexture,publishTextureIndex,rootsFor,digest}=require('../src/js/3D/exporters/Metin2TextureStore');
const {inspectDDS}=require('../src/js/3D/exporters/Metin2NativeAdapters');
const {mirrorDDS}=require('../src/js/3D/exporters/Metin2DDSMirror');
const material={name:'mat_128844',sourceFileDataID:128844,sourceTexturePath:'dungeons/textures/silvermooncity/wall_windowabandn.blp'};
function dds(pixel=0){
 const data=Buffer.alloc(176);
 data.write('DDS ',0,'ascii');data.writeUInt32LE(124,4);data.writeUInt32LE(4,12);data.writeUInt32LE(4,16);
 data.writeUInt32LE(3,28);data.writeUInt32LE(32,76);data.write('DXT5',84,'ascii');data[128]=pixel;return data;
}
const choose=(roots,data=dds(),m=material,claimed=new Map())=>chooseTexture({material:m,input:'/export/m2_source_128844_rgba.png',format:'BC3_UNORM',data,roots,claimed,inspect:inspectDDS});
async function withDirs(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'m2-texture-store-'));
 try{
  const a=path.join(root,'export-a'),b=path.join(root,'export-b'),game=path.join(root,'game'),stage=path.join(root,'stage');
  for(const dir of [a,b,game,stage])await fs.mkdir(dir);
  await fn({a,b,game,stage});
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
test('stable original name, ID, format and unknown-file fallback',()=>{
 const sha=digest(dds());
 assert.equal(sourceIdentity(material,'x.png','BC3_UNORM',sha).base,'wall_windowabandn_128844');
 assert.equal(sourceIdentity({...material,name:'m2fx_4_doodad_123_mat_128844'},'y.png','BC3_UNORM',sha).base,'wall_windowabandn_128844');
 assert.equal(sourceIdentity({...material,sourceFileDataID:128845},'x.png','BC3_UNORM',sha).base,'wall_windowabandn_128845');
 assert.equal(sourceIdentity(material,'x.png','B8G8R8A8_UNORM',sha).base,'wall_windowabandn_128844_bgra8');
 assert.equal(sourceIdentity({},'m2_source_55_rgba.png','BC3_UNORM',sha).base,'wow_texture_55');
 assert.equal(sourceIdentity({},'data-1.png','BC3_UNORM',sha).base,'m2tex_'+sha);
});
test('different model exports share one DDS and retain a manual edit',()=>withDirs(async({a,b,game,stage})=>{
 const config={metin2MirrorDDS:true,metin2TexturePrefix:game};
 const roots=await rootsFor(a,config),first=await choose(roots);
 assert.equal(first.status,'created');
 await fs.writeFile(path.join(stage,first.name),first.data);
 await mirrorDDS([first.name],stage,a,config,[]);
 await fs.writeFile(path.join(a,first.name),first.data);
 await publishTextureIndex(roots,[first],[]);
 await fs.writeFile(path.join(game,first.name),dds(99));
 const second=await choose(await rootsFor(b,config));
 assert.equal(second.name,first.name);assert.equal(second.status,'reused-edited');
 assert.equal(second.sha256,digest(dds(99)));assert.equal(second.entry.sourceSha256,digest(dds()));
 await fs.writeFile(path.join(stage,first.name),second.data);
 const result=await mirrorDDS([first.name],stage,b,config,[]);
 assert.equal(result.reused,1);assert.equal(result.copied,0);
 assert.deepEqual((await fs.readdir(game)).filter(x=>x.endsWith('.dds')),[first.name]);
 assert.deepEqual(await fs.readFile(path.join(game,first.name)),dds(99));
}));
test('new upstream version is isolated without replacing edited canonical DDS',()=>withDirs(async({a,b,game})=>{
 const first=await choose([a,game]);
 await fs.writeFile(path.join(game,first.name),dds(99));await publishTextureIndex([game],[first],[]);
 const next=await choose([b,game],dds(2));
 assert.match(next.name,/^wall_windowabandn_128844_v[0-9a-f]{16}\.dds$/);
 assert.equal(next.status,'created');
 assert.deepEqual(await fs.readFile(path.join(game,first.name)),dds(99));
 await fs.writeFile(path.join(game,next.name),next.data);await publishTextureIndex([game],[next],[]);
 assert.equal((await choose([b,game],dds(2))).name,next.name);
 assert.equal((await choose([b,game])).name,first.name);
}));
test('untracked different files protected; identical legacy names reusable',()=>withDirs(async({a,game})=>{
 const first=await choose([a,game]);
 await fs.writeFile(path.join(game,first.name),dds(2));
 assert.notEqual((await choose([a,game])).name,first.name);
 await fs.writeFile(path.join(game,first.name),dds());
 assert.equal((await choose([a,game])).status,'reused');
}));
test('conflicting edited local and mirror copies fail without overwriting',()=>withDirs(async({a,game})=>{
 const first=await choose([a,game]);await publishTextureIndex([a,game],[first],[]);
 await fs.writeFile(path.join(a,first.name),dds());await fs.writeFile(path.join(game,first.name),dds(3));
 await assert.rejects(choose([a,game]),/Different local and mirrored DDS/);
 assert.deepEqual(await fs.readFile(path.join(game,first.name)),dds(3));
 await fs.unlink(path.join(a,first.name));await fs.writeFile(path.join(game,first.name),Buffer.from('bad'));
 await assert.rejects(choose([a,game]),/not compatible/);
}));
test('material FX aliases share allocation; different IDs remain editable separately',()=>withDirs(async({a})=>{
 const claimed=new Map(),first=await choose([a],dds(),material,claimed);
 const alias=await choose([a],dds(),{...material,name:'m2fx_2_doodad_1_mat_128844'},claimed);
 assert.equal(alias.name,first.name);
 assert.notEqual((await choose([a],dds(),{...material,sourceFileDataID:128845},claimed)).name,first.name);
 assert.equal(claimed.size,2);
 const published=[];await publishTextureIndex([a],[first],published);
 assert.equal(published.length,1);await publishTextureIndex([a],[first],published);assert.equal(published.length,1);
}));
