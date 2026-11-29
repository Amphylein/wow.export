# Agent instructions — Metin2 asset export fork

This is a public MIT-licensed fork of Kruithne/wow.export. Work on
`feature/amphycol-export`; preserve unrelated local modifications.
The upstream baseline is 81cc25e4; the first A1–A12 implementation checkpoint
is cdc7286. The current branch HEAD may be newer. Inspect git status and HEAD
before starting. Never force-push, merge to main, or change upstream.

## Read first
1. [README_METIN2.md](README_METIN2.md) — German setup/build/export instructions.
2. [Architecture and contracts](docs/METIN2_ARCHITECTURE.md).
3. [Acceptance and handoff](docs/METIN2_AGENT_HANDOFF.md).
4. [Status record](docs/METIN2_ASSET_STATUS.md) — historical checkpoint.
5. The actual files and tests referenced by those documents. Code is authoritative;
   if a document conflicts with code, record and resolve the discrepancy.

## Non-negotiable invariants
- Do not copy private AC_work code, Granny SDK/DLLs, credentials, extracted
  game assets, proprietary textures or local paths into this public repository.
  Build native adapters against a separately supplied local physics checkout.
- Preserve normal wow.export behavior when metin2StaticExport is disabled.
  Keep official self-update disabled for the modified distribution.
- A single source-to-target transform applies to model and collision, including
  doodads. Target coordinates are right-handed, Z-up, centimetres. The provisional
  default 90 is not a measured physical conversion. Do not silently normalize.
- Original collision export is NOT render mesh generation. If original data
  is absent, do not invent a collider and label it original. Preserve selected
  triangle geometry and report unsupported or excluded data.
- Use the existing AMPHYCOL codec and common Jolt controller. No incompatible
  alternate binary format and no pretend JavaScript physics.
- Never overwrite existing Metin2 sidecars silently. Stage, validate and
  publish exclusively; do not delete files owned by another export.
- No deployment. Do not change the separate active game development branch.
  Never claim tests were run or features accepted without actual evidence.

## Workflow
Use small reviewable commits. Add a regression test for each fix. Run the tests
and real tools that are actually available; use PASS / FAIL / SKIP / BLOCKED /
MANUAL with commands, commit, OS/tool versions and logs. A synthetic assertion,
self-reader roundtrip, compiler pass and real game acceptance are distinct.
Update the handoff/status docs and user build instructions if contracts change.
For Windows use the PowerShell commands in README_METIN2.md. If native tools,
real game data or GUI are unavailable, leave the corresponding gate open.
