'use strict';
const {repairInstalledTerrain}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
try{
 const [bundleRoot,mapDir,ymirRoot,...rest]=process.argv.slice(2);
 if(!bundleRoot||!mapDir||!ymirRoot||rest.length)throw Error('Usage: node tools/metin2-terrain-opacity.cjs BUNDLE MAP YmirRoot');
 repairInstalledTerrain({bundleRoot,mapDir,ymirRoot,log:console.log});
}catch(e){console.error(e.message);process.exitCode=1;}
