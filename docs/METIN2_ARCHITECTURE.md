# Metin2 asset export: architecture and developer contracts

Scope: modern static WoW M2 and WMO to Metin2 assets. This describes the
implementation at cdc7286, not an accepted production release.

## 1. Repository boundaries

- Upstream WoW.export supplies game data access, BLP decoding, model loaders,
  NW.js/WebGL rendering, normal exporters and multi-selection export.
- This fork adds an opt-in static Metin2 export. Keep upstream MIT attribution.
- The owner provides the private physics checkout locally via CMake
  M2PHYSICS_ROOT; never vendor it here. The native integration was read against
  the interfaces at AC_work 3f8284ee. Newer versions require a compile/test.
- The raw GR2 adapter calls a separate MIT BlenderGranny checkout pinned
  to aec91bbd8e244d82277d1f5435dc20feff3086f9 (Rasetsuu/blendergranny).
  Python-only writer, experimental 32LE raw static GR2.
- DirectXTex texconv is an optional local executable, not bundled.
- Blender, Ducky and game runtime are external acceptance environments.

## 2. Source map and call graph

| File / directory | Responsibility |
|---|---|
| src/default_config.jsonc | Persistent defaults, profile flags, local tool paths |
| src/js/modules/screen_settings.js | Settings UI, calibration, named profile operations |
| src/js/ui/model-viewer-utils.js | Modern top-level OBJ dispatch; opt-in argument |
| src/js/3D/exporters/M2Exporter.js | Bind-pose static render and original M2 collision hook |
| src/js/3D/exporters/WMOExporter.js | Combined selected WMO render groups, collision-only groups, optional doodads |
| src/js/3D/loaders/M2Loader.js | Existing M2 source collision positions/indices, render mesh basis |
| src/js/3D/loaders/WMOLoader.js | MOVT/MOVI/MOVX, MOPY/MPY2, MODR and root metadata |
| src/js/3D/renderers/WMORendererGL.js; src/js/map-viewer/WMORenderer.js | 16/32-bit index buffer and draw offsets |
| src/js/3D/exporters/Metin2Export.js | Mesh checks, common transform, render/collision OBJ, staging, generator/validator call, report |
| Metin2Doodads.js (same dir) | Instance selection, quaternion transform, render/collision baking |
| Metin2Measurements.js | Referenced-vertex bounds and calibration |
| Metin2Profiles.js | Save/load/delete snapshots; excludes local executable paths |
| Metin2Preview.js | Self-contained geometry HTML, WebGL2 camera and optional playtest UI |
| Metin2NativeAdapters.js | DDS header/payload checks, texconv, Python GR2 bridge |
| tools/obj-to-gr2.py | Standalone equivalent of embedded GR2_SCRIPT; keep identical |
| native/AssetCollisionImport.cpp | Exact vertex/index AMPHYCOL import with shared codec readback |
| native/AssetPlaytest.cpp | Shared physics facade/world and GroundCharacterController |
| native/CMakeLists.txt | Standalone targets linking the owner's local M2PhysicsLib |
| tools/measure-metin2-scale.js | OBJ measurement CLI |
| tools/metin2-batch.js | Recursive dry-run or conversion of existing collision OBJ sidecars |
| tools/metin2-playtest.js | Loopback HTTP bridge to native controller, optional local avatar |
| tests/metin2-*.test.js | Unit/synthetic and optional real adapter integration tests |
| .github/workflows/metin2_asset_checks.yml | Public CI test + Windows build, no private dependencies |

Data flow: CASC loader -> ordinary OBJ exporter -> opt-in exportStatic
(render OBJWriter-like arrays, original collision parts, config, helper,
metadata, material list) -> shared transform -> staged render and collision
OBJ -> optional external tools -> validation -> report and exclusive publish.
The profile is not invoked for nested ordinary child exports by default.

## 3. Coordinate contract

WoW source (x,y,z) -> loader/viewer (x,z,-y). The profile reverses the
proper rotation: (a,b,c) -> (a,-c,b), then applies extrinsic rotations
about target X, Y, Z in that order. Let R be this combined rotation.
For source viewer position v, export position = float32(s * R(v) - p).
The scalar s is positive, finite, <=100000. Default config is 90;
the low-level fallback if config lacks the field is currently 1.
Do not confuse these two cases when testing configuration migration.
Normals are rotated, not translated or uniformly scaled. No winding
flip for this positive-scale proper rotation. UVs follow the upstream
flip_uvs flag. Verify both M2 and WMO convention before changing UV code.

Pivot p is computed in transformed target cm from referenced render
vertices, not the collision AABB. Original = zero; bottom = XY AABB centre
and min Z; center = AABB centre; custom = explicitly entered target cm.
The same p applies to every collision part. Coordinates are asset-local;
future world placement must apply the same instance transform to visual and
collision data. Do not add a map origin here. Do not rescale imported
GR2 and AMPHYCOL separately. Current asset format has no instance scale;
world tools must reject or bake scale consistently before writing instances.

Calibration measures max(up)-min(up) over referenced face vertices;
supports positive and relative OBJ indices. Source normal OBJ usually Y-up,
target native-cm OBJ usually Z-up. Use neutral pose, no weapons/attachments.
90 is an owner-approved provisional test value, not measured GR2 evidence.

## 4. Collision semantics

M2 uses collisionPositions and collisionIndices, not visual skin triangles.
WMO selects triangles by source face flags (explicit collision 0x08, or
render 0x20 without detail 0x04); skips flagged unreachable/antiportal
groups and records source face indices/flags. This is a VMAP-inspired
policy, not all original client movement behavior. MOPY is byte flags and
material, MPY2 wide fields, MOVI uint16 indices, MOVX uint32 indices.
Confirm chunk layouts with independent references and actual files.
Don't truncate wide indices in WebGL buffers or draw byte offsets.
Render batches alone are insufficient: collision-only groups may be absent
from the render UI. Missing flags or unsupported data must fail clearly.

Doodads: choose enabled root sets, intersect their instance IDs with MODR
references of selected collision groups, deduplicate. Raw MODD position and
quaternion vector parts undergo the same basis conversion as the viewer.
Rotate M2 local positions, apply positive instance scale, then translate.
Bake both render and collision arrays, then apply parent profile transform.
Use selected static M2 skin, cache model data, namespace material names.
No animation, fluids, nested non-M2 doodads, or transformed original
placement CSV. Do not apply CSV again to baked geometry.

Collision part schema: {name, vertices: flat XYZ, indices: zero-based
triangle indices, ...source metadata}. Export OBJ compacts referenced
vertices without changing selected face order/winding; faces are positive,
one-based triangle indices. Per-mesh and aggregate limits are 1M vertices
and 1M triangles. Fail on malformed data. Missing original collision must
not result in AMPHYCOL. Runtime geometry may filter degenerate triangles;
report rather than equating byte-level fidelity to walkability.

## 5. Native interfaces and output

Exact importer CLI:
  m2-asset-collision-import exact input.obj output.amphycol report.json [budget-cm]
Alternative: m2-collision-generator exact ... (may be quadratic).
Native importer uses Generator::LoadObj, AmphyCol::WriteFile/ReadFile,
one asset/instance/cell, one TriangleMesh, Ground|Blocker, identity local
and instance transforms. Exact float32 vertex/index readback; does NOT
preserve every WoW gameplay flag as an engine role. Semantics not measured
are null; no runtime-pass claim from geometry equality. Optional sibling
amphycol-converter validate performs another read check.

Profile sidecars use the base stem + .metin2:
- .obj/.mtl: transformed visual data; .phys.obj: selected original collision.
- .amphycol/.generator.json: when original triangles and generator enabled.
- .collision.json version 2: source IDs/group selection, cm basis, scale,
  rotations, pre-rebase pivot, source/target measurements, triangle counts,
  validation level, warnings, optional GR2/DDS details.
- .preview.html: embedded render and original collision triangles.
- .gr2/.gr2.json and .tex_NNNN.dds: optional native adapters.

The DDS adapter reads upstream PNGs, requires alpha export when converting,
calls texconv -f BC3_UNORM or B8G8R8A8_UNORM -m 0, verifies legacy DXT5 or
BGRA masks, mip count and byte size. Source alpha meaning is unchanged;
no automatic specular/transparency reinterpretation. Validate real alpha
and game rendering separately. The GR2 adapter parses the restricted
triangle OBJ dialect, groups by mesh/material, deduplicates vertex tuples,
passes positions unchanged in cm and restores image-space UV V. It calls
the separate writer and compares oriented triangle multisets on readback.
Readback does not verify all material/UV bindings or old Granny runtime
compatibility; add these checks before a release.

Configuration path variables: M2_AMPHYCOL_GENERATOR, M2_TEXCONV, M2_PYTHON,
M2_GR2_WRITER_ROOT. Explicit settings override environment variables.
Call external executables via argument arrays (no shell), timeout and
bounded stdout/stderr. Stage on same filesystem; hardlink outputs
exclusively. Roll back only outputs published by current operation.
Upstream output/texture side effects are outside this transaction.
Hardlink support required. Multi-file publish is not globally atomic.

## 6. Playtest contract

Offline HTML is an untextured visual geometry comparison, not physics.
Launcher takes matching .preview.html/.amphycol, native executable, optional
--floor and --avatar. Use only locally generated trusted HTML. Loopback
HTTP + random session token, no remote access or production server.
Native process reads/validates AMPHYCOL, activates all cells in the facade
for the isolated preview, uses PlayerCharacterProfile and GroundCharacterController.
Line protocol: "PLAYTEST " followed by JSON; commands ray ox oy oz dx dy dz,
spawn x y z, move vx vy, state, quit. One outstanding request. Fixed 0.05 s
simulation step per move, max 600 cm/s preview speed. Root Z vs capsule
center must follow the common profile. Optional temporary floor is in-memory
only; never write it back. Avatar OBJ is static, recentered at feet, no
size normalization. No animation or textured character renderer.
Browser camera/picking and native state must agree; real GUI test required.

## 7. Extension boundary: map authoring

The asset exporter produces reusable asset-local geometry, NOT a map
compiler or server_attr writer. A separate world editor should use one
placement scene for visual instances and AMPHYCOL collision instances,
terrain, streaming cells and independent gameplay zones. Keep legacy
2D map attributes for legacy maps; do not project stacked floors into a
single blocked XY cell and call that 3D collision. Per-map runtime and
map format decisions belong to the separate private game project.
