"use strict";
// Generate a native TextureSet from existing source-identity DDS files.
function planTextureSet(ids, filenames, prefix, scale=1){
 if(!Array.isArray(ids)||!ids.length||ids.some(x=>!Number.isSafeInteger(x)||x<=0))throw Error("inspection JSON must contain positive textureFileDataIDs");
 ids=[...new Set(ids)].sort((a,b)=>a-b);
 if(ids.length>255)throw Error("native TextureSet supports at most 255 usable indices");
 if(typeof prefix!=="string"||!/^d:\/ymir work\/[a-z0-9_ /-]+$/i.test(prefix)||prefix.split("/").some(p=>p===".."||p==="."))throw Error("use an explicit game path such as d:/ymir work/terrain/wow");
 prefix=prefix.replace(/\/+$/,"");
 if(!Number.isFinite(scale)||scale<=0||scale>10000)throw Error("invalid UV scale");
 const byID=new Map();
 for(const name of filenames){const m=/^(?:[a-z0-9_-]+_)?(\d+)\.dds$/i.exec(name);if(!m)continue;const id=Number(m[1]);if(!ids.includes(id))continue;if(byID.has(id))throw Error("ambiguous DDS for FileDataID "+id);byID.set(id,name);}
 const mapping={},entries=[],lines=["TextureSet","","TextureCount "+ids.length,""];
 for(const id of ids){const filename=byID.get(id);if(!filename)throw Error("missing DDS for FileDataID "+id);const index=entries.length+1,tag="Texture"+String(index).padStart(3,"0");mapping[id]=index;entries.push({id,index,filename,gamePath:prefix+"/"+filename});lines.push("Start "+tag,'    "'+prefix+"/"+filename+'"',"    "+scale.toFixed(6),"    "+scale.toFixed(6),"    0.000000","    0.000000","    1","    0","    0","End "+tag,"");}
 return {mapping,entries,textureSet:lines.join("\r\n")+"\r\n"};
}

function validateDDS(bytes){
 if(bytes.length<128||String.fromCharCode(...bytes.subarray(0,4))!=="DDS ")throw Error("missing DDS header");
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(v.getUint32(4,true)!==124||v.getUint32(76,true)!==32||!v.getUint32(12,true)||!v.getUint32(16,true))throw Error("invalid DDS header");
 const four=String.fromCharCode(...bytes.subarray(84,88));
 if(!["DXT1","DXT3","DXT5"].includes(four))throw Error("expected legacy DXT1/3/5 DDS, got "+four);
 const h=v.getUint32(12,true),w=v.getUint32(16,true),mips=v.getUint32(28,true)||1;
 if(mips>1+Math.floor(Math.log2(Math.max(w,h))))throw Error("invalid mip count");
 let size=128;for(let i=0;i<mips;i++)size+=Math.max(1,Math.ceil(w/2**i/4))*Math.max(1,Math.ceil(h/2**i/4))*(four==="DXT1"?8:16);
 if(bytes.length<size)throw Error("truncated DDS");
}

function selftest(){
 const a=planTextureSet([55,7,55],["grass_55.dds","7.dds","unrelated_8.dds"],"d:/ymir work/terrain/wow",4);
 if(a.mapping[7]!==1||a.mapping[55]!==2||!a.textureSet.includes("TextureCount 2")||!a.textureSet.includes('    "d:/ymir work/terrain/wow/grass_55.dds"')||!a.textureSet.includes("    4.000000"))throw Error("mapping/serialization");
 for(const [ids,files] of [[[7],[]],[[7],["7.dds","grass_7.dds"]],[Array.from({length:256},(_,i)=>i+1),[]]]){let failed=false;try{planTextureSet(ids,files,"d:/ymir work/terrain/wow");}catch{failed=true;}if(!failed)throw Error("expected rejection");}
 const bytes=new Uint8Array(136),v=new DataView(bytes.buffer);bytes.set([68,68,83,32]);v.setUint32(4,124,true);v.setUint32(12,4,true);v.setUint32(16,4,true);v.setUint32(76,32,true);bytes.set([68,88,84,49],84);validateDDS(bytes);
 let failed=false;try{validateDDS(bytes.subarray(0,135));}catch{failed=true;}if(!failed)throw Error("truncated DDS accepted");
 return "PASS: deterministic IDs, TextureSet serialization, missing/duplicate/overflow checks, DDS validation";
}

const fs=require("node:fs"),path=require("node:path");
function main(){
 const args=process.argv.slice(2);
 if(args[0]==="--self-test"){console.log(selftest());return;}
 const options={};for(let i=0;i<args.length;i+=2){if(!["--inspect","--dds","--prefix","--out","--name","--uv-scale"].includes(args[i])||!args[i+1])throw Error("unknown or missing argument "+args[i]);options[args[i]]=args[i+1];}
 for(const key of ["--inspect","--dds","--prefix","--out","--name"])if(!options[key])throw Error("required "+key);
 const name=options["--name"];if(!/^[a-z0-9_-]+$/i.test(name))throw Error("invalid TextureSet name");
 const inspect=JSON.parse(fs.readFileSync(options["--inspect"],"utf8").replace(/^\uFEFF/,"")),dds=path.resolve(options["--dds"]),out=path.resolve(options["--out"]);
 if(fs.existsSync(out)||out.startsWith(dds+path.sep))throw Error("output must be a new folder outside the DDS source");
 const result=planTextureSet(inspect.textureFileDataIDs,fs.readdirSync(dds,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>e.name),options["--prefix"],Number(options["--uv-scale"]??1));
 for(const entry of result.entries){try{validateDDS(fs.readFileSync(path.join(dds,entry.filename)));}catch(e){throw Error(entry.filename+": "+e.message);}}
 fs.mkdirSync(path.dirname(out),{recursive:true});const stage=fs.mkdtempSync(path.join(path.dirname(out),".wow-texset-"));
 try{
 fs.mkdirSync(path.join(stage,"textureset"));fs.mkdirSync(path.join(stage,"dds"));
 for(const entry of result.entries)fs.copyFileSync(path.join(dds,entry.filename),path.join(stage,"dds",entry.filename),fs.constants.COPYFILE_EXCL);
 fs.writeFileSync(path.join(stage,"textureset",name+".txt"),result.textureSet);
 fs.writeFileSync(path.join(stage,"texture-map.json"),JSON.stringify(result.mapping,null,2));
 fs.writeFileSync(path.join(stage,"texture-manifest.json"),JSON.stringify({textureSet:"textureset\\"+name+".txt",prefix:options["--prefix"],entries:result.entries},null,2));
 if(fs.existsSync(out))throw Error("output exists");fs.renameSync(stage,out);
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
 console.log("Created "+result.entries.length+" texture entries in "+out+". Copy DDS to "+options["--prefix"]+" and textureset file into the editor/client textureset directory.");
}
try{main();}catch(e){console.error(e.message);process.exitCode=1;}
