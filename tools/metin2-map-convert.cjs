"use strict";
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
 const h=chunks(bytes,c.start+128,c.end).find(x=>x.tag==="MCVT");
 if(!h||h.size!==580)throw Error("missing MCVT (split retail ADT required)");
 const a=Array.from({length:145},(_,i)=>v.getFloat32(h.start+i*4,true)+v.getFloat32(c.start+112,true));
 const x=v.getFloat32(c.start+108,true),y=v.getFloat32(c.start+104,true);
 if(![x,y,...a].every(Number.isFinite))throw Error("non-finite terrain");
 out.push({x,y,h:a,sourceIndex:out.length,holesLow:v.getUint16(c.start+60,true),flags:v.getUint32(c.start,true),holesHigh:Array.from(bytes.subarray(c.start+20,c.start+28))});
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
 const out=root.filter(c=>c.tag==="MCNK").map(c=>{
 const subs=chunks(bytes,c.start,c.end),l=subs.find(c=>c.tag==="MCLY"),a=subs.find(c=>c.tag==="MCAL");
 if(!l||!l.size||l.size%16)throw Error("invalid MCLY");
 const layers=Array.from({length:l.size/16},(_,i)=>{const p=l.start+i*16,id=ids[v.getUint32(p,true)];if(!id)throw Error("invalid texture ID");return {id,flags:v.getUint32(p+4,true),offset:v.getUint32(p+8,true)};});
 for(let i=1;i<layers.length;i++){if(!a)throw Error("missing MCAL");const item=layers[i],end=i+1<layers.length?layers[i+1].offset:a.size;item.alpha=readAlpha(bytes.subarray(a.start,a.end),item.offset,end,!!(item.flags&512),big);}
 return layers;
 });
 if(out.length!==256)throw Error("expected 256 texture MCNK chunks");
 return out;
}

function makeGrid(all){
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
 const countX=nx/8,countY=ny/8;
 if(countX>256||countY>256)throw Error("map exceeds nominal Metin2 limit");
 return {grid,nx,ny,countX,countY,minH,maxH,holes,maxX,maxY};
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
 x=clamp(x,g.nx*perChunk);y=clamp(y,g.ny*perChunk);
 const cx=Math.min(g.nx-1,Math.floor(x/perChunk)),cy=Math.min(g.ny-1,Math.floor(y/perChunk));
 return {c:g.grid.get(cx+","+cy),u:(x-cx*perChunk)/perChunk,v:(y-cy*perChunk)/perChunk};
}

function nativeHeight(g,sx,sy,scale){
 const data=new Uint8Array(131*131*2),view=new DataView(data.buffer);
 for(let y=-1;y<=129;y++)for(let x=-1;x<=129;x++){
 const {c,u,v}=at(g,sx*128+x,sy*128+y,16);
 const z=(sampleHeight(c,u*8,v*8)-g.minH)*96+1000;
 const raw=Math.round(z/scale);
 if(raw<0||raw>65535)throw Error("height out of range");
 view.setUint16(((y+1)*131+x+1)*2,raw,true);
 }return data;
}

function dominant(c,u,v){
 if(!c.layers)throw Error("missing texture layers");
 const x=Math.min(63,Math.floor(u*64)),y=Math.min(63,Math.floor(v*64));let remaining=1,best=-1,id=0;
 for(let i=c.layers.length-1;i>=0;i--){
 const l=c.layers[i],a=i===0?1:l.alpha[y*64+x]/255,w=a*remaining;remaining*=1-a;
 if(w>best){best=w;id=l.id;}
 }return id;
}

function nativeTiles(g,sx,sy,mapping){
 const data=new Uint8Array(258*258);
 for(let y=-1;y<=256;y++)for(let x=-1;x<=256;x++){
 const {c,u,v}=at(g,sx*256+x+0.5,sy*256+y+0.5,32),id=dominant(c,u,v),idx=mapping[String(id)];
 if(!Number.isInteger(idx)||idx<1||idx>255)throw Error("missing/invalid native texture index for FileDataID "+id);
 data[(y+1)*258+x+1]=idx;
 }return data;
}

function selftest(){
 const all=[];
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){const h=[];for(let r=0;r<17;r++)for(let j=0;j<(r%2?8:9);j++)h.push(x*8+j+(r%2?.5:0)+2*(y*8+r/2));all.push({x:-x*100/3,y:-y*100/3,h,holesLow:0,flags:0,layers:[{id:7},{id:8,alpha:new Uint8Array(4096).fill(x>=8?255:0)}]});}
 const g=makeGrid(all);if(g.countX!==2||g.countY!==2)throw Error("map dimensions");
 const scale=1, a=new DataView(nativeHeight(g,0,0,scale).buffer),b=new DataView(nativeHeight(g,1,0,scale).buffer);
 const h=(v,x,y)=>v.getUint16(((y+1)*131+x+1)*2,true);
 for(let y=-1;y<=129;y++)for(let x=127;x<=129;x++)if(h(a,x,y)!==h(b,x-128,y))throw Error("sector seam");
 if(h(a,0,0)!==1000||h(a,2,0)!==1096||h(a,0,2)!==1192)throw Error("height orientation");
 const t=nativeTiles(g,0,0,{"7":1,"8":2}),t2=nativeTiles(g,1,0,{"7":1,"8":2});
 if(t[1*258+1]!==1||t2[1*258+1]!==2)throw Error("texture orientation");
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
 const mdid=new Uint8Array(8);const ids=new DataView(mdid.buffer);ids.setUint32(0,7,true);ids.setUint32(4,8,true);texs.push(block("MDID",mdid));
 for(const c of all){
 const header=new Uint8Array(128),hdr=new DataView(header.buffer);hdr.setFloat32(104,c.y,true);hdr.setFloat32(108,c.x,true);hdr.setFloat32(112,12,true);
 const hv=new Uint8Array(580),hvView=new DataView(hv.buffer);for(let i=0;i<145;i++)hvView.setFloat32(i*4,c.h[i]-12,true);
 roots.push(block("MCNK",join([header,block("MCVT",hv)])));
 const layers=new Uint8Array(32),lv=new DataView(layers.buffer);lv.setUint32(16,1,true);
 texs.push(block("MCNK",join([block("MCLY",layers),block("MCAL",c.layers[1].alpha)])));
 }
 const decoded=parseRoot(join(roots)),textureLayers=parseTextures(join(texs),true);
 if(decoded.length!==256||decoded[1].h[0]!==8||textureLayers[8][1].id!==8||textureLayers[8][1].alpha[0]!==255)throw Error("binary fixture parsing");
 for(let i=0;i<decoded.length;i++)decoded[i].layers=textureLayers[i];
 const binaryGrid=makeGrid(decoded),binaryHeight=nativeHeight(binaryGrid,0,0,1);
 if(!binaryHeight.every((v,i)=>v===new Uint8Array(a.buffer)[i]))throw Error("binary fixture height round trip");
 const south=new DataView(nativeHeight(g,0,1,1).buffer);
 for(let y=127;y<=129;y++)for(let x=-1;x<=129;x++)if(h(a,x,y)!==h(south,x,y-128))throw Error("vertical seam");
 const doubleGrid=makeGrid(all.concat(all.map(c=>({...c,x:c.x-1600/3,h:c.h.map(h=>h+128)}))));
 if(doubleGrid.countX!==4||doubleGrid.countY!==2)throw Error("multiple ADT dimensions");
 const west=new DataView(nativeHeight(doubleGrid,1,0,1).buffer),east=new DataView(nativeHeight(doubleGrid,2,0,1).buffer);
 for(let y=-1;y<=129;y++)for(let x=127;x<=129;x++)if(h(west,x,y)!==h(east,x-128,y))throw Error("ADT boundary seam");

 return "PASS: binary ADT/tex0 parsing, map dimensions, horizontal/vertical/ADT seams, XY orientation, texture assignment, 4-bit/RLE decoding, missing chunk rejection";
}

const fs=require("node:fs"),path=require("node:path");
function main(){
 const args=process.argv.slice(2);
 if(args[0]==="--self-test"){console.log(selftest());return;}
 const inspect=args[0]==="--inspect";if(inspect)args.shift();
 const options={};
 for(let i=0;i<args.length;i+=2){if(!["--input","--template","--out","--textures","--wdt"].includes(args[i])||!args[i+1])throw Error("usage: node tools/metin2-map-convert.cjs --input RAW_DIR --template EMPTY_MAP --out NEW_MAP [--textures mapping.json --wdt map.wdt]");options[args[i]]=args[i+1];}
 const input=options["--input"],template=options["--template"],out=options["--out"];
 if(!input||(!inspect&&(!template||!out)))throw Error("input required; conversion also requires template and out");
 const files=fs.readdirSync(input).filter(n=>/_\d+_\d+\.adt$/i.test(n)).sort();
 if(!files.length)throw Error("no exported root ADTs found");
 const maps=new Set(files.map(n=>n.replace(/_\d+_\d+\.adt$/i,"").toLowerCase()));
 if(maps.size!==1)throw Error("input must contain a single WoW map");
 const mapping=options["--textures"]?JSON.parse(fs.readFileSync(options["--textures"],"utf8")):null;
 let big=false;
 const readTextures=!!mapping||(inspect&&!!options["--wdt"]);
 if(readTextures){if(!options["--wdt"])throw Error("texture mapping requires WDT for alpha format");const bytes=fs.readFileSync(options["--wdt"]),c=chunks(bytes).find(c=>c.tag==="MPHD");if(!c||c.size<4)throw Error("missing WDT MPHD");big=!!(bytes.readUInt32LE(c.start)&0x84);}
 const all=[];
 for(const name of files){const root=parseRoot(fs.readFileSync(path.join(input,name)));
 if(readTextures){const tex=parseTextures(fs.readFileSync(path.join(input,name.replace(/\.adt$/i,"_tex0.adt"))),big);for(const c of root)c.layers=tex[c.sourceIndex];}
 for(const c of root)all.push(c);}
 const g=makeGrid(all);
 if(inspect){
 const ids=readTextures?[...new Set(all.flatMap(c=>c.layers.map(l=>l.id)))].sort((a,b)=>a-b):[];
 console.log(JSON.stringify({source:files,mapSize:[g.countX,g.countY],sourceMinHeight:g.minH,sourceMaxHeight:g.maxH,holesFilled:g.holes,textureFileDataIDs:ids},null,2));return;}
 const output=path.resolve(out),source=path.resolve(template);
 if(output===source||output.startsWith(source+path.sep)||source.startsWith(output+path.sep)||fs.existsSync(output))throw Error("output must be a new directory outside template");
 const settings=fs.readFileSync(path.join(source,"Setting.txt"),"utf8"),size=settings.match(/^\s*MapSize\s+(\d+)\s+(\d+)/mi);
 if(!size||+size[1]!==g.countX||+size[2]!==g.countY)throw Error("create EMPTY legacy template MapSize "+g.countX+" "+g.countY+" first");
 if(!/^\s*HeightScale\s+[\d.eE+-]+/mi.test(settings))throw Error("template lacks HeightScale");
 if(!/^\s*CellScale\s+200(?:\s|$)/mi.test(settings))throw Error("template CellScale must be 200");
 const scale=Math.max(.5,Math.ceil(((g.maxH-g.minH)*96+1000)/65534*1000000)/1000000);
 const sector=(x,y)=>String(x*1000+y).padStart(6,"0");
 const ids=mapping?[...new Set(all.flatMap(c=>c.layers.map(l=>l.id)))].sort((a,b)=>a-b):[];
 for(const id of ids)if(!Number.isInteger(mapping[id])||mapping[id]<1||mapping[id]>255)throw Error("missing native index: "+id);
 for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
 const dir=path.join(source,sector(x,y));
 for(const [name,n] of [["height.raw",131*131*2],["tile.raw",258*258]])if(fs.statSync(path.join(dir,name)).size!==n)throw Error("wrong template file size: "+dir+"/"+name);
 }
 const parent=path.dirname(output);fs.mkdirSync(parent,{recursive:true});
 const stage=fs.mkdtempSync(path.join(parent,".wow-map-stage-"));
 try{
 // Template is deliberately user-created: retain native area/water/attr/shadow format.
 fs.cpSync(source,stage,{recursive:true,force:true});
 fs.writeFileSync(path.join(stage,"Setting.txt"),settings.replace(/^(\s*HeightScale\s+)[\d.eE+-]+/mi,(_,prefix)=>prefix+scale.toFixed(6)));
 for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
 const dir=path.join(stage,sector(x,y));
 fs.writeFileSync(path.join(dir,"height.raw"),nativeHeight(g,x,y,scale));
 if(mapping)fs.writeFileSync(path.join(dir,"tile.raw"),nativeTiles(g,x,y,mapping));
 const area=path.join(dir,"AreaProperty.txt");if(fs.existsSync(area)){const s=fs.readFileSync(area,"utf8");fs.writeFileSync(area,s.replace(/^(\s*AreaName\s+).*$/mi,(_,prefix)=>prefix+JSON.stringify(path.basename(output))));}
 }
 fs.writeFileSync(path.join(stage,"wow-import.json"),JSON.stringify({version:1,source:files,mapSize:[g.countX,g.countY],sourceOrigin:[g.maxX,g.maxY],sourceMinHeight:g.minH,cmPerWowUnit:96,zOffsetCm:1000,heightScale:scale,holesFilled:g.holes,textureFileDataIDs:ids,textureMapping:mapping,limitations:["template water/attributes retained","holes filled","minimap/shadow not rebuilt","no server or Jolt artifacts generated"]},null,2));
 if(fs.existsSync(output))throw Error("output already exists");
 fs.renameSync(stage,output);
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
 console.log("Created "+output+" ("+g.countX+"x"+g.countY+" sectors), "+g.holes+" chunks with filled holes. Rebuild derived data in WorldEditor.");
 if(!mapping)console.log("Height-only: template textures retained.");
}
try{main();}catch(e){console.error(e.message);process.exitCode=1;}
