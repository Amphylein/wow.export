'use strict';
const {repairInstalledTerrain}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
try{
 const [bundleRoot,mapDir,ymirRoot,...rest]=process.argv.slice(2);
 if(!bundleRoot||!mapDir||!ymirRoot||rest.length>1||rest.length===1&&rest[0]!=='--use-bundle-textures')throw Error('Usage: node tools/metin2-terrain-opacity.cjs BUNDLE MAP YmirRoot [--use-bundle-textures]');
 repairInstalledTerrain({bundleRoot,mapDir,ymirRoot,useBundleTextures:rest[0]==='--use-bundle-textures',log:console.log});
}catch(e){console.error(e.message);process.exitCode=1;}
