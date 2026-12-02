"use strict";
// CLI wrapper for the same converter used by the wow.export Map Creator.
const {runConverter}=require("../src/js/3D/exporters/Metin2MapConvert");
try{runConverter(process.argv.slice(2),console.log);}catch(e){console.error(e.message);process.exitCode=1;}
