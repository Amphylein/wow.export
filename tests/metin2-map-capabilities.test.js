'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mapCapabilities,requireModelImport}=require('../src/js/3D/exporters/Metin2MapCapabilities');
const instance={objectScaling:'instance'},baked={objectScaling:'baked'};
test('size and sidecar scale gates are independent',()=>{
 const small=mapCapabilities([8,8],96,instance);assert.equal(small.joltSizeSupported,true);assert.equal(small.advancedTerrainSupported,true);
 const scaled=mapCapabilities([8,8],85,instance);assert.equal(scaled.joltSizeSupported,true);assert.equal(scaled.advancedTerrainSupported,false);assert.equal(scaled.modelImportSupported,true);
 const large=mapCapabilities([13,9],85,instance);assert.equal(large.sectors,117);assert.equal(large.joltSizeSupported,false);assert.equal(large.advancedTerrainReasons.length,2);assert.equal(large.modelImportSupported,true);
 const large96=mapCapabilities([14,10],96,baked);assert.equal(large96.modelImportSupported,true);assert.equal(large96.advancedTerrainSupported,false);
});
test('large import is opt-in and remains bounded; no implicit downgrade',()=>{
 assert.throws(()=>requireModelImport([13,9],85,instance),/117/);
 assert.equal(requireModelImport([13,9],85,instance,true).joltSizeSupported,false);
 assert.throws(()=>requireModelImport([13,9],85,baked,true),/Native Instance Scaling/);
 assert.throws(()=>requireModelImport([17,16],85,instance,true),/256/);
 assert.throws(()=>requireModelImport([65,1],96,instance,true),/per axis/);
 assert.throws(()=>requireModelImport([8,8],96,null),/no native model/);
 assert.throws(()=>mapCapabilities([0,8],96,instance),/dimensions/);
});

test('zero converted model metadata disables model installation without disabling terrain',()=>{
 const caps=mapCapabilities([8,8],96,{objectScaling:'instance',converted:0,failed:723});
 assert.equal(caps.modelImportSupported,false);assert.match(caps.modelImportReasons.join(' '),/0 converted, 723 failed/);
 assert.equal(caps.advancedTerrainSupported,true);
 assert.throws(()=>requireModelImport([8,8],96,{converted:0,failed:723}),/No verified native models/);
});
