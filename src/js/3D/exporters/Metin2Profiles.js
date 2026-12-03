/*!
 wow.export extension - named profile snapshots
 License: MIT
 */
'use strict';
const fields=['metin2Scale','metin2RotationX','metin2RotationY','metin2RotationZ','metin2Pivot','metin2PivotX','metin2PivotY','metin2PivotZ','metin2IncludeDoodads','metin2PreserveFx','metin2AnimateUV','metin2AnimateColor','metin2Billboards','metin2Particles','metin2WriteRig','metin2AnimateWmoDoodads','metin2PlatformBone','metin2PlatformClip','metin2PlatformWhole','metin2WriteAmphycol','metin2WritePreview','metin2WriteGr2','metin2WriteDDS','metin2DDSFormat','metin2TexturePrefix','metin2AllowNonDDS','metin2CalibrationSourceHeight','metin2CalibrationTargetHeight'];
function saveProfile(config,name){
 name=String(name||'').trim();
 if(!name||name.length>64||/[\r\n\0]/.test(name))throw Error('Profile name must contain 1–64 characters');
 const items=Array.isArray(config.metin2Profiles)?config.metin2Profiles:[];
 if(items.some(p=>p.name===name))throw Error('Profile already exists; choose a different name or delete it first');
 if(items.length>=50)throw Error('Maximum 50 profiles');
 const values=Object.fromEntries(fields.filter(k=>config[k]!==undefined).map(k=>[k,config[k]]));
 if(!Number.isFinite(values.metin2Scale)||values.metin2Scale<=0||values.metin2Scale>100000)throw Error('Invalid scale');
 return [...items,{name,values}];
}
function loadProfile(config,name){
 const p=(config.metin2Profiles||[]).find(p=>p.name===name);
 if(!p)throw Error('Profile not found');
 const values=Object.fromEntries(fields.filter(k=>Object.hasOwn(p.values,k)).map(k=>[k,p.values[k]]));
 if(!Number.isFinite(values.metin2Scale)||values.metin2Scale<=0||values.metin2Scale>100000)throw Error('Invalid scale');
 return values;
}
function deleteProfile(config,name){return (config.metin2Profiles||[]).filter(p=>p.name!==name);}
// Built-in recommendations are patches, never complete config replacements.
// Local executable paths, export directory and user-saved profiles are untouched.
const recommendedProfiles=Object.freeze([
 {id:'map-instance',label:'Map + terrain + native instance models (recommended)',group:'map',description:'Canonical 96 cm models, shared CRCs, original collision; choose world scale later in Map Creator.'},
 {id:'map-terrain',label:'Terrain + DDS only',group:'map',description:'Terrain bundle without models; no model conversion required.'},
 {id:'map-baked',label:'Map + baked model variants (legacy)',group:'map',description:'Compatibility with older editor builds; more model files, world scale fixed at 96 for model placement.'},
 {id:'static',label:'Static model (M2 / WMO)',group:'model',description:'Native GR2, DDS, exact original collision and preview; no bone animation.'},
 {id:'wmo',label:'WMO + selected static doodads',group:'model',description:'Combined building with selected embedded decoration and original collision.'},
 {id:'fx',label:'Animated material FX / particles (experimental)',group:'model',description:'UV, color, spherical billboards and supported plane particles; no bone rig.'},
 {id:'rig',label:'Animated M2 / skeleton (experimental)',group:'model',description:'Original bone weights and clips, rest-pose collision; no moving collision or particles.'},
 {id:'wmo-ambient',label:'WMO + ambient animated doodads (experimental)',group:'model',description:'Baked selected doodads with supported collision-free ambient rig; stationary collision.'},
 {id:'platform',label:'Moving M2 platform / elevator (experimental)',group:'model',description:'Unique translation bone auto-detection; separate moving and stationary collision. Requires matching runtime.'}
].map(Object.freeze));
function recommendedProfile(config,id){
 const profile=recommendedProfiles.find(p=>p.id===id);
 if(!profile)throw Error('Unknown recommended Metin2 profile');
 const map=profile.group==='map';
 const prefix=String(config.metin2TexturePrefix||'').trim().replace(/\\/g,'/').replace(/\/+$/,'');
 // Keep a valid custom game prefix; never replace the local mirror directory.
 const valid=/^d:\/ymir work\/[a-z0-9_ /-]+$/i.test(prefix)&&!prefix.split('/').some(v=>!v||v==='.'||v==='..');
 const values={
  metin2StaticExport:true,metin2Scale:96,metin2RotationX:0,metin2RotationY:0,metin2RotationZ:0,
  metin2Pivot:'original',metin2PivotX:0,metin2PivotY:0,metin2PivotZ:0,
  metin2IncludeDoodads:false,metin2PreserveFx:true,metin2AnimateUV:false,metin2AnimateColor:false,
  metin2Billboards:false,metin2Particles:false,metin2WriteRig:false,metin2AnimateWmoDoodads:false,
  metin2PlatformBone:-1,metin2PlatformClip:'',metin2PlatformWhole:false,
  metin2WriteAmphycol:true,metin2WritePreview:!map,metin2WriteGr2:true,metin2WriteDDS:true,
  metin2DDSFormat:'BC3_UNORM',metin2TexturePrefix:valid?prefix:(map?'d:/ymir work/terrain/wow':'d:/ymir work/wow/assets'),
  metin2MirrorDDS:false,metin2AllowNonDDS:false,modelsExportTextures:true,modelsExportAlpha:true,
  modelsExportApplyPose:false,modelsExportSplitWMOGroups:false,modelsExportCollision:false,
  modelsExportUV2:false,overwriteFiles:false,exportModelFormat:'OBJ'
 };
 if(map)values.exportMapFormat=id==='map-instance'?'METIN2_INSTANCE_MODELS':id==='map-terrain'?'METIN2_TERRAIN':'METIN2_OBJECT_MODELS';
 if(id==='map-terrain'){values.metin2WriteGr2=false;values.metin2WriteAmphycol=false;}
 if(id==='wmo'||id==='wmo-ambient')values.metin2IncludeDoodads=true;
 if(id==='fx')Object.assign(values,{metin2AnimateUV:true,metin2AnimateColor:true,metin2Billboards:true,metin2Particles:true});
 if(id==='rig'||id==='platform')values.metin2WriteRig=true;
 if(id==='wmo-ambient')values.metin2AnimateWmoDoodads=true;
 if(id==='platform')values.metin2PlatformBone=-2;
 return values;
}
function missingRecommendedTools(config,id,env={}){
 const profile=recommendedProfiles.find(p=>p.id===id);
 if(!profile)throw Error('Unknown recommended Metin2 profile');
 const tools=[['metin2TexconvPath','M2_TEXCONV','texconv']];
 if(id!=='map-terrain')tools.push(['metin2Gr2ConverterPath','M2_GR2_CONVERTER','native Granny converter'],['metin2GeneratorPath','M2_AMPHYCOL_GENERATOR','AMPHYCOL generator']);
 return tools.filter(([key,variable])=>!String(config[key]||env[variable]||'').trim()).map(([, ,name])=>name);
}
module.exports={saveProfile,loadProfile,deleteProfile,recommendedProfiles,recommendedProfile,missingRecommendedTools};
