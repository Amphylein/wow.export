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
module.exports={sourcePlacements,buildObjectInventory};
