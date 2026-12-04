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


## M2b — one-click terrain DDS + TextureSet export (current)

This supersedes the manual texture extraction in M2a for modern CASC clients.
Update this branch, build the GUI fork and run the new map export action.

~~~powershell
git pull --ff-only origin feature/metin2-map-export
node .\tools\metin2-map-convert.cjs --self-test
node --test .\tests\metin2-map-export.test.js
bun install
bun build.js win-x64
Start-Process ".\bin\win-x64\wow.export.exe"
~~~

In the existing Metin2 settings configure the absolute texconv.exe path
(or M2_TEXCONV). The new action always produces legacy BC3/DXT5 DDS with
a full mip chain and alpha, independently of model-export DDS/alpha toggles.
The existing Game texture prefix is used; if blank, it defaults to
d:/ymir work/terrain/wow. For shared client assets, enable the existing
DDS mirror and set its actual local destination to the corresponding
game directory. Original source identities and existing texture provenance
rules are reused. Existing edited DDS with valid matching provenance can be
reused; conflicts never silently overwrite an asset.

Select a rectangular group of tiles in the modern Maps tab (e.g. 4x4 around
Teldrassil), choose **Export Metin2 Terrain + DDS** from the export dropdown,
then click the export button. This mode does not export object ADTs or require
the regular object/texture/heightmap checkboxes. It extracts the root and
texture ADTs, WDT, and every referenced diffuse BLP once per selection.
The generated bundle is a new uniquely named directory under
<Export Directory>/maps/<map>/metin2/:

- raw/ — WDT and selected root and tex0 ADTs (including MH2O if present)
- dds/ — converted DDS and provenance index
- textureset/wow_<map>_<selection>_<run>.txt
- texture-map.json — exact FileDataID -> native texture index mapping
- terrain-bundle.json — inventory, game paths, texture identities, SHA256

The converter now imports the whole bundle directly. Set $Bundle to the
actual generated folder:

~~~powershell
$Bundle = Read-Host "Pfad zum exportierten Metin2-Bundle"
node .\tools\metin2-map-convert.cjs --inspect --bundle "$Bundle"
~~~

Create a disposable empty legacy map template of the printed MapSize, close
it in WorldEditor, then use a new output directory. Set $TextureSets to the
actual directory that contains the editor's existing TextureSet .txt files
(not necessarily D:\ymir work\textureset). Set $DDS to the actual local
directory corresponding to the bundle's game texture prefix. Example only:

~~~powershell
$Template = "D:\ymir work\metin2_map_teldrassil_template"
$Out = "D:\ymir work\metin2_map_teldrassil"
$TextureSets = Read-Host "Tatsaechlicher WorldEditor textureset-Ordner"
$DDS = "D:\ymir work\terrain\wow"
node .\tools\metin2-map-convert.cjs --bundle "$Bundle" --template "$Template" --out "$Out" --textureset-dir "$TextureSets" --dds-dir "$DDS"
~~~

If your prefix differs, change $DDS accordingly. The converter installs the
DDS and TextureSet with exclusive publication, refuses differing existing
assets, sets the generated TextureSet reference in Setting.txt, and writes
the native tile.raw directly. The original template stays unchanged.
For the opt-in flat MH2O water import append --water-types followed by the
verified water-type IDs from inspection (comma separated); never assume
every liquid type is water. Non-flat or unsupported liquid layers are
reported/skipped. Source water shaders, vertex shading, exact WoW UVs and
alpha blending are not yet reconstructed.

Validation: syntax checks and pure function smoke checks executed in the
development environment; full mocked Node tests are supplied and should be
run on the local Windows checkout. Native CASC/BLP/Texconv GUI export and
WorldEditor acceptance remain pending. A real Windows run is required
before claiming an end-to-end textured map.


## M2c — template-free native map creation (current)

A terrain bundle can now generate a native editable legacy outdoor map
without opening WorldEditor first. The skeleton matches
WorldEditor-Renewal's CreateNewOutdoorMap/WriteBlankMapSector implementation:
MapProperty.txt, Setting.txt, sector property/empty object and ambience
files, 131x131 height.raw, 258x258 tile.raw, 256x256 attr.atr and
128x128 water.wtr. No fake object placements or compiled physics artifacts
are generated. The map uses the shared native texture set generated by the
bundle.

~~~powershell
$Bundle = Read-Host "Pfad zum exportierten Metin2-Bundle"
$TextureSets = Read-Host "Tatsaechlicher WorldEditor textureset-Ordner"
$EnvironmentDir = "D:\ymir work\environment"
Get-ChildItem -LiteralPath $EnvironmentDir -Filter *.msenv | Select-Object Name
$Environment = Read-Host "Dateiname einer vorhandenen .msenv"
$Out = "D:\ymir work\metin2_map_teldrassil"
node .\tools\metin2-map-convert.cjs --inspect --bundle "$Bundle"
node .\tools\metin2-map-convert.cjs --bundle "$Bundle" --out "$Out" --textureset-dir "$TextureSets" --environment-dir "$EnvironmentDir" --environment "$Environment"
~~~

The DDS directory defaults to the exact game texture prefix recorded in
the bundle on Windows. Use --dds-dir only if the physical asset directory
corresponding to that game prefix is different. Do not select an arbitrary
unrelated path. The default BasePosition is 0,0 for isolated editor testing;
an optional --base-position X,Y sets a deliberate nonnegative uint32 origin.
No server map registration is performed.

To import flat liquids, first inspect the liquidSummary, verify the actual
LiquidType IDs for water in the relevant WoW build, then append
--water-types ID1,ID2 to the conversion command. A new output path is
required for each run. Water and terrain share the global vertical origin
and scale (including selected water outside the terrain's original range).
Unsupported and non-flat liquids are still skipped. The new validation
checks each TextureSet index against the actual manifest FileDataID and
DDS path rather than merely checking that a filename appears somewhere.
The map creation path remains legacy-only: compile and validate Jolt
artifacts later through the WorldEditor workflow. Native runtime acceptance,
real texture tiling, water orientation and visual quality remain pending.

## M2d — shared DDS import validation

The terrain bundle importer now uses the same legacy DDS validator as the model exporter. It rejects invalid headers, non-DXT5 terrain files, incomplete mip chains, truncated or surplus payloads, and mismatched manifest width/height/mips/format before map creation. SHA256 and TextureSet index checks remain in place. The model validator was extracted unchanged into a shared module.

Run `node --test tests/metin2-dds-validation.test.js` and `node tools/metin2-map-convert.cjs --self-test`. The five DDS regression cases were executed in a JavaScript isolate with a byte-buffer fixture, not the native Node test runner; converter pure self-tests passed. Real Texconv and WorldEditor acceptance remain pending.


## M2e — water import diagnostics and deferred roadmap

Inspect the bundle before selecting water types. Each tile's liquidSummary
now includes byType: flat counts nonempty, geometrically supported flat
layers, imported/unselected partition flat, and nonFlat, invalidDimensions
and empty explain other skipped layers. These are counts of MH2O layers,
not water area. Inspection without --water-types does not import any water.
Verify LiquidType IDs against the actual source build; the diagnostics do not
classify water versus magma or other liquids. After identifying the desired
IDs, repeat inspection with --water-types ID1,ID2 to preview the selection,
then use the same option on the conversion command. Empty layers are not
published. Non-flat liquids remain unsupported.

Regression: node tools/metin2-map-convert.cjs --self-test. The pure
self-test (including binary MH2O fixtures for selected/unselected flat,
non-flat, empty, invalid dimensions and dry ADTs) passed in a JavaScript
isolate. Native Node CLI and real Windows/CASC/Texconv/WorldEditor
acceptance were not run in this development environment.

### P0 follow-up: world scale calibration and traversability

User Windows acceptance: the Teldrassil import with native objects was
reported as matching the source map visually. One indoor screenshot showed
a nominal step/edge reaching roughly the Metin2 character's thigh, and
some stairs were reported impassable. This is a qualitative observation,
not a measured rise or proof that the edge is intended as a stair.
Verify source geometry and its collision, character dimensions and actual
Jolt controller stair settings before changing the scale contract.

The current 96 cm/WoW-unit conversion is a raster alignment choice, not
a calibrated gameplay scale. One 533 1/3-unit ADT occupies exactly 51200 cm
(2 x 2 fixed 25600 cm Metin2 sectors, CellScale 200); source MCNK spans
3200 cm. Model variants, object positions, water and terrain elevation
all use that conversion. Do not merely change the model export setting,
HeightScale, or global Jolt step height to work around this: render and
collision, terrain and building placement would diverge, or legitimate
obstacles could become traversable.

1. Measure the same real source building/staircase: tread depth, rise,
   door and ceiling clearance, character/capsule dimensions and controller
   step limits in cm. Distinguish intended stairs from decorative beams,
   railings and deliberate blockers. Record actual playtest outcomes.
2. Compare small isolated fixtures at 96 (baseline), 90, 85 and 80 cm per
   source unit with identical character and controller settings. Select
   a scale only after measured visual and movement acceptance. These are
   candidates, not a decided new default.
3. Design a versioned shared world-scale contract covering XY and Z,
   terrain height sampling, sector count and padded edge policy, texture
   UV frequency, water heights/masks, object origin/pivot/instance scale,
   render meshes, AMPHYCOL, absolute-Z placement, map compiler and server
   attributes. Preserve native CellScale/sector compatibility by resampling
   on the native grid unless an explicitly coordinated runtime extension
   is agreed. Use one uniform scale; do not silently distort terrain.
4. Coordinate with WorldEditor/AC_work/Jolt owners. Keep ordinary step-up
   limits conservative and separate from any validated stair/ramp traversal.
   Test ascending/descending stairs, doors, bridges, slopes and object-
   terrain seams, plus negative cases: fences, walls, crates, railings,
   ledges and deliberate blockers. Do not increase global climb limits
   merely to make oversized stairs passable.
5. Version cache keys and manifests by world-scale contract. Existing
   96-scale bundles/maps stay valid; retain them, avoid overwriting installed
   assets, and reuse raw ADTs/textures where possible. Investigate reuse
   of source geometry/native instance scaling before demanding another
   full batch export. Do not promise conversion of baked GR2/AMPHYCOL to a
   different scale without validated native support.

Acceptance: matching terrain/object/water coordinates, shared render and
collision scale, seam-free resampling, no clipped edge/placement, preserved
normal movement and intentional blockers, editor save/reopen, real Jolt
playtest and client/server compiler acceptance. Calibrate on a small
fixture before any new large map export. No new scale is implemented here.

### P0: native object instance scaling (highest priority; cross-repository gate)

Independent from world-scale calibration. Keep the 96 cm/WoW-unit
baseline until its separate gameplay calibration is accepted. Do not change
the existing character capsule, stair rules or existing baked GR2 variants.

First shared collision foundation is published on
[AC_work feature/native-object-scaling](https://github.com/Amphylein/AC_work/tree/feature/native-object-scaling)
(commit 2fb82e306badcedb6ccf5680151c4cee2e20013f).
Native compiler staging candidate is on
[WorldEditor-Renewal feature/native-object-scaling](https://github.com/Amphylein/WorldEditor-Renewal/tree/feature/native-object-scaling)
(commit 7e6da02cea8e82b3c6f3ae05f56a78021a353e6c).
These are experimental foundations, not accepted end-to-end scaling.

1. Shared positive uniform binary32 instance scale 0.01..100, default 1.
   No negative, zero, mirrored or nonuniform scale in v1. AMPHYCOL 1.0
   output remains byte-identical for unit-only scenes; scaled scenes
   require explicit 1.1 support. One transform: scale shape-local
   vertices/dimensions and offsets about the asset pivot, then rotate,
   translate and apply map origin. Convert render basis to map basis
   before world placement. No double-scaling.
2. Versioned visual instance storage, distinct from portal IDs, stable
   instance identity, consistent load/save/clone/delete/undo/redo. Old
   maps and previously baked variants remain unit scale. Explicit map
   admission/version check prevents mismatched client/server collision.
3. Shared building/GR2 render world transform (D3DX row-vector S*R*T),
   correct bounding sphere/AABB, culling, picking, shadows, attribute
   collision and asset preview. Separate type-specific adapters for
   SpeedTree, WMO-derived buildings, effects/dungeon blocks only after
   validating them. No silent acceptance of unsupported types.
4. WorldEditor numeric uniform scale, reset to 1, scale gizmo, optional
   random placement range, live collision refresh with transaction
   rollback on failure, save/reload and Undo/Redo. Versioned live
   instance index and transform bridge. Shared physics applies identical
   scale to shape offsets and geometry. Later reuse Jolt shapes via
   validated scaled instances, rather than recooking each mesh.
5. Native map compiler consumes the same stored scale, validates input
   asset sidecars are unit-scale, produces byte-identical client/server
   collision output and verifies actual Jolt activation. Update package
   admission, overlays, cell bounds and runtime/protocol checks together.
   Normal JS compiler remains legacy until the visual path is ready.
6. Only after native acceptance, exporter groups by source model and
   dependency/profile identity rather than raw instance scale. Export
   one canonical GR2/AMPHYCOL/property per compatible asset and write
   original WoW placement scale (raw/1024, validated source semantics).
   Retain explicit legacy baked mode and optional migration; never
   silently rescale already-baked variants. Benchmark actual gains.
7. Acceptance: same 0.5/1/1.5 instances of one asset, nonzero local
   offsets, rotations/pivots, terrain contact, ray picking, primitive and
   mesh collisions, stair/bridge/wall traversal, correct bounds/culling,
   live edits and reload, client/server scene hash and actual movement
   parity. Reject invalid scales, stale hashes and unsupported versions.
   Verify Windows editor/client and server build, legacy maps and
   unchanged physics behavior. Nonuniform XYZ scaling is a later gate.

Current status: shared collision format, static collision transform and
bounds source candidate and versioned native compiler staging implemented.
Standalone C++ transform helper test passed; full codec, Jolt, native
compiler, visual storage and end-to-end acceptance remain open.

### Planned: export performance, persistent cache and recovery (high priority)

Priority: after the first native terrain/object map acceptance and P0
correctness/scale calibration, and before extended terrain blending,
Amphy Water System, caves and continent/open-world streaming.
Correctness fixes needed for acceptance remain first. Do not
interrupt an active export or require repeated full exports for converter-only
changes. This is a planned workstream, not implemented acceleration.

Reference hardware for acceptance: MSI GP73 Leopard 8RE, Intel Core i7-8750H
(6 cores / 12 threads), 16 GB RAM, NVIDIA GTX 1060 6 GB (model-series
specification; verify actual adapter/VRAM). The initial user observation
was 168 of 1961 model variants after five minutes, approximately 58 minutes
by linear extrapolation, not a completed benchmark. Available RAM was
7.21 GB in a separate system snapshot. Optimize for bounded memory, laptop
thermals and sustained throughput, not maximum CPU/GPU utilization.

1. Measure first: phase timings for CASC reads, M2/WMO parsing, BLP/PNG,
   DDS/Texconv, GR2, AMPHYCOL, validation and file publication. Report
   successful/failed/cached jobs, elapsed time, moving throughput, ETA,
   peak memory and disk usage. Benchmark the same selection and profile,
   cold and warm cache, with actual native tools on Windows.
2. Avoid redundant work: cache texture compression before invoking Texconv,
   keyed by actual input bytes, format, alpha/mip settings and encoder
   identity/version. Preserve existing texture identity and edit protection.
   Evaluate direct BLP-to-DDS block transfer only for compatible compressed
   formats, complete mip chains, verified orientation and alpha semantics;
   otherwise use the validated existing conversion path.
3. Persistent model/texture cache and crash recovery: reuse verified
   GR2/DDS/AMPHYCOL across maps only with matching source build/content,
   transitive dependencies, FileDataID, scale/pivot/rotation, selected
   groups/material settings, exporter schema and native tool identities.
   Persist successful jobs atomically with hashes and reports. Resume
   interrupted exports and retry failed jobs only; reject corrupt/stale
   entries, never overwrite user-edited installed assets. Bound cache
   storage, support inspection and explicit cleanup. Keep completed
   bundles reusable independently of the cache.
4. Bounded parallelism: audit shared CASC, core, ExportHelper and texture
   publication state before concurrent exports. Start with two model jobs
   on the reference laptop, benchmark up to four, and adapt to available
   RAM, CPU load and measured sustained throughput; reduce concurrency under
   memory pressure or thermal throttling. Bound native subprocesses and
   queues, maintain cancellation and per-job staging. Consider concurrent
   GR2/collision generation and native batch interfaces after profiling.
5. Optional GPU acceleration: evaluate CUDA/NVTT or a compatible compute
   backend for BC3/DXT5 compression and mip generation, with GPU detection,
   bounded VRAM and a validated CPU fallback. Benchmark actual gains on the
   GTX 1060; do not assume acceleration from GPU core counts. Preserve
   legacy DDS compatibility; do not switch to BC7 merely for Texconv GPU
   support. Consider GPU terrain blending/baking only against a verified
   rendering contract. Keep Granny and exact collision validation intact.
6. P0 coordinated native instance scaling (see separate workstream above): use one GR2/collision asset
   for multiple instance sizes only after WorldEditor, client, Jolt and
   compiler contracts agree on scale and transforms. Until then retain
   exact baked scale variants; do not quantize scale silently.

Acceptance gates: cold/warm timing and peak RAM comparisons on the same
reference map; output geometry, material references, DDS alpha/mips and
collision validation equivalent to the accepted pipeline; deterministic
placement and property bindings; kill/restart test with no loss of
completed verified work; cache invalidation tests for changed input,
dependency, profile and tool; no partial publication or overwrite; GPU
unsupported/failure fallback. Record measured gains, not promised speedups.
No native acceleration or benchmark is claimed by this roadmap entry.

### Planned: original terrain layer blending and editing (high priority)

After P0 native-map correctness/scale calibration and the high-priority
export performance/cache/recovery workstream, prioritize terrain visual
fidelity before the expanded water system and caves/continent streaming.

The legacy tile.raw dominant material per cell is a compatibility
approximation, not a faithful reconstruction of WoW's layered terrain.
Opaque diffuse terrain DDS is required for the native base surface; do
not use diffuse alpha as whole-ground transparency. Object/material
alpha is unaffected. Preserve original BLP material-channel information
where available independently of native opaque diffuse textures; raw
ADT MCLY/MCAL/MTXP and other source material data remain authoritative.

1. Decode ordered source layers and full 64 x 64 MCAL masks per MCNK
   (packed, 8-bit and RLE variants as supported). Preserve layer order,
   FileDataID, UV scale/offset, orientation and masks across chunk/ADT/
   sector boundaries. Support multiple materials per surface, including
   stone with grass, dirt with moss, and soft sand transitions. Test
   repeated diffuse IDs, boundary sampling and normalized weights.
2. Agree a versioned optional native splat/layer representation with the
   WorldEditor and client owners: material table, per-layer blend weights,
   per-chunk material/UV data where needed; legacy tile.raw and TextureSet
   remain the fallback. Do not force changes to old maps or collision
   geometry for visual blending. Compare native multi-pass rendering,
   shader splatting and optional GPU baking with measured visual, RAM,
   VRAM and draw-call costs on the reference laptop.
3. Reconstruct WoW height-aware blending only after verifying the source
   build's material flags, height-channel/texture semantics and shader
   math. Export height information separately from opaque diffuse DDS
   and preserve provenance. Do not infer transparency from height values.
   Investigate vertex tint/shading as a separate optional fidelity pass.
4. Integrate native ImGui terrain painting: select and preview materials,
   paint/erase layer weights, brush strength/radius/falloff, UV controls,
   undo/redo and save/reopen. Keep legacy terrain painting supported;
   define deterministic migration and fallback behavior.
5. Reuse existing raw ADT bundles and verified DDS assets; no repeated
   model export for terrain-only improvements. Version derived assets,
   retain originals, support regenerating just the visual layer data.

Acceptance: side-by-side source screenshots and native renders of mixed
grass/rock, moss/dirt and sand/grass terrain; smooth transitions without
see-through ground, verified orientation/UV and cross-sector seams,
unchanged geometry/physics, legacy-map compatibility, edited layer
save/reopen, and measured performance on MSI GP73/GTX 1060 class hardware.
First deliver ordinary alpha-weight blending; height-aware blending is a
subsequent validated milestone, not an exact WoW shader claim.

### Planned: Amphy Water System (after native terrain acceptance)

After native map correctness/scale calibration, the high-priority export
performance/recovery workstream and terrain layer blending; higher priority
than caves or continent streaming.
Do not delay the first terrain/DDS/TextureSet/flat-water acceptance.

1. Source material export: reuse the existing wow.export LiquidRenderer
   resolution logic for LiquidType, LiquidMaterial, LiquidObject and
   LiquidTypeXTexture (including build-dependent texture path fallbacks).
   Export supported BLP assets to DDS with source identity and provenance;
   preserve material parameters, UV/scroll animation, and MH2O type and
   depth data. Resolve area-dependent river/ocean colors and shallow/deep
   opacity from LightData/LightParams and the relevant scene lighting.
   Record unsupported or missing data explicitly. Use existing renderer
   capabilities for the first visual approximation; do not claim exact
   retail WoW shader reproduction.
2. Native WaterSet: agree a versioned optional per-map material table and
   per-water-cell or equivalent spatial material assignment, independent
   of water height indices. Keep water.wtr and the default legacy
   30-frame DDS animation compatible for maps without the extension.
   Support multiple materials at the same elevation and within one map:
   ocean, river/lake, murky swamp, icy water, lava and slime where source
   data supports them. Preserve animated textures, tint, depth-dependent
   opacity, UV scale and scroll parameters. Coordinate with client and
   WorldEditor owners; batch by material and share texture resources.
   Add an ImGui material editor with preview, painting, save/reopen and
   default fallback. Keep gameplay hazards separate from visual materials.
3. Optional modern HLSL shader: normal maps, Fresnel, reflections,
   refraction, shore foam, waves and underwater effects; profile GPU cost
   and provide a legacy fallback. This is a separate rendering milestone.

Acceptance: compare a clear coastal/river scene and a murky swamp scene
against the corresponding WoW build, including mixed materials on one
map at identical heights, depth/opacity, texture paths, animation,
editor save/reopen and legacy-map compatibility. Add synthetic material
mapping and missing-asset regression tests before native client/editor
validation. No implementation or native visual test is implied by this
roadmap entry.

### Deferred: caves and multilevel terrain

Only after a complete terrain/DDS/TextureSet/water import has passed native
acceptance: define a backward-compatible optional terrain hole mask,
preserve low/high ADT masks with verified orientation, coordinate renderer
indices/LOD/shadows, matching Jolt triangle omission, and WMO cave geometry
and collision with the editor and model-export workstreams. Add editor hole
painting and test height queries, camera and playtest. Server Z-aware
movement, combat, spawning, persistence and navigation are separate later
milestones. Do not start a full terrain engine replacement or continent
streaming for this milestone. Holes remain filled in the current exporter.

## M2f — source-driven terrain UV frequency

New GUI terrain bundles derive native TextureSet UV scale from MTXP flags,
matching the map viewer shader's chunk_uv * (8 / 2^exponent).
The imported MCNK spans 3200 cm (100/3 WoW units at 96 cm/unit);
Metin2 uses PATCH_XSIZE=16, CELLSCALE=200 and TextureSet multiplies
UScale/VScale by 1/3200. Thus the target factor is 8/2^exponent
(default 8 without MTXP), rather than the old constant 1.
For the same diffuse ID with conflicting MTXP scales, choose the most
frequent referenced chunk-layer scale, breaking ties by smaller scale;
report the choice and counts in textureUVConflicts. A single native index
cannot express per-chunk scale variation. textureUVScales records the
actual chosen values. Rebuild the GUI and export a fresh bundle; existing
DDS identities are reusable. Import to a new map directory. This does
not fix exact blending, missing textures or shadow/environment issues.
Four pure JS regression tests executed in an isolate; native GUI and
WorldEditor visual validation pending.

## M3a — opt-in source object inventory (experimental)

The separate GUI mode "Export Metin2 Terrain + Object Inventory
(experimental)" exports the same terrain bundle plus raw _obj0 ADTs in
objects/ and objects/inventory.json. It reads the existing ADTLoader MDDF
and MODF structures and resolves modern direct FileDataIDs or name tables
using the map viewer conventions. Source transforms, flags, raw scale and
WMO set metadata are retained, and duplicate instances across tiles are
deduplicated by type/uniqueId. Conflicting repeated records and unresolved
source IDs are recorded for review; the inventory is explicitly not ready
for native placement. Assets are counted once by type/FileDataID. WMO
embedded doodads, ground effects and game objects are not enumerated.

Next separate milestones: validate map coordinate/rotation/pivot and scale
against native placement, reuse the existing GR2/DDS/AMPHYCOL exporter,
install assets with provenance, generate collision-safe YPRT building
properties and native AreaData, and integrate the existing
WorldEditor generate-bindings.js. Do not invent a collision for visual-only
assets; explicit noncolliding decisions are required. No model conversion,
properties, or placement are performed by M3a. Existing terrain-only mode
is unchanged. Three pure inventory regressions passed in an isolate; GUI
CASC and native Node tests remain pending.


## M2g — area-filtered native tile texture selection

A 32 m imported MCNK has 64x64 MCAL samples but only 32x32 native
one-metre texture cells. Select the dominant diffuse ID by integrating
the four source alpha samples per native cell, using sequential layer
weights as in the wow.export legacy terrain shader. Combine repeated
diffuse IDs before selecting the winner. This avoids aliasing from
picking just one source texel. The legacy native splat generator still
approximates transitions; exact WoW alpha/height blending is not claimed.
Existing bundles can be converted again to a fresh output directory with
this converter without re-extracting textures (M2f UV changes still
require an updated bundle). Synthetic area coverage, repeated IDs,
axis orientation and horizontal/vertical texture seams plus the full
pure converter self-test passed in a JavaScript isolate. Native Node
and WorldEditor visual acceptance are pending.

## M3b — diagnostic object position plan

When importing an experimental object-inventory bundle, the converter now
writes wow-object-positions.json beside wow-import.json. It derives
map-local positive X/Y coordinates from the map-viewer placement convention
(MAP_COORD_BASE = 51200/3) and the root MCNK source origin, and absolute
converted Z from the same water-adjusted vertical origin as terrain.
The plan assigns in-bounds origins to 256 m terrain sectors and retains
out-of-bounds origins for review (large WMOs may intersect the map).
Conflicting source instances are blocked. No AreaData entries, GR2s,
properties, rotations or collision files are written; native model pivot,
coordinate handedness, WMO scaling and placement remain unvalidated.
Five pure inventory/position regression tests and the converter pure
self-test passed in a JavaScript isolate. Native CLI/GUI and editor tests
remain pending.

## M3c — experimental native model batch (separate export mode)

Choose "Export Metin2 Terrain + Native Models (experimental)" to export
terrain, object inventory and one native M2/WMO asset per type/FileDataID.
The mode calls the existing M2Exporter/WMOExporter native static profile.
Configure native Granny GR2, exact AMPHYCOL generator and Texconv paths,
enable GR2/DDS/AMPHYCOL, model textures and alpha, set model scale to 96,
original pivot, zero XYZ rotation, and an explicit game texture prefix.
Disable WMO doodad baking and automatic DDS mirror for this staged export.
The current model profile is used; WMO internal sets are not selected.
Model files stay under objects/models/<type>_<FileDataID>/ with original
basename plus ID. Source reports are checked for native readback and matching
transform; original empty collision is explicitly reported, never invented.
Failed model folders are removed and their failures recorded in
objects/model-export.json. The terrain-only and inventory-only modes
remain available. Model assets are not installed into the game path and
AreaData/properties remain untouched; referenced DDS must be installed
before native use. Per-instance scale and rotation are not yet applied.
The cache is scoped to one bundle, not reused across source builds.
Cross-bundle caching requires verified build, dependency and profile
identity. Four JS regressions (including mocked batch I/O) passed in an
isolate; native Windows export/GR2/AMPHYCOL runtime remains untested.

## M2h — integrated Metin2 Map Creator

The Maps tab now has a Metin2 Map Creator button. Exporting a terrain
bundle automatically opens this panel and fills the last bundle path;
existing bundles may also be selected. Inspect displays map dimensions,
texture count and per-LiquidType flat/sloped/skipped layer counts. Enter
verified water IDs (blank is dry), the new map name, asset directories
and an existing environment filename, then Create Metin2 map. The actual
converter is shared with the existing CLI and runs in a packaged Node
worker, using an argument array rather than a shell command. The worker
reports sector progress and errors; output is exclusive as before.
Native-model bundles remain terrain-only at conversion time; no automatic
object installation, properties or placement yet. No need to re-export
an existing bundle just to use this GUI. Existing bundle UV values are
unchanged. Three JS regression tests with mocked worker/path, pure converter
self-test, syntax and BUNDLE worker packaging declarations checked in an
isolate. Native NW.js build, worker execution and Windows editor acceptance
are pending.

## M3d — experimental native map assembly and optional environment

The Environment filename is optional in Map Creator and CLI. Leave it
blank (omit both CLI environment arguments) to omit the Setting.txt
Environment token; the updated WorldEditor provides its default. Explicit
environment still requires a valid existing .msenv and directory.

Native-model export now groups by type/FileDataID and exact positive
source scale (1024 = 1). Scale is baked identically into render and original
collision mesh using the existing native exporter; no change to global
profile settings. Zero/ambiguous scales are reported, not guessed.

After inspecting a native-model bundle, enable experimental model
installation, select actual Ymir Work root and WorldEditor Property
directory. Equivalent CLI: --ymir-root ROOT --property-dir PROPERTY.
The installer validates native export reports, DDS hashes and collision
magic; publishes GR2 and AMPHYCOL side by side under wow/map_assets,
DDS under the bundle texture prefix, and YPRT building properties under
Property/wow/map_assets. Content-addressed paths allow identical installed
assets to be reused without overwriting edited files. CRCs avoid existing
and reserved values. Unrelated duplicate catalogue CRCs are blocked and
reported rather than stopping the import; ambiguous generated-property reuse
still fails. The map uses the
absolute-z-v1 marker, negative renderer Y, and native AreaData entries.
Rotation follows the preview basis change, rounded to integer degrees
for the existing client parser. The report records approximation error.
Only supported in-bounds instances with a verified scale variant are
placed; missing, conflicting, zero-scale and outside-origin instances are
reported. No WMO embedded sets or ground effects. Up to 64 sectors for
absolute-Z imports. Close/restart the editor during/after property install.

wow-object-import.json records placement/skip details.
collision-bindings.json uses the existing compiler's version 1 format
with render-basis collision and explicit zero-source-collision decisions.
This does not run the native Jolt compiler or create server_attr. Old native
bundles can be reused for unit-scale instances; new scale variants require
a new native model export. No cross-build source conversion cache is
claimed. Exact terrain alpha/height blending and grey-area diagnosis
remain open. Native Windows visual/physics acceptance is required.

Validation: 12 creator/asset/placement regression bodies and the converter
self-test passed in a JavaScript isolate. A synthetic native-asset installation
fixture also passed with mocked file/path/hash adapters; real Node and native
Windows acceptance remain pending. Fixture GR2 and AMPHYCOL are not native
geometry validation.

### Existing bundles, UV repair and artifact integrity

The converter now reads MTXP from saved tex0 ADTs. Legacy bundles without
textureUVScales get a versioned corrected TextureSet (only U/V changed)
during conversion, preserving the existing bundle, original TextureSet
and DDS. Existing new-style bundles keep their exported UV settings.
Inspect and wow-import.json report the chosen scales/conflicts.
New native-model bundles include GR2/AMPHYCOL SHA-256 digests, verified
before installation; older manifests may lack these original digests
and the import report identifies this. Installed content still receives
its own hash identity. collision-bindings.json uses the native editor's
standard filename.

The synthetic full shared converter fixture also passed in the isolate with
mock filesystem/path/hash/Buffer adapters. It exercises optional environment,
legacy UV repair, native object installation, repeat import, conflict rollback
and explicit environment compatibility. Run the new test locally with
`node --test tests/metin2-map-convert.integration.test.js` for real Node I/O.

### Property catalogue compatibility

Existing duplicate CRCs are never allocated to new properties. The importer
reports their relative paths in `wow-object-import.json` under
`duplicatePropertyCRCs`; CLI logs a warning. Reusing an ambiguous or reserved
generated property remains a hard failure. Existing property files are not
edited. This does not resolve ambiguity in older maps or protect against
concurrent changes to the property catalogue. The pure CRC regression passed
in a JavaScript isolate; real Node/Windows acceptance is pending.

### P0: opaque native terrain diffuse textures

Native terrain diffuse PNG extraction now forces alpha to 255 (BLP mask
0b0111). Terrain DDS identity uses a separate terrain_opaque suffix;
model alpha remains unchanged. The original ADT layer masks remain in raw
bundle data, and native dominant texture mapping still applies. Exact WoW
height blending remains a separate milestone.

For an already installed map, close WorldEditor and run:

`node tools/metin2-terrain-opacity.cjs BUNDLE MAP "D:/ymir work"`

This validates the original bundle and active TextureSet, refuses edited
installed DDS, creates separate opaque DDS without recompressing BC3 RGB
blocks (including all mips), writes a separate TextureSet preserving UV and
indices, and backs up then replaces only Setting.txt. Original assets and
model textures are unchanged. Repeating the operation verifies and reuses
the repaired set. Do not run while another process edits the map. Native
visual verification is still required.

### M4a: terrain layer interchange and native splat preparation (implemented)

`node tools/metin2-terrain-layers.cjs BUNDLE NEW_OUTPUT` exports visual-only
layer data from an existing verified bundle into a separate directory.
No models, properties, original terrain, or installed map files are changed.
The current native renderer does not read these files yet.

Each sector has WLAY (ordered MCNK records, original 64x64 decoded MCAL,
source diffuse and height IDs, MCLY flags/effect, MTXP flags/height parameters,
UV frequency) and WSPL (258x258 8-bit native alpha planes with one-cell
neighbor gutters). The manifest records source and output SHA-256, native
map origin, dimensions and texture index mapping. WLAY and WSPL binary
contracts are documented in docs/NATIVE_TERRAIN_LAYERS_V1.md. Ordinary
sequential blending matches the map-viewer legacy shader; height-aware
shader uses a different formula and is not implemented. Repeated diffuse
IDs are merged only in WSPL; WLAY retains all ordered layers. Existing
native tile.raw is unaffected and remains the fallback.

Validation: five synthetic layer/splat tests and the existing converter
self-test passed in a JavaScript isolate. Native Node filesystem/CLI and
Windows renderer acceptance were not run in this environment.

### M4b: source material capture and shader reference

Implemented separate terrain-only CASC material capture for an existing
bundle (original diffuse/height BLPs and RGBA mip 0, WDT flag, source hashes,
MCCV presence, per-layer UV/height metadata), and CPU material preview.
Native pixel-shader integration, lighting/fog, Ground Effects and the layer
painter remain open. No model reconversion required.

The first material-capture milestone is an experimental data/reference step;
no native visual parity or completed GPU integration is claimed.

## Experimental native instance scaling

Select **Export Metin2 Terrain + Native Instance Scaling (experimental)** in Maps. Keep the existing 96 cm/unit profile, original pivot and zero rotation; the old Native Models mode remains baked and unchanged. One canonical model per type/FileDataID in the same source bundle is exported at 96, with original source scale retained in inventory. The Map Creator selects import semantics from matching manifest markers; it does not reinterpret existing baked bundles. Native instance model-export manifests use version 2 so older converters reject them rather than silently misplacing instances; baked manifests remain version 1. Positive raw/1024 scales outside the native 0.01..100 range are skipped and reported. The importer writes ObjectScaleVersion 1 and exact binary32 scale32 tokens in sectors containing non-unit instances, shares model CRCs and explicitly enables allowUniformScale in collision bindings for the static building properties. Use only a scaling-compatible editor/client/compiler; old editors must not open these maps. The converter does not compile Jolt or server packages. Cross-bundle conversion cache, animation/doodad variants, and client/server runtime acceptance are separate work. Native Windows export/import/build acceptance pending.

### Shared develop integration

The static map export modes require standalone M2 rig export, animated WMO doodads and platform collision splitting to be disabled. These options remain available for standalone model exports; the static map importer must not silently treat an animated platform as static scalable geometry. Both old model variants and native instance scaling remain supported.

## Variable world scale (experimental, legacy terrain renderer)

Map Creator: set World scale 60–110 integer cm/WoW unit, inspect again, create a NEW map. CLI: append `--world-scale 85`. Default 96 preserves the previous sampling. Native sector/CellScale remain 25600/200 cm; sector counts round up, heights and dominant material cells are resampled on the native grid, padding uses edge-clamped terrain, no water/objects and blocked painted attrs (not an invisible Jolt wall). UV frequency scales by 96/worldScale and creates a separate TextureSet. Original bundles and textures are preserved. For model installation use a v2 Native Instance Scaling bundle: canonical 96 models remain unchanged; placement scale is binary32(raw/1024 * worldScale/96). Legacy baked bundles are rejected for variable-scale model installation. Compile Jolt/server outputs using the matching scaling-enabled WorldEditor/compiler after import. Advanced WLAY/WSPL/GPU material sidecar installation still requires scale 96; no native shader remapping is claimed. Native playtest acceptance and gameplay padding behavior remain to be verified.

## Recommended export settings

Maps: click **Recommended Metin2 map settings** to select Native Instance Scaling and activate the canonical static map configuration. Settings > Metin2 Static Asset Export > Recommended Metin2 export settings also offers terrain-only and legacy baked profiles. Models has a separate quick selector for static M2/WMO, selected WMO doodads, experimental FX, rig, ambient WMO and elevator profiles. These are deterministic patches, not a reset; tool paths, output directory and saved profiles survive. They protect existing files, use original pivot, native GR2/AMPHYCOL and BC3 DDS; the map profile disables previews, moving rigs/platforms, baked WMO doodads and automatic DDS mirroring. Map Creator controls world scale separately. Check tool paths and verify a small export before large runs; inspect model-export.json for failed conversions. Native map placement supports at most 64 sectors and a rectangular selection, not an entire continent. WMO internal doodad sets, moving platforms and unsupported source assets are not automatically reconstructed by the static map pipeline. Advanced material pack capture is a separate step, with scale 96 currently required for sidecars.


## Large map authoring — explicit experimental import

An existing Native Instance Scaling terrain/model bundle can be converted at
85 cm/WoW unit, even if its native sector count exceeds 64. Inspect it again,
enable Install and place native models, and explicitly check Large map authoring
only. The equivalent CLI option is `--large-map-authoring yes` with native
model installation arguments. Up to 256 total sectors, at most 64 per axis,
are allowed for this authoring-only mode. This is an experimental import budget,
not an accepted runtime capacity. It retains absolute-Z AreaData and matching
collision bindings, versioned instance scales, original assets and exclusive
publication. Both reports record authoringOnly and compiledJoltSupported=false.
The current native WorldEditor compiler and Jolt playtest remain limited to 64
sectors; do not compile or deploy a large map yet. No runtime gate is bypassed.
Advanced splat/material installation independently requires 96 and <=64
sectors; raw material capture is source-only and does not install sidecars.
For scale 85 use existing dominant native TextureSet rendering. A baked bundle
requires scale 96; no silent model conversion or transform change. Native GUI,
large-map resource usage and full runtime acceptance remain open. No source
re-export is necessary for compatible existing bundles.


## Recovery after a completed export cannot be renamed (Windows)

Final bundle publication retries EPERM/EBUSY/EACCES with bounded backoff
(7 attempts, 15.75 seconds total delay). If publication still fails, the
completed .terrain-stage-* directory and published texture references are
preserved. The error reports the recovery directory and the intended final
path. Close programs holding handles, check the intended destination does
not exist, then rename the recovery directory to that exact destination.
Do not overwrite a different bundle, change the final label (TextureSet uses
it), or assume every arbitrary .terrain-stage-* directory is complete.
Inspect the manifest, model report, and importer validation before use.
Failures before completion retain the old rollback behavior. This is final
publication recovery only, not a persistent model-job resume/cache feature;
previously deleted stage directories cannot be recovered by this patch.
