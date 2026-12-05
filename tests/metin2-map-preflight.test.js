'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {preflightMapTools,resolveMapTools}=require('../src/js/3D/exporters/Metin2NativeAdapters');
async function fixture(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'wow-tools-'));
 try{
  const tex=path.join(root,'texconv.exe'),gr2=path.join(root,'m2-gr2-converter.exe'),col=path.join(root,'m2-asset-collision-import.exe');
  for(const p of [tex,gr2,col])await fs.writeFile(p,'fake executable',{mode:0o755});
  const config={metin2TexconvPath:tex,metin2Gr2ConverterPath:gr2,metin2GeneratorPath:col};
  await fn({root,config,tex,gr2,col});
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
test('terrain-only uses texconv only; invalid model paths do not matter',async()=>fixture(async({config,tex})=>{
 const result=await preflightMapTools({...config,metin2Gr2ConverterPath:'invalid',metin2GeneratorPath:'invalid'},{platform:'win32',probe:async(cfg,opts)=>{assert.equal(cfg.metin2TexconvPath,tex);assert.equal(opts.includeModels,false);assert.equal(opts.validator,null);}});
 assert.equal(result.metin2TexconvPath,tex);
}));
test('explicit invalid path never falls back to env; empty config uses configured environment',async()=>fixture(async({root,tex})=>{
 const env={M2_TEXCONV:tex};let calls=0;
 const options={env,platform:'win32',probe:async()=>{calls++;}};
 for(const p of ['relative.exe','   ',path.join(root,'absent.exe'),root]){
  await assert.rejects(preflightMapTools({metin2TexconvPath:p},options),/texconv/);
 }
 assert.equal(calls,0);
 const cfg=await preflightMapTools({metin2TexconvPath:''},options);assert.equal(cfg.metin2TexconvPath,tex);assert.equal(calls,1);
}));
test('models require actual generator, GR2 and sibling DLL; optional present reader checked',async()=>fixture(async({root,config})=>{
 const opts={includeModels:true,platform:'win32'};
 await assert.rejects(resolveMapTools({...config,metin2Gr2ConverterPath:path.join(root,'missing.exe')},opts),/GR2 converter/);
 await assert.rejects(resolveMapTools({...config,metin2GeneratorPath:path.join(root,'missing.exe')},opts),/AMPHYCOL generator/);
 await assert.rejects(resolveMapTools(config,opts),/Granny runtime DLL/);
 await fs.writeFile(path.join(root,'granny2_x64.dll'),'dll');
 const validator=path.join(root,'amphycol-converter.exe');
 await fs.mkdir(validator);await assert.rejects(resolveMapTools(config,opts),/AMPHYCOL reader/);
 await fs.rmdir(validator);await fs.writeFile(validator,'reader');
 const result=await resolveMapTools(config,opts);
 assert.equal(result.validator,validator);assert.ok(Object.isFrozen(result.config));
 assert.equal(result.config.metin2Gr2ConverterPath,config.metin2Gr2ConverterPath);
}));
test('probe failure aborts; effective config frozen before native launch',async()=>fixture(async({config})=>{
 const cfg={...config};let checked;
 await assert.rejects(preflightMapTools(cfg,{probe:async(effective)=>{checked=effective;cfg.metin2TexconvPath='changed';throw Error('loader failure');}}),/loader failure/);
 assert.equal(checked.metin2TexconvPath,config.metin2TexconvPath);assert.ok(Object.isFrozen(checked));
}));
test('real process smoke rejects a non-executable image even if file checks pass',async()=>fixture(async({config})=>{
 await assert.rejects(preflightMapTools(config),/Native map preflight failed \(texconv\)/);
}));
