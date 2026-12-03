# Native terrain layer interchange v1

Read-only exporter output; no native consumer implemented yet. A separate
directory is generated from a complete rectangular 96-scale bundle.
Do not place it into a map and expect rendering to change.

## Binary layout

All numbers little endian. Sector directory name is X*1000+Y, six digits.
Each sector corresponds to 8x8 MCNKs, 25600 cm square.

WLAY header (16 bytes): ASCII WLAY (4), uint16 version=1, sector X, sector Y,
chunk count=64, mask width=64, reserved=0. Row-major chunks (Y outer):
uint8 local X, local Y, layer count (1..8), reserved. Ordered layer records
(36 bytes): uint32 diffuse FileDataID; uint8 native texture index (1..255),
mask present (0 for base, 1 otherwise), uint16 reserved; float32 UV frequency;
uint32 MCLY flags; int32 effect ID; uint32 MTXP flags; uint32 MHID height
FileDataID (0 absent); float32 height scale and height offset. Immediately
follow each nonbase record with 4096 decoded MCAL bytes (row-major). Base
alpha implicit 255. Per-layer UV and metadata remain distinct even if
diffuse IDs repeat. Missing MTXP defaults to flags 0, scale 0, offset 1;
missing MHID to 0. No height samples or BLP height channels exported here.

WSPL header (16 bytes): ASCII WSPL, uint16 version=1, sector X, sector Y,
width=258, height=258, plane count. Each plane: uint8 native index,
3 zero reserved bytes, then 66564 bytes row-major conditional alpha.
Planes sorted ascending index. Samples use the same local XY as tile.raw:
pixel (1,1) is first 1m cell center; pixel 0 and 257 are gutters, sampled
from the neighboring sector or clamped at outer map boundaries. The
source 64x64 mask is reduced by averaging final sequential blend
contributions over each 2x2 group. No height-aware blending applied.
For ascending native index i, given normalized contribution w_i,
conditional alpha = w_i / sum(w_j for j<=i), rounded to byte (0 if w_i=0).
This reconstructs the ordinary legacy shader blend up to quantization,
assuming draw order and texture sampling match. Lowest present contribution
has alpha 255. Absent planes have zero alpha. Source repeated IDs are
merged in WSPL; conflicting per-chunk UV cannot be represented by this
native approximation. WLAY retains them.

## Native integration contract

Read-only source review: AC_work main 74fa1d6242e2f790ec6e9ffc70b092fb0b9823da,
GameLib/AreaTerrain.cpp BuildSplatAlphaMap, RAW_CountTiles,
RAW_GenerateSplat, PrepareSplatsForStreaming and CommitPreparedSplats;
GameLib/MapOutdoorRenderHTP.cpp ascending texture passes.
Existing engine derives splats from tile.raw. To consume WSPL, validate
manifest identity/index mapping and sector/hash/size/headers, stage the
planes through existing AddTexture32 path on the render thread, derive
TileCount and PatchTileCount coverage from nonzero alpha (including
gutter/filter support), not only dominant tile.raw. Ensure first active
pass is opaque, later passes use supplied alpha, texture transforms
and sampling align, and splat budget does not truncate needed layers.
Both synchronous and streaming loaders and editor save/reopen need
support. Missing/invalid sidecar must not partially replace legacy splats;
explicit diagnostic and safe legacy fallback. Do not silently drop imported
data during painting: first treat sidecars as read-only, then implement
layer editing and persistence. Legacy tile.raw remains untouched for
compatibility; physics and server attributes are independent.

Test real native rendering against source preview for 2+ layers, repeated
IDs, cross-sector gutters, opaque ground, texture-set index mapping,
patch culling, streaming, old maps, and performance. Height-aware
blending and vertex tint are later work; modern viewer shader uses
height-dependent weighting, unlike the ordinary legacy sequential shader.

## Native bound sidecar v1 (experimental)

`node tools/metin2-install-terrain-splats.cjs BUNDLE MAP YMIR_ROOT` installs
only new `wow-splat-bound.bin` files after checking source ADT list, origin,
map size, exact existing tile.raw, active TextureSet mapping and verified
opaque DDS (including the existing opacity-repair names). No model export,
map regeneration or edits to Setting.txt. Close the editor first. Existing
identical sidecars are reused; conflicting files are refused. Remove the
bound sidecars (keep a backup) to use the unchanged legacy renderer path.

WSB1: ASCII magic, u16 version=1, u16 path count, 66564 exact legacy tile
bytes, then path count entries (u16 byte length + ASCII path in index order),
then the complete WSPL payload documented above. Native reader checks exact
legacy tile bytes, texture order, sector, bounds and coverage. Path compare
normalizes slash and ASCII case. This is not a cryptographic runtime signature.
Native editor texture painting is read-only in the initial integration; do not
edit/reorder its TextureSet. Height-aware blending and full editing remain open.

Installation also creates `wow-splat-readonly.txt` at the map root. The
WorldEditor staged overlay uses that marker to disable native texture
painting and ImGui texture-set edits. Move it out with all bound sidecars
for a legacy A/B test. The native source candidate is in AC_work and the
staged installer in WorldEditor-Renewal; actual Windows acceptance pending.

### Recovery when installed terrain DDS differ from the bundle

If the original active TextureSet still references installed DDS modified
since export, the splat installer deliberately refuses them. Explicitly
select the verified bundle textures for this map with:

`node tools/metin2-terrain-opacity.cjs BUNDLE MAP YMIR_ROOT --use-bundle-textures`

This changes only the selected map's TextureSet reference, with a Setting.txt
backup. It creates separately named opaque DDS and a new TextureSet; existing
DDS and model references are never overwritten. The map will display the
bundle's RGB rather than any subsequent edits to the installed DDS. Normal
repair remains strict; conflicting generated destination files and unexpected
TextureSet mappings still fail. Then rerun the splat installer normally.

## Source material capture and CPU reference (v1)

In Maps → Metin2 Map Creator, enter an existing bundle path and select
**Capture original terrain materials (no models)**. This verifies the active CASC WDT terrain flags (0x84 mask) and selected
root/tex0 ADTs byte-for-byte against the bundle, then writes a new
sibling directory with suffix `_materials_v1`. Every referenced diffuse and
(effective, when WDT flag 0x80 is set) height BLP is retained, with its original
mip data plus decoded mip-0 WRG1 RGBA (12-byte header: magic, width, height,
then row-major RGBA). Manifest records hashes, alpha/RGB-black statistics,
source ADT identity, layer counts, UV conflicts and MCCV coverage. Older
bundles do not record original BLP hashes, so matching ADTs alone cannot
prove texture-build identity; capture records the actual fetched BLP hashes.
A terrain-only palette alpha-4 correction is applied in the decoded reference.
The original bundle, installed map and model textures remain untouched.

`node tools/metin2-terrain-material-preview.cjs BUNDLE MATERIALS NEW_OUTPUT MCNK_X MCNK_Y [RESOLUTION]`

Produces three diagnostic PNGs of one 32m chunk: sequential blend, selected
WDT shader blend, and selected blend times interpolated MCCV vertex color.
The CPU reference uses mip-0 bilinear diffuse/height sampling and clamp-to-edge
MCAL, original per-layer UV, and the same weight normalization as
mpv_terrain_full.fragment.shader. No external lighting/fog, no native shader
consumer yet; the output is a reference for visual debugging, not a game screenshot.

Five reference/codec tests, synthetic source WDT/MHID/MCCV scan, mocked CASC
capture/reload, corrupt-data rejection and the existing converter self-test
passed in an isolated JS environment. The integration test is provided for
actual Node filesystem verification. NW.js/CASC on Windows is still pending.

### WDT changes between builds

A whole-continent WDT SHA-256 mismatch is no longer a hard failure by itself.
The original bundle remains authoritative. The material exporter requires
matching MPHD bits 0x04 and 0x80 and byte-identical current root/tex0 ADTs
for every selected tile; malformed WDT, changed relevant flags or selected
ADT bytes still fail before publication. Logs report both WDT hashes and
acceptance after selected ADT checks. `cascVerification` in the material
manifest records both hashes, flags, exact-match status and verified ADT
count. Existing material manifests remain readable. Original BLP hashes
are not available in old bundles, so this cannot prove texture-build identity.
No installed DDS, map or model is modified by this capture.

### Lazy CASC decoding fix

CASC local/remote getFile returns a BLTEReader, whose inherited `raw`
getter exposes the underlying buffer without forcing decompression.
Material capture now calls `processAllBlocks()` before reading/hashing
WDT, selected ADTs or copying original BLP bytes. BLTE integrity errors
still propagate. The existing strict chunk parser and selected ADT hash
checks remain unchanged. This corrects false WDT hash mismatches and
truncated chunk headers from reading undecoded buffers; no source files
are altered. Regression fixtures emulate the lazy buffer with a different
initial allocation length and verify the saved BLP bytes/hash.
