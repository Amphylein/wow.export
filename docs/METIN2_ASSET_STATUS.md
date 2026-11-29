# Metin2 asset tool acceptance record

A1–A12 source implementation checkpoint, not a released product.

Public fork only; the native CMake overlay links the owner's local
M2PhysicsLib. No private source, game asset, proprietary SDK, or binary
is checked in. The confirmed AC_work reference is 3f8284ee.

Executed in the authoring environment:
- source-code inspection of the M2/WMO loader, renderer, exporter,
  AMPHYCOL codec/controller interface, external raw-GR2 writer;
- synthetic geometry/calibration/doodad/profile/preview assertions;
- JavaScript syntax parsing for changed modules.
See subsequent verification commit for exact counts.

Not executed: full NW.js Windows build, native Jolt build, actual texconv,
actual proprietary game assets, native Granny/Metin2 loading, visual
WebGL test, actual Jolt browser playtest, or real WMO modern/doodad batch.
No runtime pass is claimed.

The provisional scale is 90. No measured Metin2 GR2 reference is claimed.
Known remaining requirements: genuine asset acceptance, animated/textured
character display, additional WMO/legacy-format coverage, full WoW
semantics, Metin2 pack integration, and native runtime stability.
