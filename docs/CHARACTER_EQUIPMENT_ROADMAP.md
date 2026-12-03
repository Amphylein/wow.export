# Future milestone: WoW to Metin2 character and equipment pipeline

Status: planned, not implemented. Keep current environment/animation/FX work
and native elevator acceptance ahead of this milestone. Owner: GPT #1
(exporter, generator and Granny/preview integration). Coordinate gameplay,
physics and editor changes with GPT #3; map conversion with GPT #2.

Goal: export weapons, shields/accessories, armor/costumes, creatures/NPCs,
pets and mounts with automated target-specific adaptation, reusable profiles,
and a visual acceptance workflow. Do not promise perfect fitting of arbitrary
assets: flag ambiguous data and allow a saved manual correction.

## Existing foundations and verified target constraints

- Native Granny weighted meshes, source bone/clip export, direct external
  SKEL, external ANIM, shared DDS library and FX infrastructure exist in
  feature/amphycol-export. Native Windows acceptance is still required.
- AC_work at 1d26d2883377964335d298b1b6431d084a9809cc has race-specific
  attachment lookup (GameLib/ActorInstanceAttach.cpp, RaceData.h), motion
  registration (RaceData.h), and normal/weapon/mounted motion modes
  (RaceMotionData.h). Derive target conventions from actual assets and
  runtime registrations; do not hardcode one attachment name for all races.
- The current RaceData.h roster has eight male/female human class variants
  and conditional male Wolfman. Female Wolfman is a desired future target,
  not a presently verified race slot. Requires an actual compatible female
  base model, skeleton, motion set, and client/server race integration if
  not already supplied by a separate project.
- Source armor may be texture layers/body geosets, rather than a standalone
  M2; resolve relevant DB2/display/model/texture relationships and appearance
  variants before treating an item as equipment.

## Phase A: target reference library and preview foundation

Build versioned profiles from user-owned/local reference assets: base GR2,
skeleton hierarchy, bind pose, body mesh, attachment transforms, reference
size, motion set, race/sex/body variant, allowed weapon/part slots. Include
warrior, assassin/ninja, sura, shaman, wolfman; male/female when target
actually exists. Validate profile compatibility with installed client.
Keep target asset paths local; do not distribute licensed SDK or game assets.

Preview should be available early and reused by every following phase:
- Source vs converted view, target character selector and weapon/armor slots.
- Orbit/zoom/pan, grid, bones, attachments, weights, optional clipping overlay.
- Real motion selection, play/pause, looping, scrub, frame step and speed.
- Transform gizmos, before/after comparison and per-profile overrides.
- Side-by-side multi-target check; diagnostics per required animation.
- Fast source/WebGL preview for authoring, then native Granny/Metin2 preview
  for actual exported bytes and game material/attachment behavior.
- Presets keyed by stable asset identity, target profile and converter version.
  Separate artist override from auto inference. Preserve originals.
- Preview without export publication; stage and validate before asset install.

## Phase B: rigid equipment (first usable vertical slice)

Resolve item display/variants and model/texture source where available.
Recognize equipment category; derive local grip/attachment candidates from
source attachment data, explicit profile landmarks or mesh heuristics with
confidence. For swords, daggers, bows, bells, fans, claws, two-handed and
dual-wield types, use target attachment frame and calibrated grip/orientation.
Correct scale and pivot exactly once; mirror only when appropriate (not
arbitrary negative scale). Preserve target hand sockets and existing
animations. Dual-wield and two-handed hand alignment require distinct checks.
Provide manual grip gizmo, numeric edits, reusable type/asset presets.
Export GR2/DDS, item resource references, optional icon and install manifest;
do not assign production VNUMs or game stats automatically without approval.

## Phase C: creatures, NPCs and pets

Prefer preserving original creature skeleton and weights instead of
retargeting all monsters to human skeletons. Support full source animation
format, inherited SKEL, geoset selection, skin palettes and bound FX.
Map source animation IDs/variants to target motion names and requirements
(idle/walk/run/attack/hit/death/skills/optional spawn). Native GR2 motion
resources must match target registration and skeleton. Generate compatible
motion list, motion script/resource entries, race/model definitions and
appropriate animation durations/root movement. Hit windows, projectile and
skill events need explicit validated mapping and approval, not automatic
guesses. Separate animation-derived locomotion speed from gameplay balance.
Generate actor collision/hit volumes appropriate to engine and server;
do not apply static environmental triangle meshes blindly to moving actors.
Acceptance: each required clip plays, no slide/exploding skin, attack and
death behave correctly in isolated client/server test. Pet subset optional.

## Phase D: mounts and rider alignment

Preserve mount skeleton and original idle/locomotion/attack clips.
Find source seat attachment where available; otherwise propose a seat frame
with confidence and manual gizmo. Calibrate reference rider pelvis, seat
height/rotation, leg/foot positions and hand/rein targets per race/body.
Use existing mounted motion modes for normal weapon and mounted combat.
Where necessary use rider pose adjustments/IK or retargeted rider clips;
seat offsets alone cannot make arbitrary rider proportions fit.
Preview rider and mount together, synchronize motion phase and speed,
check foot/pelvis clipping in idle/walk/run/mounted attacks and dismount.
Generate compatible resources and mount registration manifest; coordinate
movement/network/combat with gameplay owner. Support ground mounts first;
flying/swimming special movement is a separate future scope.

## Phase E: armor and costumes (largest research and engineering task)

Two paths:
1. Rigid items (helmet, pauldrons, belt, back accessory): attach to target
   sockets or use controlled rigid binding as appropriate.
2. Deforming body armor: fit source garment to target rest body, preserve
   seams and topology, perform semantic bone mapping (pelvis/spine/limbs etc),
   adapt proportions and transfer/recompute normalized skin weights from
   target body using surface/barycentric mapping and constrained regions.
   Rebind to exact target skeleton/bind pose and target bone palettes;
   match client body part/shape/material conventions. Avoid accidental
   cross-limb weight transfer. Preserve authored rigid pieces.
Handle different body meshes per sex/class, texture-only/source geoset armor,
body region masking to avoid hidden-body clipping, gloves/boots, long robes,
skirts, capes, cloth/tail/extra bones, and material differences. Source
cloth animation cannot always be preserved on a target with no such bones;
use an explicit supported fallback or extend the target rig only after review.
Support a per-target output variant (not one supposedly universal skinned GR2)
and reuse shared textures. Add manual fit, regional deformation controls and
weight diagnostics. Stress-test target idle, run, attack, skill, mount,
and extreme poses. Automated clipping detection is approximate, not proof.
Require artist review for low-confidence cases; no silent bad export.

## Phase F: batch production and validation

- Versioned reusable retarget/fit profiles and per-asset overrides.
- Idempotent asset paths and central DDS deduplication; no overwriting
  approved assets without explicit authorization.
- Optional generation of target item/race/motion manifests and reviewable
  client/server data patches, avoiding VNUM collisions. Source gameplay
  values are not automatically copied; server balance is a separate task.
- Native readback, skin checks (valid weight sum/index, bind poses),
  clip coverage, placement, texture existence, clipping diagnostics,
  FPS/memory budgets and visual acceptance matrix.
- Test against all installed target race/body variants; distinguish source
  preview, actual Granny decode and native client acceptance.

## Order and rough engineering effort

Indicative human engineering person-days for reusable first production-oriented
implementations, assuming current native foundation passes Windows acceptance,
reference assets and test client are available. Not delivery dates, background
work promises, or fixed estimates. Some phases overlap; unusual assets require
manual QA. Full arbitrary geometry fitting is open-ended.
- Reference profiles + preview foundation: 8–20 person-days.
- Rigid weapons/accessories: 3–7.
- Creatures/pets/motion mapping: 5–15.
- Mount/rider fit and motion synchronization: 10–25.
- Deforming armor/costumes across available class/body variants: 20–50+.
- Packaging, regression matrix, production hardening: 5–15.
Total indicative effort 51–132+ person-days; female Wolfman race creation,
new authored animation/cloth systems, arbitrary creature-to-human retargeting
and server gameplay extensions are separate. A first usable single weapon
preview or single creature can be achieved earlier than full coverage.

Prerequisites: finish inherited skeleton and animation track support,
native animation acceptance and animated bounds; bone-bound FX and basic
asset publishing. Start preview/reference profiles and a weapon vertical
slice before attempting automatic armor fitting.

Acceptance of the milestone is based on actual native preview and client
tests, not the mere existence of GR2/JSON export files.
Use assets and SDK only under applicable rights/licenses.
