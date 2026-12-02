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
module.exports={saveProfile,loadProfile,deleteProfile};
