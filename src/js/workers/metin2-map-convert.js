'use strict';
const {parentPort,workerData}=require('node:worker_threads');
try{
 const {runConverter}=require('../3D/exporters/Metin2MapConvert');
 const result=runConverter(workerData.args,()=>{},(label,value,max)=>parentPort.postMessage({type:'progress',label,value,max}));
 parentPort.postMessage({type:'result',result});
}catch(e){parentPort.postMessage({type:'error',message:String(e.message||e)});}
