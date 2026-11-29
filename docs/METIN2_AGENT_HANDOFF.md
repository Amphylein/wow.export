# Agent handoff: next work and acceptance gates

Baseline implementation: cdc7286. Read AGENTS.md and METIN2_ARCHITECTURE.md.
Do not start a redesign before reproducing the current build. The user
plans the first real Windows test. A1–A12 are source implementation stages,
not all accepted; do not mark them complete merely because files exist.

## 1. Reproduce in this order

1. Record git HEAD/status, OS, Node/Bun/Python/VS versions and exact local
   physics checkout SHA. Read current README_METIN2.md.
2. Run all tests/metin2-*.test.js via node --test. The PowerShell array
   form is in README. Do not assume shell wildcard expansion on Windows.
3. Build NW.js fork. Verify settings render, saved profiles persist,
   default factor 90 for new configs, ordinary exports unchanged.
4. Configure native/ against local M2PhysicsLib and its Jolt submodule.
   Build Metin2AssetCollisionImport, Metin2AssetPlaytest, AmphyColTool,
   CollisionGeneratorTool. Do not edit the private source just to make
   this fork build; coordinate any interface migration separately.
5. Run native fixture CLI tests, then optional generator integration
   test (M2_AMPHYCOL_GENERATOR with sibling validator).
6. Run raw GR2 integration test with pinned public writer and Python.
   Validate texconv with real RGBA PNGs. No proprietary fixtures in Git.
7. Test actual game assets locally and record filenames/versions, counts,
   dimensions, warnings, and observed outcomes without uploading assets.
8. Test browser playtest and native Metin2 loading. Only then make an
   acceptance decision; no production deployment.

## 2. Regression/acceptance matrix

| Gate | Expected evidence |
|---|---|
| Legacy profile disabled | ordinary M2/WMO OBJ output unchanged, no extra sidecars |
| Static M2 | selected source collision indices/positions match transformed .phys.obj and ACF readback |
| Empty M2 | no fabricated collision; report explains absence |
| WMO visible/hidden | original flags and selected faces independently verified, hidden walls retained |
| WMO wide chunks | MPY2/MOVX parsed on a real model; indices >65535 not truncated |
| Doodads | rotated/scaled instance matches both render and collision; duplicate sets dedup; disabled sets absent |
| Transform | asymmetric fixture, nonzero XYZ rotations, custom pivot, uniform 90, negative coordinates; vertex equality |
| Profile persistence | save/load/delete; existing configuration migration; no local secret/path snapshots |
| DDS | rectangular and tiny images, full mipmaps, alpha 0/partial/255, real DXT5/BGRA load in game |
| GR2 | positions, winding, normals, UVs, materials, game texture paths, native Granny read + Ducky + client |
| HTML | orbit, zoom, X-ray, render/collision toggle, visible capsule size, no network in offline mode |
| Jolt | spawn on surface; walk through doorway, stop at wall, climb stairs, bridge over and under, steep/drop rejection |
| Negative input | invalid flags/indices, missing executables, cancellation, existing output, tool failure, invalid files |
| Batch | dry-run writes nothing, per-asset error isolation, no overwrite, readback and accurate reports |
| Runtime isolation | loopback only, token, process termination; no file changes by playtest |
| Legacy and security | no upstream self-update replacing fork, no private source/asset publication |

For real GR2, use the actual target Granny SDK/runtime; an exporter self-reader
only proves internal format compatibility. The optional avatar is static; a
genuine animated Metin2 model is a future task. No game engine deployment.

## 3. Known gaps and review targets

These are open inspection/verification items, not all proven bugs:
- Confirm MPY2 field order/flag semantics, MODR inclusion and group skipping
  against independent documentation and real versions. Test all-collision
  groups with no render batches and explicitly excluded visible groups.
- Audit real M2 skin submesh fields, texture unit/texture combo mapping and
  UV flip behavior in WMO doodad baking against ordinary exporter. In particular
  missing/variant materials must be reported, not silently bound incorrectly.
- Test geometry-less or collision-less assets, material library name collisions,
  unbound usemtl, and duplicate texture basenames. Review OBJ material state
  resets between groups and GR2 UV conversion.
- Ensure no source collision data silently drops on absent chunk arrays.
  Face counts and source flag provenance are not a proof of runtime semantics.
- Review malformed count limits before allocations, cancellation inside large
  loops, memory usage and timeout for very large assets. Use exact native import
  rather than costly pairwise nearest-face measurement when preserving originals.
- Validate native C++ build against current local interface (including state
  aggregate initialization and root/center conversion). Use actual runtime
  tests; the shared controller may have unresolved slope/step/ceiling issues.
- Verify preview camera rays, temporary floor visibility/placement, avatar
  orientation and root, cleanup when HTTP/native child exits. Matching
  filename stems alone do not authenticate corresponding geometry: add
  content hashes and reject mismatched sidecars before serious acceptance.
- Review native path handling for Unicode Windows paths; verify no overwrite
  races when native CLIs run outside the export staging directory.
- Batch tool imports .phys.obj only; verify/report metadata consistency after
  late conversion. Never claim a prior .collision.json proves a new output.
- Named profiles are snapshots, not a fully general profile management system.
- Direct GR2 is raw static output from an external experimental writer.
  Native animation/skin, complete materials, texture alpha policy, terrain,
  legacy MPQ, additional games, map editing and production packaging are open.
- No final Windows build or real asset results were available at the checkpoint.
  CI workflow exists; an empty commit-status result is not a successful CI run.

## 4. Record evidence with each change

Use a dated entry with commit and branch; changed paths; issue and reproduction;
actual commands and exit codes; OS/tool versions; tests and fixture type;
PASS/FAIL/SKIP/BLOCKED/MANUAL per gate; outstanding risks and next step.
Distinguish isolated V8 tests with assertion/Buffer shims from real Node tests,
synthetic vs local actual assets, and generated file readback vs game execution.
Never include access tokens, personal paths, game binary data or private code
in public logs. Update README and architecture when interfaces change.
