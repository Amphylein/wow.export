'use strict';
// Preserve source MDDF/MODF transforms until native placement convention is validated.
function uint(n,max){return Number.isSafeInteger(n)&&n>=0&&n<=max;}
function vec3(v){if(!v||v.length!==3||!Array.from(v).every(Number.isFinite))throw Error('Invalid object transform');return Array.from(v);}
function sourcePlacements(adt,listfile,tile){
 const placements=[],unresolved=[];
 for(const [type,rows,names,offsets,idKey] of [
  ['M2',adt.models,adt.m2Names,adt.m2Offsets,'mmidEntry'],
  ['WMO',adt.worldModels,adt.wmoNames,adt.wmoOffsets,'mwidEntry']
 ]){
  for(const row of rows||[]){
   if(!uint(row.uniqueId,0xffffffff)||!uint(row[idKey],0xffffffff)||!uint(row.scale,65535)||!uint(row.flags,65535))throw Error('Invalid '+type+' placement in '+tile);
   const name=names?names[offsets?.[row[idKey]]]:null;
   const fileDataID=names?(name?listfile.getByFilename(name):0):row[idKey];
   const p={type,uniqueId:row.uniqueId,fileDataID:uint(fileDataID,0xffffffff)&&fileDataID>0?fileDataID:null,sourceName:name||null,position:vec3(row.position),rotation:vec3(row.rotation),scaleRaw:row.scale,flags:row.flags};
   if(type==='WMO'){
    if(!uint(row.doodadSet,65535)||!uint(row.nameSet,65535))throw Error('Invalid WMO set in '+tile);
    p.doodadSet=row.doodadSet;p.nameSet=row.nameSet;
    p.lowerBounds=vec3(row.lowerBounds);p.upperBounds=vec3(row.upperBounds);
    if(row.flags&0x80)p.adtDoodadSets=Array.from(adt.doodadSets||[]);
   }
   if(!p.fileDataID){unresolved.push({...p,tile,reason:'Unresolved source FileDataID'});continue;}
   p.sourceName=p.sourceName||listfile.getByID(p.fileDataID)||null;
   placements.push({...p,tile});
  }
 }
 return {placements,unresolved};
}
function buildObjectInventory(parts){
 const unique=new Map(),assets=new Map(),unresolved=[],conflicts=[];
 for(const part of parts){
  unresolved.push(...part.unresolved);
  for(const p of part.placements){
   const {tile,...record}=p,key=p.type+':'+p.uniqueId,old=unique.get(key);
   if(old){
    const {tiles,...prior}=old;
    if(JSON.stringify(prior)!==JSON.stringify(record)){
     conflicts.push({key,firstTile:tiles[0],otherTile:tile,first:prior,other:record});
    }else if(!tiles.includes(tile))tiles.push(tile);
    continue;
   }
   unique.set(key,{...record,tiles:[tile]});
   const assetKey=p.type+':'+p.fileDataID;
   if(!assets.has(assetKey))assets.set(assetKey,{type:p.type,fileDataID:p.fileDataID,sourceName:p.sourceName,placementCount:0});
   assets.get(assetKey).placementCount++;
  }
 }
 return {version:1,coordinateSystem:'raw ADT MDDF/MODF position and rotation; not native Metin2 transforms',readyForNativePlacement:false,scope:'Top-level M2 and WMO only; excludes WMO embedded doodads, ground effects and game objects',assets:[...assets.values()],placements:[...unique.values()],unresolved,conflicts};
}
// Diagnostic position plan: raw ADT horizontal axes are converted exactly
// as M2Renderer/WMORenderer do, then projected onto makeGrid's positive
// local terrain axes. Do not treat this as the native AreaData convention.
function planObjectPositions(inventory,{sourceOrigin,verticalOrigin,mapSize,cmPerWowUnit=96,zOffsetCm=1000,sourceExtentCm=null}){
 if(inventory?.version!==1||!Array.isArray(inventory.placements)||!Array.isArray(inventory.unresolved)||!Array.isArray(inventory.conflicts))throw Error('Invalid source object inventory');
 if(!Array.isArray(sourceOrigin)||sourceOrigin.length!==2||!sourceOrigin.every(Number.isFinite)||!Number.isFinite(verticalOrigin)||!Array.isArray(mapSize)||mapSize.length!==2||!mapSize.every(n=>Number.isInteger(n)&&n>=1&&n<=256)||!Number.isInteger(cmPerWowUnit)||cmPerWowUnit<60||cmPerWowUnit>110||zOffsetCm!==1000||(cmPerWowUnit!==96&&sourceExtentCm===null))throw Error('Invalid terrain origin for object plan');
 const base=51200/3,sectorCm=25600,extent=sourceExtentCm??mapSize.map(n=>n*sectorCm);
 if(!Array.isArray(extent)||extent.length!==2||!extent.every((v,i)=>Number.isFinite(v)&&v>0&&v<=mapSize[i]*sectorCm))throw Error('Invalid source extent');
 const conflicted=new Set(inventory.conflicts.map(c=>c.key)),seen=new Set(),positions=[],outside=[],blocked=[];
 for(const p of inventory.placements){
  if(!['M2','WMO'].includes(p.type)||!uint(p.uniqueId,0xffffffff)||!uint(p.fileDataID,0xffffffff)||!p.fileDataID||!uint(p.scaleRaw,65535))throw Error('Invalid object inventory placement');
  const key=p.type+':'+p.uniqueId;
  if(seen.has(key))throw Error('Duplicate object inventory placement '+key);
  seen.add(key);
  const [px,py,pz]=vec3(p.position);
  const x=(sourceOrigin[0]-(base-px))*cmPerWowUnit;
  const y=(sourceOrigin[1]-(base-pz))*cmPerWowUnit;
  const z=(py-verticalOrigin)*cmPerWowUnit+zOffsetCm;
  const record={type:p.type,uniqueId:p.uniqueId,fileDataID:p.fileDataID,mapLocalCm:[x,y,z],sourceRotation:vec3(p.rotation),scaleRaw:p.scaleRaw};
  if(conflicted.has(key)){blocked.push({...record,reason:'Conflicting source records'});continue;}
  // Use half-open bounds and preserve off-map origins for review (a large
  // WMO can intersect the selection even when its origin is outside).
  if(x<0||y<0||x>=extent[0]||y>=extent[1]){outside.push(record);continue;}
  positions.push({...record,sector:[Math.floor(x/sectorCm),Math.floor(y/sectorCm)]});
 }
 return {version:1,readyForNativePlacement:false,coordinateSystem:'Positive map-local terrain X/Y and absolute converted Z, cm; not AreaData coordinates',sourceOrigin,verticalOrigin,mapSize,...(cmPerWowUnit!==96?{cmPerWowUnit,sourceExtentCm:extent}:{}),positions,outside,blocked,unresolvedCount:inventory.unresolved.length};
}
module.exports={sourcePlacements,buildObjectInventory,planObjectPositions};
