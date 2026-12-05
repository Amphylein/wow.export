'use strict';
// Authoring and runtime compilation are different capabilities. The larger
// authoring budget is experimental; it does not change any Jolt limit.
const JOLT_SECTOR_LIMIT=64, AUTHORING_SECTOR_LIMIT=256, AUTHORING_AXIS_LIMIT=64;
function mapCapabilities(size,scale,modelExport){
 if(!Array.isArray(size)||size.length!==2||size.some(n=>!Number.isSafeInteger(n)||n<1||n>256))throw Error('Invalid map dimensions');
 if(!Number.isInteger(scale)||scale<60||scale>110)throw Error('Invalid world scale');
 const sectors=size[0]*size[1],joltSizeSupported=sectors<=JOLT_SECTOR_LIMIT;
 const authoringSizeSupported=size.every(n=>n<=AUTHORING_AXIS_LIMIT)&&sectors<=AUTHORING_SECTOR_LIMIT;
 const modelImportReasons=[],advancedTerrainReasons=[];
 if(!modelExport)modelImportReasons.push('Bundle contains no native model export.');
 else {
  if(modelExport.converted===0)modelImportReasons.push('No verified native models in bundle (0 converted, '+modelExport.failed+' failed). Inspect model-export.json or explicitly select terrain-only.');
  if(scale!==96&&modelExport.objectScaling!=='instance')modelImportReasons.push('Scale '+scale+' requires an existing Native Instance Scaling bundle; baked models require scale 96.');
 }
 if(!authoringSizeSupported)modelImportReasons.push('Native model authoring is limited to '+AUTHORING_SECTOR_LIMIT+' sectors and '+AUTHORING_AXIS_LIMIT+' per axis.');
 if(scale!==96)advancedTerrainReasons.push('Advanced terrain sidecar installation requires scale 96 (current '+scale+').');
 if(!joltSizeSupported)advancedTerrainReasons.push('Advanced terrain sidecar installation supports up to '+JOLT_SECTOR_LIMIT+' sectors (bundle '+sectors+').');
 return {sectors,joltSizeSupported,authoringSizeSupported,largeMapAuthoringRequired:!joltSizeSupported,modelImportSupported:modelImportReasons.length===0,modelImportReasons,advancedTerrainSupported:advancedTerrainReasons.length===0,advancedTerrainReasons};
}
function requireModelImport(size,scale,modelExport,largeMapAuthoring=false){
 const caps=mapCapabilities(size,scale,modelExport);
 if(!caps.modelImportSupported)throw Error(caps.modelImportReasons.join(' '));
 if(caps.largeMapAuthoringRequired&&largeMapAuthoring!==true)
  throw Error('Native absolute-Z Jolt compilation supports up to '+JOLT_SECTOR_LIMIT+' terrain sectors; bundle has '+caps.sectors+'. Explicitly enable Large map authoring (no Jolt/server compile) or select a smaller region.');
 return caps;
}
module.exports={JOLT_SECTOR_LIMIT,AUTHORING_SECTOR_LIMIT,AUTHORING_AXIS_LIMIT,mapCapabilities,requireModelImport};
