# WoW → Metin2 native terrain — M1

Experimental standalone converter. Base: feature/amphycol-export. No client,
WorldEditor or existing asset-export modifications. Node.js 18+; no npm install
or wow.export rebuild needed for the converter itself.

## Scope

Modern split retail ADT version 18, rectangular contiguous selection.
One ADT maps to 2 × 2 Metin2 terrain sectors (512 × 512 m). 96 cm per
WoW coordinate unit is an explicit MVP scaling choice, not a calibrated
character-model scale. Original MCVT corner and center vertices are sampled
via their four triangles. One shared global height reference and one
HeightScale cover the whole map; the minimum terrain height becomes 1000 cm.
Adjacent 131 × 131 uint16 little-endian height.raw borders sample identical
global coordinates. The 258 × 258 byte tile.raw uses one dominant composited
diffuse texture per cell. Texture indices 1–255 refer to the template's
existing TextureSet; zero is reserved. WDT MPHD flags select alpha encoding.

## Windows first acceptance

Use an already working wow.export build; select ONE ADT in its map viewer and
export raw files (RAW format). Use a dedicated fresh input folder containing
the root ADT, _tex0.adt and WDT. Object ADTs are not read by this converter.

From PowerShell:

~~~powershell
git clone --branch feature/metin2-map-export https://github.com/Amphylein/wow.export.git wow-map-converter
Set-Location wow-map-converter
node .\tools\metin2-map-convert.cjs --self-test
node .\tools\metin2-map-convert.cjs --inspect --input "C:\WoWMap\raw"
~~~

The inspect command prints the required MapSize and height range. A 1 × 1
ADT selection requires a 2 × 2 Metin2 map. Create a NEW EMPTY legacy map of
exactly that size in WorldEditor. Set a valid terrain TextureSet and base
texture; save, close the map and leave the template unchanged. Do not use
a populated map or one with compiled physics/server artifacts. Keep both
the template and output under the editor's normal map workspace as needed.

~~~powershell
node .\tools\metin2-map-convert.cjs --input "C:\WoWMap\raw" --template "D:\ymir work\map\wow_template" --out "D:\ymir work\map\metin2_map_wow_test"
~~~

Replace paths with your actual workspace. The output path must not exist.
The tool clones the native blank template into a staging directory, writes
the generated terrain and publishes only after successful conversion. It
retains the native template's remaining resources. This first mode preserves
the template's texture assignment and is intended to isolate terrain
geometry and orientation acceptance.

Open the output map in WorldEditor. Verify 4 sectors, orientation, continuous
ground, terrain brushes and save/reopen. Regenerate derived shadow/minimap
data in the editor as appropriate. For physics use the existing editor
Jolt/map compiler workflow, not an independently fabricated collision file.

## Original terrain texture distribution

Inspect again with the actual exported WDT filename:

~~~powershell
node .\tools\metin2-map-convert.cjs --inspect --input "C:\WoWMap\raw" --wdt "C:\WoWMap\raw\MAPNAME.wdt"
~~~

This prints diffuse Texture FileDataIDs. Export these source BLPs via the
existing texture export pipeline, convert to compatible DDS, and add them to
a TextureSet accessible to the WorldEditor. Select this TextureSet in the
empty template and save. Construct a JSON mapping of actual FileDataID to
the assigned TextureSet index (example only, replace both IDs and indices):

~~~json
{"12345": 1, "67890": 2}
~~~

Save it as C:\WoWMap\texture-map.json. Use a fresh output directory:

~~~powershell
node .\tools\metin2-map-convert.cjs --input "C:\WoWMap\raw" --template "D:\ymir work\map\wow_template" --out "D:\ymir work\map\metin2_map_wow_textured" --textures "C:\WoWMap\texture-map.json" --wdt "C:\WoWMap\raw\MAPNAME.wdt"
~~~

The converter rejects missing mappings rather than silently substituting
textures. It does not yet verify that the provided index exists in the
actual TextureSet or that the DDS loads. Terrain painting remains native.
WoW blending is approximated by a dominant material, not exact alphamaps.
Original DDS export and TextureSet assignment remain manual in M1.

## Regression and acceptance gates

- Synthetic self-test: binary ADT and tex0 decoding, horizontal and vertical
  sector seams, two-ADT seam, XY orientation, height scale, dominant
  material, packed/RLE alpha decoding and incomplete rectangle rejection.
- Real ADT import and native Windows editor load/save/reopen: pending.
- Real texture DDS resolution and orientation: pending.
- Actual Jolt playtest and game client/server acceptance: pending.
- Never deploy to a production server before runtime acceptance.

## Next milestones

M2: validate real modern ADT fixture; automatic terrain DDS and TextureSet
generation; native map skeleton generation without a template. Preserve
texture identity and reject collisions; add preview and orientation checks.
M3: water and holes policy, derived maps, WorldEditor integration and shared
Jolt compiler acceptance. M4: direct map-viewer export, large map streaming,
server attribute build, optional extended splatmaps. No object placement
until terrain import is stable.

Known limitations: no monolithic legacy ADTs, nonrectangular selections,
holes (filled), water import, vertex shading, exact WoW height-blending,
automatic DDS generation, or server/Jolt artifact generation. The original
ADT origin and transformation are recorded in wow-import.json for later
object import. The output retains template water/attributes, and derived
minimap/shadow data must be refreshed. Real assets are not included.


## M2a — automatic TextureSet and FileDataID mapping

After exporting the RAW terrain, save its inspection JSON as UTF-8 (Windows
PowerShell 5.1 Out-File defaults to UTF-16, so specify -Encoding utf8):

~~~powershell
node .\tools\metin2-map-convert.cjs --inspect --input "C:\WoWMap\raw" --wdt "C:\WoWMap\raw\MAPNAME.wdt" | Out-File -Encoding utf8 "C:\WoWMap\inspect.json"
node .\tools\metin2-map-textures.cjs --self-test
~~~

Export the listed diffuse textures as DDS using the existing pipeline. Put
only the relevant source DDS files into C:\WoWMap\dds. Filenames must be
the source FileDataID (12345.dds) or end in _FileDataID
(grass_12345.dds); retain the original descriptive name when possible.
The generator validates legacy DXT1/3/5 headers and mip payload lengths,
rejects missing/ambiguous IDs and creates one deterministic TextureSet.

~~~powershell
node .\tools\metin2-map-textures.cjs --inspect "C:\WoWMap\inspect.json" --dds "C:\WoWMap\dds" --prefix "d:/ymir work/terrain/wow" --name "wow_test" --out "C:\WoWMap\texture-bundle"
~~~

The bundle contains dds/, textureset/wow_test.txt, texture-map.json and
texture-manifest.json. Copy the DDS files to the corresponding editor/client
asset folder (game path d:/ymir work/terrain/wow) and wow_test.txt to the
editor's normal textureset directory. Do not overwrite unrelated textures
or an existing TextureSet. In the empty template's Setting.txt, select
the generated TextureSet with the same path convention used by the editor,
e.g. TextureSet textureset\wow_test.txt. Reopen the template to verify that
the texture previews load; then close it and run the existing converter
with --textures pointing to the generated texture-map.json.

The default UV scale is 1 and can be overridden with --uv-scale.
This is a provisional material tiling scale, not a reconstruction of WoW's
per-layer UVs; tune it visually. Native editor load and real DDS acceptance
are still pending. BLP extraction/DDS conversion and the final installation
of the bundle are still manual. No client rebuild is required.
