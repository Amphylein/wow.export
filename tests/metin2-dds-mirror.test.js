const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {mirrorDDS}=require('../src/js/3D/exporters/Metin2DDSMirror');
test('DDS mirror copies, reuses identical bytes, rejects conflicts and keeps existing files',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'m2-dds-mirror-'));
 try{
  const tmp=path.join(root,'stage'),out=path.join(root,'out'),dst=path.join(root,'game');
  await fs.mkdir(tmp);await fs.mkdir(out);
  await fs.writeFile(path.join(tmp,'a.dds'),Buffer.from('test'));
  const config={metin2MirrorDDS:true,metin2TexturePrefix:dst};
  const created=[];
  let r=await mirrorDDS(['a.dds'],tmp,out,config,created);
  assert.equal(r.copied,1);assert.equal(created.length,1);
  r=await mirrorDDS(['a.dds'],tmp,out,config,[]);
  assert.equal(r.reused,1);
  await fs.writeFile(path.join(tmp,'a.dds'),Buffer.from('conflict'));
  await assert.rejects(mirrorDDS(['a.dds'],tmp,out,config,[]),/mirror conflict/);
  assert.equal(await fs.readFile(path.join(dst,'a.dds'),'utf8'),'test');
  await assert.rejects(mirrorDDS(['a.dds'],tmp,out,{metin2MirrorDDS:true,metin2TexturePrefix:'relative'},[]),/absolute/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
