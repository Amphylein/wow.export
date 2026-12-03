'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {recommendedProfiles,recommendedProfile,missingRecommendedTools,saveProfile,loadProfile}=require('../src/js/3D/exporters/Metin2Profiles');
const {assetExportProfile}=require('../src/js/3D/exporters/Metin2MapAssets');
const tools={metin2Gr2ConverterPath:'C:/Tools/gr2.exe',metin2GeneratorPath:'C:/Tools/col.exe',metin2TexconvPath:'C:/Tools/texconv.exe',exportDirectory:'C:/Exports',metin2TexturePrefix:'d:/ymir work/custom',metin2Profiles:[{name:'custom',values:{metin2Scale:88}}]};
test('recommended map resets incompatible settings and passes actual map profile gate',()=>{
 const cfg={...tools,metin2Scale:85,metin2Pivot:'bottom',metin2RotationZ:90,metin2WriteRig:true,metin2PlatformBone:-2,metin2PlatformWhole:true,metin2IncludeDoodads:true,metin2MirrorDDS:true,metin2Particles:true,modelsExportApplyPose:true,overwriteFiles:true};
 const before=JSON.stringify(cfg),patch=recommendedProfile(cfg,'map-instance'),result={...cfg,...patch};
 assert.equal(JSON.stringify(cfg),before);assert.doesNotThrow(()=>assetExportProfile(result));
 assert.equal(result.exportMapFormat,'METIN2_INSTANCE_MODELS');assert.equal(result.metin2Scale,96);
 for(const k of ['metin2WriteRig','metin2PlatformWhole','metin2IncludeDoodads','metin2MirrorDDS','metin2Particles','modelsExportApplyPose','overwriteFiles','metin2WritePreview'])assert.equal(result[k],false,k);
 for(const key of Object.keys(tools))assert.deepEqual(result[key],tools[key],key);
 assert.deepEqual(missingRecommendedTools(result,'map-instance'),[]);
 assert.equal(recommendedProfile({},'map-instance').metin2TexturePrefix,'d:/ymir work/terrain/wow');
});
test('all built-ins are distinct and reset animation/platform state when switching',()=>{
 assert.equal(new Set(recommendedProfiles.map(p=>p.id)).size,recommendedProfiles.length);
 let cfg={...tools};
 for(const p of recommendedProfiles){
  const next={...cfg,...recommendedProfile(cfg,p.id)};
  assert.equal(next.metin2WriteRig,['rig','platform'].includes(p.id));
  assert.equal(next.metin2PlatformBone,p.id==='platform'?-2:-1);
  assert.equal(next.metin2AnimateWmoDoodads,p.id==='wmo-ambient');
  assert.equal(next.metin2IncludeDoodads,['wmo','wmo-ambient'].includes(p.id));
  assert.equal(next.metin2Particles,p.id==='fx');assert.equal(next.metin2Billboards,p.id==='fx');
  assert.equal(next.metin2WriteGr2,p.id!=='map-terrain');
  assert.equal(next.metin2WriteAmphycol,p.id!=='map-terrain');cfg=next;
 }
 const map={...cfg,...recommendedProfile(cfg,'map-instance')};assert.doesNotThrow(()=>assetExportProfile(map));
 assert.equal(recommendedProfile({},'map-baked').exportMapFormat,'METIN2_OBJECT_MODELS');
 assert.equal(recommendedProfile({},'map-terrain').exportMapFormat,'METIN2_TERRAIN');
 assert.throws(()=>recommendedProfile({},'unknown'),/Unknown/);
});
test('missing tool diagnostics respect configured paths and environment without mutating config',()=>{
 assert.deepEqual(missingRecommendedTools({},'map-terrain'),['texconv']);
 assert.deepEqual(missingRecommendedTools({},'static'),['texconv','native Granny converter','AMPHYCOL generator']);
 assert.deepEqual(missingRecommendedTools({},'platform',{M2_TEXCONV:'a',M2_GR2_CONVERTER:'b',M2_AMPHYCOL_GENERATOR:'c'}),[]);
 assert.deepEqual(loadProfile(tools,'custom'),{metin2Scale:88});
});
