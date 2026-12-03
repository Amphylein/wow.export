# Shared development branch

Merge inputs: f6459d13db9a6b806778eb454a1fa8f8fecd7c6b (map export + native instance scaling) and 4eacb545bbc02c5646d2323a5731efa687f2fd2d (rig/platform/ambient WMO work), common base de612ce906f16c526b8929f437842a363039bf61. Preserve both histories. All non-overlapping blobs from the rig branch are reused unchanged. Resolve M2Exporter and WMOExporter by retaining rig logic and scale override; retain the shared DDS validator and rig argument/readback in Metin2NativeAdapters. Static map export rejects animation/platform options; standalone export retains them. The existing Windows CI runs on develop, including all metin2-* tests. Native SDK tools still require local verification.

Future work: branch from develop, use reviewed PRs to develop, test before promotion to main. Do not overwrite or delete historical branches or working asset bundles.
