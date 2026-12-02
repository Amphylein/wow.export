# Native GPU terrain material v1 (experimental)

The shader-ready map installer consumes the separately captured material pack
and the exact existing legacy splat map. Run with the editor closed:

`node tools/metin2-install-terrain-materials.cjs BUNDLE MATERIALS MAP YMIR_ROOT`

It validates the original bundle, source identity and existing map via the
WSB1 installer. It adds content-addressed WTX1 textures under
d:/ymir work/wow/terrain_materials and one WMT1 sidecar per sector.
Existing WSB1, tile.raw, height.raw, Setting.txt, object/collision assets
are unchanged. Existing identical assets are reused, conflicting assets
refused. Remove WMT1 sidecars (keep backups) for WSB1 fallback.
No more than four layers per MCNK in GPU v1. A region with additional
layers is refused rather than silently dropping source layers.

## WTX1

Little-endian 20-byte header: magic WTX1, u16 version=1, u16 mip count,
u32 width, u32 height, u32 reserved=0. RGBA8 row-major data for each mip,
largest first, dimensions halved (minimum 1). Mip count must be full.
Mip 0 retains decoded source RGB and alpha; subsequent levels are
box-filtered separately for all four channels. The original BLP mip chains
remain in the material capture; source-native mip upload is future work.

## WMT1

Little-endian 20-byte header: magic WMT1, u16 version=1, sector X,Y,
u16 flags (bit0 = WDT height blending), texture path count 1..255,
patch count=64, mask atlas width=512, reserved=0. Then exact 66564 bytes
of existing tile.raw, then path records (u16 byte length followed by
ASCII material texture path), then 64 ordered row-major patch records
of 68 bytes each. Patch header: u8 layer count (1..4), three zero bytes.
Four fixed layer records (16 bytes each): u16 1-based diffuse path slot,
u16 1-based effective height path slot, float UV frequency,
float height scale, float height offset. Inactive records are zero.
For legacy shader, height slot=diffuse, scale=0, offset=1 (height fields,
not UV frequency). Source repeated texture IDs remain distinct layers.

Two raw RGBA atlases follow: mask 512x512, then tint 128x256.
Each patch occupies 64x64 mask pixels, RGB = MCAL layers 1,2,3,
unused channels zero; A=255. Shader clamp to texel centers within patch
prevents filtering across unrelated atlas tiles. No mask mipmaps.
Tint patch occupies 16x32 texels, source 145 MCCV vertices in 17
alternating rows of 9 and 8 pixels at left/top; no interpolation baked.
If absent, vertices are RGBA(127,127,127,255). Use point sampling to
retrieve 4 corners and center, then reconstruct exact four-triangle
interpolation at the source UV. Unused tint pixels zero.

Runtime must verify matching WSB1, exact tile bytes, sector, bounds,
paths and all records before enabling shader. No native consumer is
claimed by the exporter alone. Missing/invalid GPU data must fall back
to legacy splats without altering map files or physics.
