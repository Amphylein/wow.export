'use strict';
// Read-only candidate observation. INT must independently verify package
// build-to-commit linkage, tool versions and digest; this does NOT approve it.
const fs=require('node:fs/promises'),path=require('node:path');
const {snapshot,fileHash,toolPins}=require('../src/js/3D/exporters/Metin2MapRetry');
const {resolveMapTools}=require('../src/js/3D/exporters/Metin2NativeAdapters');
async function main(){
 const args=process.argv.slice(2);
 if(args.length!==1)throw Error('Usage: node tools/metin2-producer-manifest.cjs <local-input.json>; prints observation JSON only');
 const o=JSON.parse(await fs.readFile(args[0],'utf8')),includeModels=o.includeModels!==false;
 if(!path.isAbsolute(o.packageRoot??'')||!path.isAbsolute(o.artifactPath??'')||!(/^[a-f0-9]{40,64}$/.test(o.exporterCommit??'')))throw Error('absolute package/artifact and independently identified source SHA required');
 const rel=path.relative(o.packageRoot,o.artifactPath).split(path.sep).join('/'),packageFiles=await snapshot(o.packageRoot),artifactSha256=await fileHash(o.artifactPath);
 if(!Object.hasOwn(packageFiles,rel)||packageFiles[rel]!==artifactSha256)throw Error('artifact not part of exact package');
 const identity={exporterCommit:o.exporterCommit,metricVersion:includeModels?o.metricVersion:'not-applicable',grannyVersion:includeModels?o.grannyVersion:'not-applicable'};
 const resolved=(await resolveMapTools(o.config,{includeModels})).config,pins=await toolPins(resolved,identity,{includeModels});
 if(JSON.stringify(packageFiles)!==JSON.stringify(await snapshot(o.packageRoot)))throw Error('package changed during observation');
 process.stdout.write(JSON.stringify({version:1,classification:'OBSERVATION_REQUIRES_INT_REVIEW',...pins,artifactSha256,packageFiles,...(o.source?{source:o.source}:{})},null,2)+'\n');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
