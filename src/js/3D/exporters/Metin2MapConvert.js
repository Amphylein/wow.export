"use strict";
const {mapCapabilities,requireModelImport}=require("./Metin2MapCapabilities");
// Native Metin2 terrain MVP, modern split ADT v18; no external dependencies.
function chunks(bytes,start=0,end=bytes.byteLength){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength), out=[];
 for(let p=start;p<end;){if(p+8>end)throw Error("truncated chunk header at "+p);
 const tag=String.fromCharCode(bytes[p+3],bytes[p+2],bytes[p+1],bytes[p]),n=v.getUint32(p+4,true);
 if(p+8+n>end)throw Error("truncated "+tag+" at "+p);
 out.push({tag,start:p+8,end:p+8+n,size:n});p+=8+n;}
 return out;
}

function parseRoot(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),root=chunks(bytes),version=root.find(c=>c.tag==="MVER");
 if(!version||version.size!==4||v.getUint32(version.start,true)!==18)throw Error("expected ADT v18");
 const out=[];
 for(const c of root.filter(c=>c.tag==="MCNK")){
 if(c.size<128)throw Error("short MCNK");
 const subs=chunks(bytes,c.start+128,c.end),h=subs.find(x=>x.tag==="MCVT"),color=subs.find(x=>x.tag==="MCCV");
 if(color&&color.size!==145*4)throw Error("invalid MCCV vertex color size");
 if(!h||h.size!==580)throw Error("missing MCVT (split retail ADT required)");
 const a=Array.from({length:145},(_,i)=>v.getFloat32(h.start+i*4,true)+v.getFloat32(c.start+112,true));
 const x=v.getFloat32(c.start+108,true),y=v.getFloat32(c.start+104,true);
 if(![x,y,...a].every(Number.isFinite))throw Error("non-finite terrain");
 out.push({x,y,h:a,vertexColors:color?new Uint8Array(bytes.subarray(color.start,color.end)):null,sourceIndex:out.length,indexX:v.getUint32(c.start+4,true),indexY:v.getUint32(c.start+8,true),holesLow:v.getUint16(c.start+60,true),flags:v.getUint32(c.start,true),holesHigh:Array.from(bytes.subarray(c.start+20,c.start+28))});
 }
 if(out.length!==256)throw Error("expected 256 root MCNK chunks, got "+out.length);
 return out;
}

function readAlpha(bytes,offset,limit,compressed,big){
 if(offset<0||limit>bytes.length||offset>=limit)throw Error("invalid MCAL bounds");
 const out=new Uint8Array(4096);
 if(compressed){let p=offset,i=0;while(i<4096){if(p>=limit)throw Error("short RLE");const tag=bytes[p++],n=tag&127;if(!n||i+n>4096)throw Error("invalid RLE run");if(tag&128){if(p>=limit)throw Error("short RLE value");out.fill(bytes[p++],i,i+n);}else{if(p+n>limit)throw Error("short literal");out.set(bytes.subarray(p,p+n),i);p+=n;}i+=n;}}
 else if(big){if(offset+4096>limit)throw Error("short 8-bit alpha");out.set(bytes.subarray(offset,offset+4096));}
 else{if(offset+2048>limit)throw Error("short 4-bit alpha");for(let i=0;i<2048;i++){const b=bytes[offset+i];out[i*2]=(b&15)*17;out[i*2+1]=(b>>4)*17;}}
 return out;
}

function parseTextures(bytes,big){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),root=chunks(bytes),mdid=root.find(c=>c.tag==="MDID");
 if(!mdid||mdid.size%4)throw Error("MDID FileDataIDs required (modern split ADT)");
 const ids=Array.from({length:mdid.size/4},(_,i)=>v.getUint32(mdid.start+i*4,true));
 const mtxp=root.find(c=>c.tag==="MTXP");
 if(mtxp&&mtxp.size%16)throw Error("invalid MTXP material records");
 const mhid=root.find(c=>c.tag==="MHID");
 if(mhid&&mhid.size%4)throw Error("invalid MHID");
 const params=ids.map((_,i)=>{
  const p=mtxp&&i<mtxp.size/16?mtxp.start+i*16:null;
  return {materialFlags:p===null?0:v.getUint32(p,true),heightScale:p===null?0:v.getFloat32(p+4,true),heightOffset:p===null?1:v.getFloat32(p+8,true),heightFileDataID:mhid&&i<mhid.size/4?v.getUint32(mhid.start+i*4,true):0};
 });
 const scales=params.map(p=>8/2**((p.materialFlags&0xf0)>>4));
 const out=root.filter(c=>c.tag==="MCNK").map(c=>{
 const subs=chunks(bytes,c.start,c.end),l=subs.find(c=>c.tag==="MCLY"),a=subs.find(c=>c.tag==="MCAL");
 if(!l||!l.size||l.size%16)throw Error("invalid MCLY");
 const layers=Array.from({length:l.size/16},(_,i)=>{const p=l.start+i*16,textureIndex=v.getUint32(p,true),id=ids[textureIndex];if(!id)throw Error("invalid texture ID");return {id,uvScale:scales[textureIndex],...params[textureIndex],flags:v.getUint32(p+4,true),offset:v.getUint32(p+8,true),effectID:v.getInt32(p+12,true)};});
 for(let i=1;i<layers.length;i++){if(!a)throw Error("missing MCAL");const item=layers[i],end=i+1<layers.length?layers[i+1].offset:a.size;item.alpha=readAlpha(bytes.subarray(a.start,a.end),item.offset,end,!!(item.flags&512),big);}
 return layers;
 });
 if(out.length!==256)throw Error("expected 256 texture MCNK chunks");
 return out;
}

function worldScale(value=96){
 const n=Number(value);
 if(!Number.isInteger(n)||n<60||n>110)throw Error("World scale must be an integer from 60 to 110 cm/WoW unit");
 return n;
}
function makeGrid(all,cmPerWowUnit=96){
 cmPerWowUnit=worldScale(cmPerWowUnit);
 if(!all.length)throw Error("no ADT data");
 const step=100/3,grid=new Map();
 let maxX=-Infinity,maxY=-Infinity;for(const c of all){maxX=Math.max(maxX,c.x);maxY=Math.max(maxY,c.y);}
 let nx=0,ny=0,minH=Infinity,maxH=-Infinity,holes=0;
 for(const c of all){
 const fx=(maxX-c.x)/step,fy=(maxY-c.y)/step,x=Math.round(fx),y=Math.round(fy);
 if(Math.abs(x-fx)>0.01||Math.abs(y-fy)>0.01)throw Error("misaligned MCNK positions");
 const key=x+","+y;if(grid.has(key))throw Error("overlapping ADT chunks "+key);
 grid.set(key,c);nx=Math.max(nx,x+1);ny=Math.max(ny,y+1);
 for(const h of c.h){minH=Math.min(minH,h);maxH=Math.max(maxH,h);}
 if(c.holesLow||(c.flags&0x10000&&c.holesHigh.some(Boolean)))holes++;
 }
 if(nx%16||ny%16||grid.size!==nx*ny)throw Error("select a complete rectangular set of ADT tiles");
 const extentCm=[nx*100*cmPerWowUnit/3,ny*100*cmPerWowUnit/3];
 const countX=Math.ceil(extentCm[0]/25600),countY=Math.ceil(extentCm[1]/25600);
 if(countX>256||countY>256)throw Error("map exceeds nominal Metin2 limit");
 return {grid,nx,ny,countX,countY,minH,maxH,holes,maxX,maxY,cmPerWowUnit,extentCm};
}

function sampleHeight(c,x,y){
 // MCVT has alternating 9 corner and 8 center vertices. Use its four triangles.
 const ix=Math.min(7,Math.floor(x)),iy=Math.min(7,Math.floor(y)),u=x-ix,v=y-iy;
 const a=c.h[iy*17+ix],b=c.h[iy*17+ix+1],d=c.h[(iy+1)*17+ix],e=c.h[(iy+1)*17+ix+1],m=c.h[iy*17+9+ix];
 if(v<=u&&v<=1-u)return a*(1-u-v)+b*(u-v)+m*2*v;
 if(u>=v&&u>=1-v)return b*(u-v)+e*(u+v-1)+m*2*(1-u);
 if(v>=u&&v>=1-u)return d*(v-u)+e*(u+v-1)+m*2*(1-v);
 return a*(1-u-v)+d*(v-u)+m*2*u;
}

function at(g,x,y,perChunk){
 const clamp=(n,max)=>Math.min(max,Math.max(0,n));
 const ratio=96/(g.cmPerWowUnit??96);
 x=clamp(x*ratio,g.nx*perChunk);y=clamp(y*ratio,g.ny*perChunk);
 const cx=Math.min(g.nx-1,Math.floor(x/perChunk)),cy=Math.min(g.ny-1,Math.floor(y/perChunk));
 return {c:g.grid.get(cx+","+cy),u:(x-cx*perChunk)/perChunk,v:(y-cy*perChunk)/perChunk};
}

function nativeHeight(g,sx,sy,scale){
 const data=new Uint8Array(131*131*2),view=new DataView(data.buffer);
 for(let y=-1;y<=129;y++)for(let x=-1;x<=129;x++){
 const {c,u,v}=at(g,sx*128+x,sy*128+y,16);
 const z=(sampleHeight(c,u*8,v*8)-g.minH)*(g.cmPerWowUnit??96)+1000;
 const raw=Math.round(z/scale);
 if(raw<0||raw>65535)throw Error("height out of range");
 view.setUint16(((y+1)*131+x+1)*2,raw,true);
 }return data;
}

// Each native 1 m tile covers a 2x2 block of the 64x64 MCAL
// samples in a 32 m MCNK. Integrate sequential alpha weights, then select
// the dominant material; repeated diffuse IDs contribute to the same weight.
function dominant(c,u,v){
 if(!c.layers?.length)throw Error("missing texture layers");
 const x=Math.min(62,Math.max(0,Math.floor(u*32)*2)),y=Math.min(62,Math.max(0,Math.floor(v*32)*2));
 const weights=new Map();
 for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
  let remaining=1;
  for(let i=c.layers.length-1;i>=0;i--){
   const l=c.layers[i],a=i===0?1:l.alpha[(y+dy)*64+x+dx]/255,w=a*remaining;
   remaining*=1-a;weights.set(l.id,(weights.get(l.id)||0)+w);
  }
 }
 let best=-1,id=0;
 for(const [key,w] of weights)if(w>best){best=w;id=key;}
 return id;
}

// Exact source alpha-texel area integration for the non-aligned native grid.
function scaledDominant(g,x,y){
 const unit=64*3/(g.cmPerWowUnit*100)*100; // native 100 cm tile to alpha texels
 const weights=new Map(),add=(ix,iy,w)=>{
  ix=Math.max(0,Math.min(g.nx*64-1,ix));iy=Math.max(0,Math.min(g.ny*64-1,iy));
  const c=g.grid.get(Math.floor(ix/64)+","+Math.floor(iy/64));
  let remaining=1;
  for(let k=c.layers.length-1;k>=0;k--){
   const l=c.layers[k],a=k===0?1:l.alpha[(iy%64)*64+ix%64]/255;
   weights.set(l.id,(weights.get(l.id)||0)+w*a*remaining);remaining*=1-a;
  }
 };
 const x0=x*unit,y0=y*unit,x1=(x+1)*unit,y1=(y+1)*unit;
 for(let iy=Math.floor(y0);iy<Math.ceil(y1);iy++)for(let ix=Math.floor(x0);ix<Math.ceil(x1);ix++){
  const w=(Math.min(x1,ix+1)-Math.max(x0,ix))*(Math.min(y1,iy+1)-Math.max(y0,iy));
  if(w>0)add(ix,iy,w);
 }
 let best=-1,id=0;for(const [k,w] of weights)if(w>best){best=w;id=k;}return id;
}
function nativeTiles(g,sx,sy,mapping){
 const data=new Uint8Array(258*258);
 for(let y=-1;y<=256;y++)for(let x=-1;x<=256;x++){
 const {c,u,v}=at(g,sx*256+x+0.5,sy*256+y+0.5,32),id=(g.cmPerWowUnit??96)===96?dominant(c,u,v):scaledDominant(g,sx*256+x,sy*256+y),idx=mapping[String(id)];
 if(!Number.isInteger(idx)||idx<1||idx>255)throw Error("missing/invalid native texture index for FileDataID "+id);
 data[(y+1)*258+x+1]=idx;
 }return data;
}

function parseFlatLiquids(bytes,rootChunks,allowedTypes){
 const top=chunks(bytes).find(c=>c.tag==="MH2O");
 if(!top)return {imported:0,skipped:0,types:{},byType:{}};
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),base=top.start,len=top.size;
 if(len<3072)throw Error("short MH2O");
 const types={},byType={},summary={imported:0,skipped:0,types,byType};
 const bound=(offset,size)=>{if(offset<3072||size<0||offset+size>len)throw Error("invalid MH2O offset");return base+offset;};
 // Header slots are in row-major indexY/indexX order, not file order.
 for(const c of rootChunks){
 if(![c.indexX,c.indexY].every(i=>Number.isInteger(i)&&i>=0&&i<16))throw Error("invalid MH2O MCNK index");
 const slot=c.indexY*16+c.indexX;
 const hp=base+slot*12,n=v.getUint32(hp+4,true);
 if(!n)continue;
 if(n>64)throw Error("excessive MH2O layers");
 const start=bound(v.getUint32(hp,true),n*24);
 c.water=[];
 for(let j=0;j<n;j++){
 const p=start+j*24,type=v.getUint16(p,true),lo=v.getFloat32(p+4,true),hi=v.getFloat32(p+8,true);
 types[type]=(types[type]||0)+1;
 const stats=byType[type]||=( {flat:0,nonFlat:0,invalidDimensions:0,empty:0,unselected:0,imported:0} );
 const liquidObject=v.getUint16(p+2,true),bm=v.getUint32(p+16,true);
 // Match ADTLoader: legacy vertex-format identifiers imply full chunk dimensions.
 const x=liquidObject<=41?0:bytes[p+12],y=liquidObject<=41?0:bytes[p+13],w=liquidObject<=41?8:bytes[p+14],h=liquidObject<=41?8:bytes[p+15];
 if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<lo)throw Error("invalid liquid height");
 if(hi-lo>0.01){stats.nonFlat++;summary.skipped++;continue;}
 if(!w||!h||x+w>8||y+h>8){stats.invalidDimensions++;summary.skipped++;continue;}
 const b=bm?bound(bm,Math.ceil(w*h/8)):0;
 const mask=new Uint8Array(64);
 for(let yy=0;yy<h;yy++)for(let xx=0;xx<w;xx++){
 const bit=yy*w+xx;if(!bm||(bytes[b+(bit>>3)]&(1<<(bit&7))))mask[(y+yy)*8+x+xx]=1;
 }
 if(!mask.some(Boolean)){stats.empty++;summary.skipped++;continue;}
 stats.flat++;
 if(!allowedTypes.includes(type)){stats.unselected++;summary.skipped++;continue;}
 c.water.push({height:(lo+hi)/2,mask});stats.imported++;summary.imported++;
 }
 }
 return summary;
}

function nativeWater(g,sx,sy,scale){
 const cells=new Uint8Array(128*128).fill(255),levels=[],index=new Map();
 for(let y=0;y<128;y++)for(let x=0;x<128;x++){
 if(g.extentCm&&((sx*128+x+.5)*200>=g.extentCm[0]||(sy*128+y+.5)*200>=g.extentCm[1]))continue;
 const {c,u,v}=at(g,sx*128+x+.5,sy*128+y+.5,16);
 const bit=Math.min(7,Math.floor(v*8))*8+Math.min(7,Math.floor(u*8));
 let height=-Infinity;
 for(const layer of c.water||[])if(layer.mask[bit])height=Math.max(height,layer.height);
 if(!Number.isFinite(height))continue;
 const raw=Math.round(((height-g.minH)*(g.cmPerWowUnit??96)+1000)/scale);
 if(raw<0||raw>65535)throw Error("water height outside native WORD range");
 if(!index.has(raw)){if(levels.length>=255)throw Error("too many native water levels");index.set(raw,levels.length);levels.push(raw);}
 cells[y*128+x]=index.get(raw);
 }
 const data=new Uint8Array(7+cells.length+levels.length*4),d=new DataView(data.buffer);
 d.setUint16(0,5426,true);d.setUint16(2,128,true);d.setUint16(4,128,true);data[6]=levels.length;data.set(cells,7);
 levels.forEach((v,i)=>d.setInt32(7+cells.length+i*4,v,true));
 return {data,cells,count:levels.length};
}

function waterAttributes(bytes,cells){
 if(bytes.length!==6+256*256)throw Error("wrong attr.atr size");
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(d.getUint16(0,true)!==2634||d.getUint16(2,true)!==256||d.getUint16(4,true)!==256)throw Error("wrong attr.atr header");
 const out=new Uint8Array(bytes);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){const i=6+y*256+x;out[i]=(out[i]&~2)|(cells[(y>>1)*128+(x>>1)]===255?0:2);}
 return out;
}
// Mark native 1 m attribute cells intersecting padded space as blocked; no invented water.
function paddingAttributes(bytes,g,sx,sy){
 if(g.cmPerWowUnit===96)return bytes;
 const out=new Uint8Array(bytes);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++)if((sx*256+x+1)*100>g.extentCm[0]||(sy*256+y+1)*100>g.extentCm[1])out[6+y*256+x]=(out[6+y*256+x]&~2)|1;
 return out;
}
function blankMapSettings(countX,countY,textureSet,environment,scale,baseX=0,baseY=0){
 if(![countX,countY].every(n=>Number.isInteger(n)&&n>=1&&n<=256))throw Error("invalid map dimensions");
 if(!/^textureset\\[a-z0-9_.-]+\.txt$/i.test(textureSet)||(environment!==undefined&&environment!==""&&!/^[a-z0-9_.-]+\.msenv$/i.test(environment)))throw Error("invalid native resource filename");
 if(!Number.isFinite(scale)||scale<=0||![baseX,baseY].every(n=>Number.isInteger(n)&&n>=0&&n<=4294967295))throw Error("invalid map height scale or base position");
 return ["ScriptType MapSetting","","CellScale\t200","HeightScale\t"+scale.toFixed(6),"ViewRadius\t128","MapSize\t"+countX+"\t"+countY,"BasePosition\t"+baseX+"\t"+baseY,"TextureSet\t"+textureSet,...(environment?["Environment\t"+environment]:[]),""].join("\r\n");
}

function blankSector(name){
 if(!/^\d{6}$/.test(name))throw Error("invalid sector name");
 const attr=new Uint8Array(6+256*256),av=new DataView(attr.buffer);
 av.setUint16(0,2634,true);av.setUint16(2,256,true);av.setUint16(4,256,true);
 const water=new Uint8Array(7+128*128).fill(255),wv=new DataView(water.buffer);
 wv.setUint16(0,5426,true);wv.setUint16(2,128,true);wv.setUint16(4,128,true);water[6]=0;
 return {"AreaProperty.txt":'ScriptType AreaProperty\r\n\r\nAreaName "'+name+'"\r\n\r\nNumWater 0\r\n',"AreaData.txt":"AreaDataFile\r\n\r\nObjectCount 0\r\n","AreaAmbienceData.txt":"AreaAmbienceDataFile\r\n\r\nObjectCount 0\r\n","attr.atr":attr,"water.wtr":water};
}
function validateBundleTextureSet(text,entries,mapping,prefix){
 if(!Array.isArray(entries)||!entries.length||entries.length>255||!mapping||typeof mapping!=="object"||Array.isArray(mapping))throw Error("invalid bundle texture inventory");
 if(!/^d:\/ymir work\/[a-z0-9_ /-]+$/i.test(prefix)||prefix.split("/").some(part=>part==="."||part==="..")||prefix.endsWith("/"))throw Error("invalid bundle game texture prefix");
 const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines.shift()!=="TextureSet"||lines.shift()!=="TextureCount "+entries.length)throw Error("TextureSet count mismatch");
 const paths=new Map();
 for(let i=1;i<=entries.length;i++){
  const tag="Texture"+String(i).padStart(3,"0");
  if(lines.shift()!=="Start "+tag)throw Error("missing "+tag);
  const match=/^"([^"\r\n]+)"$/.exec(lines.shift()||"");if(!match)throw Error("invalid path in "+tag);
  const values=lines.splice(0,7);if(values.length!==7||values.some(v=>!v||!Number.isFinite(Number(v)))||lines.shift()!=="End "+tag)throw Error("invalid fields in "+tag);
  paths.set(i,match[1]);
 }
 if(lines.length)throw Error("unexpected TextureSet entries");
 const ids=new Set(),names=new Set(),indices=new Set();
 for(const entry of entries){
  if(!Number.isSafeInteger(entry.sourceFileDataID)||entry.sourceFileDataID<=0||ids.has(entry.sourceFileDataID)||typeof entry.file!=="string"||!(/^[a-z0-9_-]+\.dds$/i.test(entry.file))||names.has(entry.file.toLowerCase()))throw Error("duplicate or invalid bundle DDS identity");
  const idx=mapping[entry.sourceFileDataID];
  if(!Number.isInteger(idx)||indices.has(idx)||paths.get(idx)!==prefix+"/"+entry.file)throw Error("TextureSet path/index does not match FileDataID "+entry.sourceFileDataID);
  ids.add(entry.sourceFileDataID);names.add(entry.file.toLowerCase());indices.add(idx);
 }
 if(Object.keys(mapping).length!==entries.length)throw Error("unexpected bundle texture mapping");
}

// Legacy bundles used a constant UV scale of 1. Recover material frequencies
// from their saved tex0 ADTs without modifying the input bundle or DDS files.
function refreshLegacyTextureSet(text,all,entries,mapping,prefix){
 validateBundleTextureSet(text,entries,mapping,prefix);
 const counts=new Map();
 for(const c of all)for(const l of c.layers||[]){
  if(!Number.isFinite(l.uvScale)||l.uvScale<=0||l.uvScale>8)throw Error("invalid source UV scale");
  if(!counts.has(l.id))counts.set(l.id,new Map());
  const m=counts.get(l.id);m.set(l.uvScale,(m.get(l.uvScale)||0)+1);
 }
 const scales={},conflicts=[],byIndex=new Map();
 for(const e of entries){
  const ranked=[...(counts.get(e.sourceFileDataID)||[])].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
  if(!ranked.length)throw Error("bundle texture has no source layer "+e.sourceFileDataID);
  scales[e.sourceFileDataID]=ranked[0][0];byIndex.set(mapping[e.sourceFileDataID],ranked[0][0]);
  if(ranked.length>1)conflicts.push({sourceFileDataID:e.sourceFileDataID,chosen:ranked[0][0],observed:ranked.map(([scale,count])=>({scale,count}))});
 }
 // Preserve offsets, splat settings, paths and entry indices; change only U/V.
 const lines=text.split(/\r?\n/);let changed=false;
 for(let i=0;i<lines.length;i++){
  const m=/^Start Texture(\d{3})$/.exec(lines[i].trim());
  if(!m)continue;
  const scale=byIndex.get(Number(m[1]));
  let values=0;
  for(let j=i+1;j<lines.length&&values<3;j++){
   if(!lines[j].trim())continue;
   if(values>0&&Number(lines[j].trim())!==scale){
    lines[j]=(lines[j].match(/^\s*/)[0]||"    ")+scale.toFixed(9);changed=true;
   }
   values++;
  }
 }
 const updated=changed?lines.join("\r\n"):text;
 validateBundleTextureSet(updated,entries,mapping,prefix);
 return {text:updated,scales,conflicts,changed};
}

function scaleTextureSet(text,cm){
 if(cm===96)return text;
 const lines=text.split(/\r?\n/);
 for(let i=0;i<lines.length;i++)if(/^Start Texture\d{3}$/.test(lines[i].trim())){
  let fields=0;
  for(let j=i+1;j<lines.length&&fields<3;j++){
   if(!lines[j].trim())continue;
   if(fields>0){const value=Number(lines[j].trim())*96/cm;if(!Number.isFinite(value)||value<=0)throw Error("Invalid scaled UV");lines[j]=(lines[j].match(/^\s*/)[0]||"    ")+value.toFixed(9);}
   fields++;
  }
 }
 return lines.join("\r\n");
}
function waterRange(g,all){
 let lo=g.minH,hi=g.maxH;
 for(const c of all)for(const layer of c.water||[]){
 if(layer.mask.some(Boolean)){lo=Math.min(lo,layer.height);hi=Math.max(hi,layer.height);}
 }
 return {lo,hi};
}
function selftest(){
 const all=[];
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){const h=[];for(let r=0;r<17;r++)for(let j=0;j<(r%2?8:9);j++)h.push(x*8+j+(r%2?.5:0)+2*(y*8+r/2));all.push({x:-x*100/3,y:-y*100/3,h,holesLow:0,flags:0,layers:[{id:7},{id:8,alpha:new Uint8Array(4096).fill(x>=8?255:0)}]});}
 const g=makeGrid(all);if(g.countX!==2||g.countY!==2)throw Error("map dimensions");
 // Exercise the non-aligned sampling paths and retain exact legacy seams.
 for(const cm of [80,85,90,96,100]){
  const scaled=makeGrid(all,cm),extent=16*100*cm/3;
  if(scaled.countX!==Math.ceil(extent/25600)||scaled.extentCm[0]!==extent)throw Error("scaled map dimensions");
  const a=nativeHeight(scaled,0,0,1),b=nativeHeight(scaled,1,0,1),d=nativeHeight(scaled,0,1,1);
  const height=(data,x,y)=>new DataView(data.buffer).getUint16(((y+1)*131+x+1)*2,true);
  for(let j=-1;j<=129;j++)for(let k=127;k<=129;k++){
   if(height(a,k,j)!==height(b,k-128,j)||height(a,j,k)!==height(d,j,k-128))throw Error("scaled height seam "+cm);
  }
  const ta=nativeTiles(scaled,0,0,{"7":1,"8":2}),tb=nativeTiles(scaled,1,0,{"7":1,"8":2}),td=nativeTiles(scaled,0,1,{"7":1,"8":2});
  for(let j=0;j<258;j++){
   if(ta[j*258+256]!==tb[j*258]||ta[j*258+257]!==tb[j*258+1]||ta[256*258+j]!==td[j]||ta[257*258+j]!==td[258+j])throw Error("scaled texture seam "+cm);
  }
  const first=all[0];first.water=[{height:20,mask:new Uint8Array(64).fill(1)}];
  const w=nativeWater(scaled,0,0,1),wv=new DataView(w.data.buffer);
  if(w.cells[0]!==0||wv.getInt32(7+128*128,true)!==20*cm+1000)throw Error("scaled water height");
  delete first.water;
  const edge=all.at(-1);edge.water=[{height:20,mask:new Uint8Array(64).fill(1)}];
  const last=nativeWater(scaled,scaled.countX-1,scaled.countY-1,1);
  if(cm!==96&&last.cells[16383]!==255)throw Error("water in padding");
  delete edge.water;
  const attrs=paddingAttributes(blankSector("000000")["attr.atr"],scaled,scaled.countX-1,scaled.countY-1);
  if((attrs[6+65535]&1)!==(cm===96?0:1))throw Error("scaled padding attrs");
 }
 const scale=1, a=new DataView(nativeHeight(g,0,0,scale).buffer),b=new DataView(nativeHeight(g,1,0,scale).buffer);
 const h=(v,x,y)=>v.getUint16(((y+1)*131+x+1)*2,true);
 for(let y=-1;y<=129;y++)for(let x=127;x<=129;x++)if(h(a,x,y)!==h(b,x-128,y))throw Error("sector seam");
 if(h(a,0,0)!==1000||h(a,2,0)!==1096||h(a,0,2)!==1192)throw Error("height orientation");
 const t=nativeTiles(g,0,0,{"7":1,"8":2}),t2=nativeTiles(g,1,0,{"7":1,"8":2});
 if(t[1*258+1]!==1||t2[1*258+1]!==2)throw Error("texture orientation");
 // A single high alpha texel must not dominate a mostly base-covered tile.
 const sparse=new Uint8Array(4096);sparse[65]=255;
 const mixed={layers:[{id:7},{id:8,alpha:sparse}]};
 if(dominant(mixed,1/64,1/64)!==7)throw Error("MCAL area filter");
 sparse[0]=255;sparse[1]=255;
 if(dominant(mixed,1/64,1/64)!==8)throw Error("MCAL majority coverage");
 const repeated={layers:[{id:7},{id:8,alpha:new Uint8Array(4096).fill(100)},{id:7,alpha:new Uint8Array(4096).fill(80)}]};
 if(dominant(repeated,1/64,1/64)!==7)throw Error("MCAL repeated diffuse ID");
 const directional=new Uint8Array(4096);for(let y=0;y<64;y++)for(let x=32;x<64;x++)directional[y*64+x]=255;
 const dir={layers:[{id:7},{id:8,alpha:directional}]};
 if(dominant(dir,.75,.25)!==8||dominant(dir,.25,.75)!==7)throw Error("MCAL axis orientation");
 const eastTexture=nativeTiles(g,1,0,{"7":1,"8":2}),southTexture=nativeTiles(g,0,1,{"7":1,"8":2});
 for(let i=0;i<258;i++){
  if(t[i*258+256]!==eastTexture[i*258]||t[i*258+257]!==eastTexture[i*258+1])throw Error("horizontal texture seam");
  if(t[256*258+i]!==southTexture[i]||t[257*258+i]!==southTexture[258+i])throw Error("vertical texture seam");
 }
 const packed=new Uint8Array(2048).fill(0xf1),alpha=readAlpha(packed,0,packed.length,false,false);
 if(alpha[0]!==17||alpha[1]!==255)throw Error("4-bit alpha");
 const rle=[];for(let i=0;i<32;i++)rle.push(255,123);rle.push(160,123);const dec=readAlpha(Uint8Array.from(rle),0,rle.length,true,true);if(dec[4095]!==123)throw Error("RLE alpha");
 // Missing chunk must fail, rather than silently fabricate terrain.
 let rejected=false;try{makeGrid(all.slice(1));}catch(e){rejected=true;}if(!rejected)throw Error("missing chunk accepted");

 // Binary fixtures exercise actual little-endian split ADT decoding.
 const join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}return out;};
 const block=(tag,data)=>{const head=new Uint8Array(8),v=new DataView(head.buffer);for(let i=0;i<4;i++)head[i]=tag.charCodeAt(3-i);v.setUint32(4,data.length,true);return join([head,data]);};
 const version=new Uint8Array(4);new DataView(version.buffer).setUint32(0,18,true);
 const roots=[block("MVER",version)],texs=[block("MVER",version)];
 const params=new Uint8Array(32);new DataView(params.buffer).setUint32(16,0x10,true);texs.push(block("MTXP",params));
 const mdid=new Uint8Array(8);const ids=new DataView(mdid.buffer);ids.setUint32(0,7,true);ids.setUint32(4,8,true);texs.push(block("MDID",mdid));
 for(const c of all){
 const header=new Uint8Array(128),hdr=new DataView(header.buffer);hdr.setFloat32(104,c.y,true);hdr.setFloat32(108,c.x,true);hdr.setFloat32(112,12,true);
 const hv=new Uint8Array(580),hvView=new DataView(hv.buffer);for(let i=0;i<145;i++)hvView.setFloat32(i*4,c.h[i]-12,true);
 roots.push(block("MCNK",join([header,block("MCVT",hv)])));
 const layers=new Uint8Array(32),lv=new DataView(layers.buffer);lv.setUint32(16,1,true);
 texs.push(block("MCNK",join([block("MCLY",layers),block("MCAL",c.layers[1].alpha)])));
 }
 const decoded=parseRoot(join(roots)),textureLayers=parseTextures(join(texs),true);
 if(decoded.length!==256||decoded[1].h[0]!==8||textureLayers[8][1].id!==8||textureLayers[8][1].alpha[0]!==255||textureLayers[8][0].uvScale!==8||textureLayers[8][1].uvScale!==4)throw Error("binary fixture parsing");
 for(let i=0;i<decoded.length;i++)decoded[i].layers=textureLayers[i];
 const binaryGrid=makeGrid(decoded),binaryHeight=nativeHeight(binaryGrid,0,0,1);
 if(!binaryHeight.every((v,i)=>v===new Uint8Array(a.buffer)[i]))throw Error("binary fixture height round trip");
 const south=new DataView(nativeHeight(g,0,1,1).buffer);
 for(let y=127;y<=129;y++)for(let x=-1;x<=129;x++)if(h(a,x,y)!==h(south,x,y-128))throw Error("vertical seam");
 const doubleGrid=makeGrid(all.concat(all.map(c=>({...c,x:c.x-1600/3,h:c.h.map(h=>h+128)}))));
 if(doubleGrid.countX!==4||doubleGrid.countY!==2)throw Error("multiple ADT dimensions");
 const west=new DataView(nativeHeight(doubleGrid,1,0,1).buffer),east=new DataView(nativeHeight(doubleGrid,2,0,1).buffer);
 for(let y=-1;y<=129;y++)for(let x=127;x<=129;x++)if(h(west,x,y)!==h(east,x-128,y))throw Error("ADT boundary seam");

 const mh=new Uint8Array(3072+24+1),mv=new DataView(mh.buffer);
 mv.setUint32(0,3072,true);mv.setUint32(4,1,true);mv.setUint16(3072,1,true);mv.setUint16(3074,42,true);mv.setFloat32(3076,10,true);mv.setFloat32(3080,10,true);mh[3086]=2;mh[3087]=2;mv.setUint32(3088,3096,true);mh[3096]=5;
 const summary=parseFlatLiquids(block("MH2O",mh),[{indexX:0,indexY:0,water:[]}],[1]);
 if(summary.imported!==1||summary.byType[1].flat!==1||summary.byType[1].imported!==1)throw Error("MH2O fixture");
 const diagnostic=parseFlatLiquids(block("MH2O",mh),[{indexX:0,indexY:0}],[]);
 if(diagnostic.imported!==0||diagnostic.skipped!==1||diagnostic.byType[1].flat!==1||diagnostic.byType[1].unselected!==1)throw Error("MH2O unselected diagnostic");
 mv.setFloat32(3080,12,true);
 const slope=parseFlatLiquids(block("MH2O",mh),[{indexX:0,indexY:0}],[1]);
 if(slope.byType[1].nonFlat!==1||slope.byType[1].flat!==0||slope.imported!==0)throw Error("MH2O slope diagnostic");
 mv.setFloat32(3080,10,true);mh[3096]=0;
 const empty=parseFlatLiquids(block("MH2O",mh),[{indexX:0,indexY:0}],[1]);
 if(empty.byType[1].empty!==1||empty.byType[1].flat!==0||empty.imported!==0)throw Error("MH2O empty diagnostic");
 mh[3096]=5;mh[3086]=9;
 const invalid=parseFlatLiquids(block("MH2O",mh),[{indexX:0,indexY:0}],[1]);
 if(invalid.byType[1].invalidDimensions!==1||invalid.imported!==0)throw Error("MH2O dimensions diagnostic");
 mh[3086]=2;
 const dry=parseFlatLiquids(block("MVER",version),[],[]);
 if(Object.keys(dry.byType).length||dry.imported||dry.skipped)throw Error("dry ADT diagnostic");
 const legacy=new Uint8Array(3072+24+8),legacyView=new DataView(legacy.buffer);
 legacyView.setUint32(0,3072,true);legacyView.setUint32(4,1,true);
 legacyView.setUint16(3072,2,true);legacyView.setUint16(3074,2,true);
 legacyView.setUint32(3088,3096,true);legacy[3096]=1;legacy[3103]=128;
 const lc={indexX:0,indexY:0};
 if(parseFlatLiquids(block("MH2O",legacy),[lc],[2]).imported!==1||lc.water[0].mask.reduce((a,b)=>a+b,0)!==2||lc.water[0].mask[63]!==1)throw Error("legacy MH2O full chunk bitmap");
 legacyView.setUint32(3088,0,true);
 if(parseFlatLiquids(block("MH2O",legacy),[lc],[2]).imported!==1||!lc.water[0].mask.every(v=>v===1))throw Error("legacy MH2O implicit full chunk");
 legacyView.setUint32(3088,3103,true);
 let badLiquid=false;try{parseFlatLiquids(block("MH2O",legacy),[lc],[2]);}catch{badLiquid=true;}if(!badLiquid)throw Error("truncated legacy MH2O bitmap accepted");
 badLiquid=false;try{parseFlatLiquids(block("MH2O",legacy),[{indexX:16,indexY:0}],[2]);}catch{badLiquid=true;}if(!badLiquid)throw Error("invalid MH2O slot accepted");
 all[0].water=[{height:10,mask:Uint8Array.from({length:64},(_,i)=>i===0?1:0)}];
 const water=nativeWater(g,0,0,1),wv=new DataView(water.data.buffer);
 if(wv.getUint16(0,true)!==5426||water.count!==1||water.cells[0]!==0||water.cells[2]!==255||wv.getInt32(7+128*128,true)!==1960)throw Error("native water fixture");
 const atr=new Uint8Array(6+65536),av=new DataView(atr.buffer);av.setUint16(0,2634,true);av.setUint16(2,256,true);av.setUint16(4,256,true);atr[6]=4;
 const painted=waterAttributes(atr,water.cells);if(painted[6]!==6||painted[10]!==0)throw Error("water attr bits");
 const bs=blankMapSettings(8,8,"textureset\\wow_test.txt","test.msenv",0.5);
 if(!bs.includes("MapSize\t8\t8")||!bs.includes("TextureSet\ttextureset\\wow_test.txt"))throw Error("native map settings fixture");
 const noEnv=blankMapSettings(8,8,"textureset\\wow_test.txt",undefined,0.5);
 if(/^Environment\b/m.test(noEnv)||!/^Environment\ttest\.msenv/m.test(bs))throw Error("optional environment fixture");
 const blank=blankSector("001002");
 if(blank["attr.atr"].length!==65542||blank["water.wtr"].length!==16391||blank["water.wtr"][6]!==0||blank["water.wtr"][7]!==255||!blank["AreaProperty.txt"].includes('"001002"'))throw Error("native sector fixture");
 const prefix="d:/ymir work/terrain/wow";
 const sampleSet=["TextureSet","TextureCount 1","Start Texture001",'"'+prefix+'/grass_7.dds"',"1","1","0","0","1","0","0","End Texture001"].join("\n");
 validateBundleTextureSet(sampleSet,[{sourceFileDataID:7,file:"grass_7.dds"}],{7:1},prefix);
 const refreshed=refreshLegacyTextureSet(sampleSet,[{layers:[{id:7,uvScale:4}]},{layers:[{id:7,uvScale:4}]},{layers:[{id:7,uvScale:8}]}],[{sourceFileDataID:7,file:"grass_7.dds"}],{7:1},prefix);
 if(!refreshed.changed||refreshed.scales[7]!==4||refreshed.conflicts.length!==1||!refreshed.text.includes("4.000000000\r\n    4.000000000"))throw Error("legacy UV refresh fixture");
 if(refreshLegacyTextureSet(refreshed.text,[{layers:[{id:7,uvScale:4}]}],[{sourceFileDataID:7,file:"grass_7.dds"}],{7:1},prefix).changed)throw Error("UV refresh must be idempotent");
 let failed=false;try{validateBundleTextureSet(sampleSet,[{sourceFileDataID:7,file:"other_7.dds"}],{7:1},prefix);}catch{failed=true;}if(!failed)throw Error("TextureSet mismatch accepted");
 const limits=waterRange({minH:10,maxH:20},[{water:[{height:-20,mask:new Uint8Array([1])},{height:200,mask:new Uint8Array([1])}]}]);
 if(limits.lo!==-20||limits.hi!==200)throw Error("water global height range");
 return "PASS: legacy UV refresh, optional environment, MCAL area filter and texture seams, per-type MH2O diagnostics, bundle TextureSet integrity, native map skeleton, flat water and attr codec, binary ADT/tex0 parsing, map dimensions, horizontal/vertical/ADT seams, XY orientation, texture assignment, 4-bit/RLE decoding, missing chunk rejection";
}

const fs=require("node:fs"),path=require("node:path");
const {inspectDDS}=require("./Metin2DDSValidation");
const {planObjectPositions}=require("./Metin2MapObjects");
const {importNativeObjects}=require("./Metin2MapNativeObjects");
const {bundleCoverageIncomplete}=require("./Metin2MapAssets");

function readBundle(root){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,"terrain-bundle.json"),"utf8"));
 if(manifest.version!==1||manifest.rawDirectory!=="raw"||!/^[a-z0-9_-]+\.wdt$/i.test(manifest.wdt)||!/^textureset\\[a-z0-9_-]+\.txt$/i.test(manifest.textureSet))throw Error("invalid terrain bundle manifest");
 if(!/^d:\/ymir work\/[a-z0-9_ /-]+$/i.test(manifest.texturePrefix))throw Error("invalid bundle game texture prefix");
 const setName=manifest.textureSet.split("\\")[1],setFile=path.join(root,"textureset",setName),setText=fs.readFileSync(setFile,"utf8");
 const mapping=JSON.parse(fs.readFileSync(path.join(root,"texture-map.json"),"utf8"));
 validateBundleTextureSet(setText,manifest.dds,mapping,manifest.texturePrefix);
 const files=manifest.dds.map(e=>{
 if(!/^[a-z0-9_-]+\.dds$/i.test(e.file)||!Number.isInteger(e.sourceFileDataID)||!Number.isInteger(mapping[e.sourceFileDataID]))throw Error("invalid bundle DDS entry");
 const source=path.join(root,"dds",e.file),data=fs.readFileSync(source);
 let info;try{info=inspectDDS(data,"BC3_UNORM");}catch(error){throw Error("invalid bundle DDS "+e.file+": "+error.message);}
 for(const key of ["width","height","mips","format"])if(e[key]!==info[key])throw Error("bundle DDS metadata mismatch: "+e.file+" ("+key+")");
 const sha=require("node:crypto").createHash("sha256").update(data).digest("hex");
 if(sha!==e.sha256)throw Error("bundle DDS changed since export: "+e.file);
 if(!setText.includes('"'+manifest.texturePrefix+"/"+e.file+'"'))throw Error("TextureSet missing DDS "+e.file);
 return {source,name:e.file};
 });
 const ids=Object.keys(mapping);
 if(ids.length!==files.length||new Set(Object.values(mapping)).size!==files.length||Object.values(mapping).some(i=>i<1||i>files.length)||new Set(files.map(e=>e.name.toLowerCase())).size!==files.length)throw Error("invalid bundle texture mapping");
 let objectInventory=null;
 if(manifest.objectInventory){
 if(manifest.objectInventory.path!=="objects/inventory.json")throw Error("invalid object inventory path");
 objectInventory=JSON.parse(fs.readFileSync(path.join(root,"objects","inventory.json"),"utf8"));
 if(!Array.isArray(objectInventory.placements)||objectInventory.placements.length!==manifest.objectInventory.placementCount||!Array.isArray(objectInventory.unresolved)||objectInventory.unresolved.length!==manifest.objectInventory.unresolved||!Array.isArray(objectInventory.conflicts)||objectInventory.conflicts.length!==manifest.objectInventory.conflicts)throw Error("object inventory count mismatch");
 }
 return {root,manifest,setName,setFile,setText,files,objectInventory};
}
const {planTerrainDDS,installedEntries,remapTextureSet,fixedModelTextures,plainAncestors,readRegular}=require('./Metin2TerrainDDSMapping');
function installBundleFile(source,dest,created){
 fs.mkdirSync(path.dirname(dest),{recursive:true});
 if(fs.existsSync(dest)){
 if(!fs.lstatSync(dest).isFile()||!fs.readFileSync(dest).equals(fs.readFileSync(source)))throw Error("asset already exists with different contents: "+dest);
 return;
 }
 const tmp=fs.mkdtempSync(path.join(path.dirname(dest),".wow-asset-"));
 try{
 const stage=path.join(tmp,"asset");
 fs.copyFileSync(source,stage,fs.constants.COPYFILE_EXCL);
 try{fs.linkSync(stage,dest);created.push(dest);}
 catch(e){if(e.code!=="EEXIST"||!fs.lstatSync(dest).isFile()||!fs.readFileSync(dest).equals(fs.readFileSync(source)))throw e;}
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}

function runConverter(inputArgs,log=()=>{},progress=()=>{}){
 const args=[...inputArgs];
 if(args[0]==="--self-test"){const result=selftest();log(result);return {selftest:result};}
 const inspect=args[0]==="--inspect";if(inspect)args.shift();
 const options={};
 for(let i=0;i<args.length;i+=2){if(!["--input","--template","--out","--textures","--wdt","--water-types","--bundle","--textureset-dir","--dds-dir","--environment","--environment-dir","--base-position","--ymir-root","--property-dir","--world-scale","--large-map-authoring"].includes(args[i])||!args[i+1])throw Error("usage: node tools/metin2-map-convert.cjs --input RAW_DIR --template EMPTY_MAP --out NEW_MAP [--textures mapping.json --wdt map.wdt]");options[args[i]]=args[i+1];}
 let bundle=null;
 if(options["--bundle"]){
 if(options["--input"]||options["--textures"]||options["--wdt"])throw Error("use --bundle OR explicit input/texture/WDT arguments");
 const root=path.resolve(options["--bundle"]);bundle=readBundle(root);
 options["--input"]=path.join(root,"raw");options["--wdt"]=path.join(root,"raw",bundle.manifest.wdt);options["--textures"]=path.join(root,"texture-map.json");
 if(!inspect&&!options["--textureset-dir"])throw Error("--bundle conversion requires --textureset-dir (actual editor/client textureset directory)");
 if(!inspect&&!options["--dds-dir"]&&process.platform!=="win32")throw Error("specify --dds-dir for non-Windows conversion");
 }
 const input=options["--input"],template=options["--template"],out=options["--out"],cm=worldScale(options["--world-scale"]??96);
 if(cm!==96&&(!bundle||template))throw Error('Variable world scale requires a template-free terrain bundle');
 const withModels=Boolean(options["--property-dir"]||options["--ymir-root"]);
 const largeMapAuthoring=options["--large-map-authoring"]==="yes";
 if(options["--large-map-authoring"]!==undefined&&(!largeMapAuthoring||inspect||!withModels))throw Error("--large-map-authoring yes requires native model installation, not inspection");
 if(withModels&&(!options["--property-dir"]||!options["--ymir-root"]||!bundle||template||inspect||!bundle.objectInventory||!bundle.manifest.modelExport))throw Error("Native models require a model bundle, --ymir-root and --property-dir, without a template");
 if(cm!==96&&withModels&&bundle.manifest.modelExport.objectScaling!=='instance')throw Error('Variable world scale requires a Native Instance Scaling model bundle');
 if(!input||(!inspect&&(!out||(!template&&!bundle))))throw Error("conversion requires output plus either a template or terrain bundle");
 if(!inspect&&!template&&Boolean(options["--environment"])!==Boolean(options["--environment-dir"]))throw Error("Specify both --environment and --environment-dir, or neither");
 if(template&&(options["--environment"]||options["--environment-dir"]||options["--base-position"]))throw Error("environment/base options are for template-free creation only");
 const files=fs.readdirSync(input).filter(n=>/_\d+_\d+\.adt$/i.test(n)).sort();
 if(!files.length)throw Error("no exported root ADTs found");
 const maps=new Set(files.map(n=>n.replace(/_\d+_\d+\.adt$/i,"").toLowerCase()));
 if(maps.size!==1)throw Error("input must contain a single WoW map");
 const mapping=options["--textures"]?JSON.parse(fs.readFileSync(options["--textures"],"utf8")):null;
 let big=false;
 const readTextures=!!mapping||(inspect&&!!options["--wdt"]);
 if(readTextures){if(!options["--wdt"])throw Error("texture mapping requires WDT for alpha format");const bytes=fs.readFileSync(options["--wdt"]),c=chunks(bytes).find(c=>c.tag==="MPHD");if(!c||c.size<4)throw Error("missing WDT MPHD");big=!!(bytes.readUInt32LE(c.start)&0x84);}
 const all=[],waterTypes=options["--water-types"]?options["--water-types"].split(",").map(Number):[];
 if(waterTypes.some(v=>!Number.isInteger(v)||v<1||v>65535))throw Error("invalid water type IDs");
 const liquidSummary=[];
 for(const name of files){const rawBytes=fs.readFileSync(path.join(input,name)),root=parseRoot(rawBytes);
 if(waterTypes.length||inspect)liquidSummary.push({tile:name,...parseFlatLiquids(rawBytes,root,waterTypes)});
 if(readTextures){const tex=parseTextures(fs.readFileSync(path.join(input,name.replace(/\.adt$/i,"_tex0.adt"))),big);for(const c of root)c.layers=tex[c.sourceIndex];}
 for(const c of root)all.push(c);}
 const g=makeGrid(all,cm);
 const capabilities=mapCapabilities([g.countX,g.countY],cm,bundle?.manifest.modelExport);
 if(withModels)requireModelImport([g.countX,g.countY],cm,bundle.manifest.modelExport,largeMapAuthoring);
 const authoringOnly=!capabilities.joltSizeSupported;
 // Legacy manifests lack the marker; infer incomplete coverage from their counts.
 const sourceBundleIncomplete=!!bundle&&(bundle.manifest.incomplete===true||bundleCoverageIncomplete(bundle.manifest.modelExport,bundle.manifest.objectInventory));
 const uvRefresh=bundle&&!bundle.manifest.textureUVScales?refreshLegacyTextureSet(bundle.setText,all,bundle.manifest.dds,mapping,bundle.manifest.texturePrefix):null;
 let setText=bundle?scaleTextureSet(uvRefresh?.text??bundle.setText,cm):null;
 let setChanged=bundle&&setText!==bundle.setText;
 const effectiveUVScales=bundle?Object.fromEntries(Object.entries(uvRefresh?.scales??bundle.manifest.textureUVScales).map(([id,v])=>[id,v*96/cm])):undefined;
 if(bundle)validateBundleTextureSet(setText,bundle.manifest.dds,mapping,bundle.manifest.texturePrefix);
 let revisedName=setChanged?bundle.setName.replace(/\.txt$/i,"_uv_"+require("node:crypto").createHash("sha256").update(setText).digest("hex").slice(0,12)+".txt"):bundle?.setName;
 let effectiveTextureSet=bundle?"textureset\\"+revisedName:null;
 if(inspect){
 const ids=readTextures?[...new Set(all.flatMap(c=>c.layers.map(l=>l.id)))].sort((a,b)=>a-b):[];
 const result={source:files,mapSize:[g.countX,g.countY],cmPerWowUnit:cm,capabilities,authoringOnly,incomplete:sourceBundleIncomplete,sourceExtentCm:g.extentCm,paddingCm:[g.countX*25600-g.extentCm[0],g.countY*25600-g.extentCm[1]],sourceMinHeight:g.minH,sourceMaxHeight:g.maxH,holesFilled:g.holes,textureFileDataIDs:ids,liquidSummary,...(bundle?{texturePrefix:bundle.manifest.texturePrefix,textureUVScales:effectiveUVScales,textureUVConflicts:uvRefresh?.conflicts||bundle.manifest.textureUVConflicts||[],legacyUVRefresh:!!uvRefresh?.changed,objectInventory:bundle.manifest.objectInventory||null,modelExport:bundle.manifest.modelExport||null}:{})};
 log(JSON.stringify(result,null,2));return result;}
 const output=path.resolve(out),source=template?path.resolve(template):null;
 if(fs.existsSync(output)||(source&&(output===source||output.startsWith(source+path.sep)||source.startsWith(output+path.sep))))throw Error("output must be a new directory outside template");
 if(!/^[a-z0-9_-]{1,48}$/i.test(path.basename(output)))throw Error("native map name must be 1..48 ASCII letters/digits/_/-");
 let settings=null;
 if(source){
 settings=fs.readFileSync(path.join(source,"Setting.txt"),"utf8");const size=settings.match(/^\s*MapSize\s+(\d+)\s+(\d+)/mi);
 if(!size||+size[1]!==g.countX||+size[2]!==g.countY)throw Error("create EMPTY legacy template MapSize "+g.countX+" "+g.countY+" first");
 if(!/^\s*HeightScale\s+[\d.eE+-]+/mi.test(settings))throw Error("template lacks HeightScale");
 if(!/^\s*CellScale\s+200(?:\s|$)/mi.test(settings))throw Error("template CellScale must be 200");
 }else if(options["--environment"]){
 const environment=options["--environment"];
 if(!/^[a-z0-9_.-]+\.msenv$/i.test(environment)||!fs.statSync(path.join(options["--environment-dir"],environment)).isFile())throw Error("select an existing .msenv file in the actual environment directory");
 }
 const originalMinH=g.minH,originalMaxH=g.maxH,range=waterRange(g,all);
 g.minH=range.lo;g.maxH=range.hi;
 const scale=Math.max(.5,Math.ceil(((g.maxH-g.minH)*cm+1000)/65534*1000000)/1000000);
 if(options["--base-position"]&&!/^\d+,\d+$/.test(options["--base-position"]))throw Error("base position must be X,Y");
 const sector=(x,y)=>String(x*1000+y).padStart(6,"0");
 const ids=mapping?[...new Set(all.flatMap(c=>c.layers.map(l=>l.id)))].sort((a,b)=>a-b):[];
 for(const id of ids)if(!Number.isInteger(mapping[id])||mapping[id]<1||mapping[id]>255)throw Error("missing native index: "+id);
 if(source)for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
 const dir=path.join(source,sector(x,y));
 for(const [name,n] of [["height.raw",131*131*2],["tile.raw",258*258]])if(fs.statSync(path.join(dir,name)).size!==n)throw Error("wrong template file size: "+dir+"/"+name);
 }
 let terrainInstall=null,ddsDir=null,setsDir=null;
 if(bundle){
  ddsDir=path.resolve(options["--dds-dir"]||bundle.manifest.texturePrefix);setsDir=path.resolve(options["--textureset-dir"]);
  const norm=p=>process.platform==='win32'?p.toLowerCase():p,within=(p,r)=>norm(p)===norm(r)||norm(p).startsWith(norm(r)+path.sep);
  for(const dir of [ddsDir,setsDir])if(within(dir,output)||(source&&within(dir,source))||within(dir,bundle.root))throw Error("asset directories must be outside template/output map and original bundle");
  if(within(output,bundle.root))throw Error("output must be outside original bundle");
  plainAncestors(ddsDir);plainAncestors(setsDir);
  terrainInstall=planTerrainDDS(bundle,ddsDir,mapping,withModels?fixedModelTextures(bundle):new Map());
  const remapped=installedEntries(bundle.manifest,mapping,{installedTerrainDDS:terrainInstall});
  const aliased=terrainInstall.entries.some(e=>e.sourceFile!==e.installedFile);
  if(aliased){
   setText=remapTextureSet(setText,bundle.manifest.dds,remapped,mapping,bundle.manifest.texturePrefix,validateBundleTextureSet);
   setChanged=true;revisedName='terrain_'+require('node:crypto').createHash('sha256').update(setText).digest('hex')+'.txt';
   effectiveTextureSet="textureset\\"+revisedName;
  }
 }
 const parent=path.dirname(output);fs.mkdirSync(parent,{recursive:true});
 const stage=fs.mkdtempSync(path.join(parent,".wow-map-stage-")),createdAssets=[];
 let objectImport=null,incomplete=false;
 try{
 // Template is deliberately user-created: retain native area/water/attr/shadow format.
 if(source)fs.cpSync(source,stage,{recursive:true,force:true});
 else fs.writeFileSync(path.join(stage,"MapProperty.txt"),'ScriptType MapProperty\r\n\r\nMapType "Outdoor"\r\n');
 let nextSettings=source?settings.replace(/^(\s*HeightScale\s+)[\d.eE+-]+/mi,(_,prefix)=>prefix+scale.toFixed(6)):blankMapSettings(g.countX,g.countY,effectiveTextureSet,options["--environment"],scale,...(options["--base-position"]?options["--base-position"].split(",").map(Number):[0,0]));
 if(bundle){
 if(!/^\s*TextureSet[ \t]+[^\r\n]+/mi.test(nextSettings))throw Error("template lacks TextureSet");
 nextSettings=nextSettings.replace(/^(\s*TextureSet[ \t]+)[^\r\n]+/mi,(_,prefix)=>prefix+effectiveTextureSet);
 }
 fs.writeFileSync(path.join(stage,"Setting.txt"),nextSettings);
 for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
 progress("Writing terrain sectors",y*g.countX+x+1,g.countX*g.countY);
 const dir=path.join(stage,sector(x,y));
 if(!source){fs.mkdirSync(dir);for(const [name,data] of Object.entries(blankSector(sector(x,y))))fs.writeFileSync(path.join(dir,name),data);}
 fs.writeFileSync(path.join(dir,"height.raw"),nativeHeight(g,x,y,scale));
 if(mapping)fs.writeFileSync(path.join(dir,"tile.raw"),nativeTiles(g,x,y,mapping));
 const water=waterTypes.length?nativeWater(g,x,y,scale):null;
 if(water){fs.writeFileSync(path.join(dir,"water.wtr"),water.data);fs.writeFileSync(path.join(dir,"attr.atr"),waterAttributes(fs.readFileSync(path.join(dir,"attr.atr")),water.cells));}
 if(cm!==96){const file=path.join(dir,'attr.atr');fs.writeFileSync(file,paddingAttributes(fs.readFileSync(file),g,x,y));}
 const area=path.join(dir,"AreaProperty.txt");if(fs.existsSync(area)){const s=fs.readFileSync(area,"utf8");fs.writeFileSync(area,s.replace(/^(\s*AreaName\s+).*$/mi,(_,prefix)=>prefix+JSON.stringify(sector(x,y))).replace(/^(\s*NumWater\s+)\d+/mi,(m,prefix)=>water?prefix+water.count:m));}
 }
 const importReport={version:1,source:files,mapSize:[g.countX,g.countY],sourceOrigin:[g.maxX,g.maxY],sourceMinHeight:originalMinH,sourceMaxHeight:originalMaxH,verticalOrigin:g.minH,cmPerWowUnit:cm,...(cm!==96?{sourceExtentCm:g.extentCm,paddingCm:[g.countX*25600-g.extentCm[0],g.countY*25600-g.extentCm[1]],paddingPolicy:'edge-clamped terrain; blocked painted attributes; no source objects or water'}:{}),zOffsetCm:1000,heightScale:scale,holesFilled:g.holes,textureFileDataIDs:ids,textureMapping:mapping,textureSet:effectiveTextureSet,textureUVScales:effectiveUVScales,textureUVConflicts:uvRefresh?.conflicts||bundle?.manifest.textureUVConflicts||[],legacyUVRefresh:!!uvRefresh?.changed,liquidSummary,waterTypes,templateFree:!source,...(authoringOnly?{authoringOnly:true,compiledJoltSupported:false,authoringReason:"Map exceeds current 64-sector Jolt compiler limit"}:{}),limitations:["water import opt-in; nonflat/unselected liquids skipped","holes filled","minimap/shadow not rebuilt","no server or Jolt artifacts generated"]};
 let plan=null;
 if(bundle?.objectInventory){
 plan=planObjectPositions(bundle.objectInventory,{sourceOrigin:[g.maxX,g.maxY],verticalOrigin:g.minH,mapSize:[g.countX,g.countY],cmPerWowUnit:cm,sourceExtentCm:g.extentCm});
 fs.writeFileSync(path.join(stage,"wow-object-positions.json"),JSON.stringify(plan,null,2));
 }
 if(bundle){
 plainAncestors(ddsDir);plainAncestors(setsDir);
 for(const entry of terrainInstall.entries){
  const source=path.join(bundle.root,'dds',entry.sourceFile),dest=path.join(ddsDir,entry.installedFile);
  const bytes=readRegular(source);if(!bytes||require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('Bundle DDS changed during import: '+entry.sourceFile);
  installBundleFile(source,dest,createdAssets);
  const installed=readRegular(dest);if(!installed||!installed.equals(bytes))throw Error('Terrain DDS changed during import: '+dest);
  if(entry.sourceFile!==entry.installedFile)log('Preserved existing terrain DDS; new map references '+entry.installedFile);
 }
 if(setChanged){
 const file=path.join(stage,".revised-textureset.txt");fs.writeFileSync(file,setText,{flag:"wx"});
 installBundleFile(file,path.join(setsDir,revisedName),createdAssets);fs.unlinkSync(file);
 }else installBundleFile(bundle.setFile,path.join(setsDir,revisedName),createdAssets);
 if(withModels)objectImport=importNativeObjects({fs,path,hash:v=>require("node:crypto").createHash("sha256").update(v).digest("hex"),bundleRoot:bundle.root,inventory:bundle.objectInventory,metadata:bundle.manifest.modelExport,plan,ymirRoot:options["--ymir-root"],propertyRoot:options["--property-dir"],ddsDir,stage,output,texturePrefix:bundle.manifest.texturePrefix,created:createdAssets,installFile:installBundleFile,progress,warn:log,largeMapAuthoring});
 }
 if(withModels&&(!objectImport||objectImport.placed===0)){
 const reasons={};for(const p of objectImport?.skippedPlacements||[])reasons[p.reason]=(reasons[p.reason]||0)+1;
 throw Error("Native model import requested but zero verified object placements; no map published. "+(objectImport?.skipped??0)+" skipped; "+bundle.manifest.modelExport.converted+" converted, "+bundle.manifest.modelExport.failed+" failed model jobs. Reasons: "+JSON.stringify(reasons)+". Inspect objects/model-export.json or explicitly select terrain-only.");
 }
 incomplete=withModels&&(sourceBundleIncomplete||objectImport.skipped>0||bundle.manifest.modelExport.failed>0);
 // Persist final verified outcome before publication, not just the transient UI return.
 fs.writeFileSync(path.join(stage,"wow-import.json"),JSON.stringify({...importReport,...(terrainInstall?{installedTerrainDDS:terrainInstall}:{}),coverageStatusVersion:1,incomplete,sourceBundleIncomplete,objectImportRequested:withModels,...(objectImport?{objectCoverage:{placed:objectImport.placed,skipped:objectImport.skipped,converted:bundle.manifest.modelExport.converted,failed:bundle.manifest.modelExport.failed}}:{})},null,2));
 if(fs.existsSync(output))throw Error("output already exists");
 fs.renameSync(stage,output);
 }catch(e){for(const dest of createdAssets.reverse())try{fs.unlinkSync(dest);}catch{}fs.rmSync(stage,{recursive:true,force:true});throw e;}
 const message=(incomplete?"INCOMPLETE object coverage; created partial map ":"Created ")+output+" ("+g.countX+"x"+g.countY+" sectors), "+g.holes+" chunks with filled holes. "+(authoringOnly?"AUTHORING ONLY: Jolt/Playtest/server compilation not supported at this size. Open only in compatible WorldEditor for visual review.":"Rebuild derived data in WorldEditor.");
 log(message);
 if(!mapping)log("Height-only: template textures retained.");
 return {output,mapSize:[g.countX,g.countY],cmPerWowUnit:cm,sourceExtentCm:g.extentCm,holesFilled:g.holes,message,authoringOnly,incomplete,...(objectImport?{objectImport:{placed:objectImport.placed,skipped:objectImport.skipped,installed:objectImport.installed.length,duplicatePropertyCRCCount:objectImport.duplicatePropertyCRCs.length}}:{})};
}
module.exports={runConverter,selftest,readBundle,validateBundleTextureSet,chunks,parseRoot,parseTextures,makeGrid,at,nativeTiles,nativeHeight,nativeWater,paddingAttributes,scaleTextureSet,worldScale};
