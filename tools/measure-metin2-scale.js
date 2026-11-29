#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const { measureObj, scaleForHeights }=require('../src/js/3D/exporters/Metin2Measurements');
async function load(file,axis){
 const stat=await fs.stat(file);
 if(!stat.isFile()||stat.size>128*1024*1024)throw new Error('Expected OBJ file <=128 MiB: '+file);
 return measureObj(await fs.readFile(file,'utf8'),axis);
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length===2){
  console.log(JSON.stringify({file:args[0],...await load(args[0],args[1])},null,2));
 }else if(args.length===4){
  const source=await load(args[0],args[1]);
  const target=await load(args[2],args[3]);
  const scale=scaleForHeights(source.height,target.height);
  console.log(JSON.stringify({source:{file:args[0],...source},target:{file:args[2],...target},scale,warning:'Target OBJ must already be in native target units; no implicit metres/centimetres or import scale.'},null,2));
 }else{
  throw new Error('Usage: node tools/measure-metin2-scale.js source.obj Y [target.obj Z]');
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
