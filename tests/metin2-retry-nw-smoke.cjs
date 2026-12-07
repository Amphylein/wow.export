'use strict';
// Run only in an isolated NW.js smoke app using the built release runtime.
// Real loader and exporter texture paths, synthetic input, no native tools.
module.exports=async function smoke(){
 const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 global.BUILD_RELEASE=true;
 const {createExportContext}=require('../src/js/3D/exporters/Metin2ExportContext');
 const BufferWrapper=require('../src/js/buffer'),M2Exporter=require('../src/js/3D/exporters/M2Exporter'),WMOExporter=require('../src/js/3D/exporters/WMOExporter'),M2Loader=require('../src/js/3D/loaders/M2Loader'),WMOLoader=require('../src/js/3D/loaders/WMOLoader'),core=require('../src/js/core');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-retry-nw-fixture-'));
 try{
  // Fail hard on global core access; only injected context may supply inputs.
  Object.defineProperty(core,'view',{configurable:true,get(){throw Error('live core.view accessed by verified host');}});
  const skin=Buffer.alloc(60);skin.write('SKIN');for(const [offset,value] of [[4,3],[8,48],[12,3],[16,54],[24,60],[32,60],[40,60]])skin.writeUInt32LE(value,offset);
  for(let i=0;i<3;i++){skin.writeUInt16LE(i,48+i*2);skin.writeUInt16LE(i,54+i*2);}
  const group=Buffer.alloc(12);group.write('REVM');group.writeUInt32LE(4,4);group.writeUInt32LE(17,8);
  const blp=Buffer.alloc(152);blp.write('BLP2');blp.writeUInt32LE(1,4);blp[8]=3;blp[9]=8;blp.writeUInt32LE(1,12);blp.writeUInt32LE(1,16);blp.writeUInt32LE(148,20);blp.writeUInt32LE(4,84);blp.set([10,20,30,255],148);
  const data=new Map([[2,skin],[3,group],[4,blp]]),reads=[],roles=[];
  const cfg={modelsExportTextures:true,modelsExportAlpha:true,overwriteFiles:true,pathFormat:'posix',removePathSpaces:false};
  const context=createExportContext({config:cfg,dependencies:[1,2,3,4,5].map(id=>({id})),names:[{id:1,name:'world/root.m2'},{id:2,name:'world/root.skin'},{id:3,name:'world/test_000.wmo'},{id:4,name:'world/texture.blp'},{id:5,name:'world/test.wmo'}],readVerifiedSource:async(id,role)=>{reads.push(id);roles.push(role);if(!data.has(id))throw Error('unexpected read '+id);return data.get(id);},wrap:b=>new BufferWrapper(b)});
  const sfid=Buffer.alloc(4);sfid.writeUInt32LE(2);
  const loader=new M2Loader(new BufferWrapper(sfid),context);loader.viewCount=1;loader.parseChunk_SFID(4);
  const loaded=await loader.getSkin(0);assert.equal(loaded.isLoaded,true);assert.equal(loaded.indices.length,3);assert.equal(loaded.indices[2],2);
  const wmo=new WMOLoader(new BufferWrapper(Buffer.alloc(0)),5,false,context);wmo.groups=[];
  assert.equal((await wmo.getGroup(0)).version,17); // classic filename route
  const wmoID=new WMOLoader(new BufferWrapper(Buffer.alloc(0)),5,false,context);wmoID.groups=[];wmoID.groupIDs=[3];
  assert.equal((await wmoID.getGroup(0)).version,17); // modern ID route
  const m2dir=path.join(root,'m2'),wmodir=path.join(root,'wmo');await fs.mkdir(m2dir);await fs.mkdir(wmodir);
  const helper={isCancelled:()=>false,setCurrentTaskMax(){},setCurrentTaskValue(){}};
  const m2=new M2Exporter(new BufferWrapper(Buffer.alloc(0)),[],1,context);m2.m2.isLoaded=true;m2.m2.textures=[{fileDataID:4}];m2.m2.textureTypes=[0];
  const tex=await m2.exportTextures(m2dir,false,null,helper,false,false,true);assert.equal(tex.size,1);
  assert.equal((await fs.readFile(tex.get(4).matPath)).subarray(1,4).toString(),'PNG');
  const wx=new WMOExporter(new BufferWrapper(Buffer.alloc(0)),5,context);wx.wmo.loaded=true;wx.wmo.materials=[{texture1:4,texture2:0,texture3:0,shader:0}];
  const wm=await wx.exportTextures(path.join(wmodir,'model.obj'),null,helper,false,false,true);assert.equal(wm.textureMap.size,1);assert.equal((await fs.readFile(wm.textureMap.get(4).matPath)).subarray(1,4).toString(),'PNG');
  assert.deepEqual(reads,[2,3,3,4,4]);assert.deepEqual(roles,['skin','wmo-group','wmo-group','texture','texture']);context.assertVerified();
  const denied=createExportContext({config:cfg,dependencies:[{id:1}],names:[{id:1,name:'world/root.m2'}],readVerifiedSource:async()=>{throw Error('unexpected CASC access');},wrap:b=>new BufferWrapper(b)});
  const deniedM2=new M2Exporter(new BufferWrapper(Buffer.alloc(0)),[],1,denied);deniedM2.m2.isLoaded=true;deniedM2.m2.textures=[{fileDataID:4}];deniedM2.m2.textureTypes=[0];
  await assert.rejects(deniedM2.exportTextures(m2dir,false,null,helper,false,false,true),/unapproved/);assert.throws(()=>denied.assertVerified(),/unapproved/);
  return {checks:['real M2 skin','real WMO group by ID/name','real M2 and WMO BLP to PNG','forbidden global core','unapproved nested texture rejection'],nw:process.versions.nw,node:process.versions.node};
 }finally{await fs.rm(root,{recursive:true,force:true});}
};
