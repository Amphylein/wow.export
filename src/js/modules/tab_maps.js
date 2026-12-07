const util = require('util');
const crypto = require('crypto');
const core = require('../core');
const log = require('../log');
const path = require('path');
const listfile = require('../casc/listfile');
const constants = require('../constants');
const InstallType = require('../install-type');

const db2 = require('../casc/db2');
const BLPFile = require('../casc/blp');
const WDTLoader = require('../3D/loaders/WDTLoader');
const ADTExporter = require('../3D/exporters/ADTExporter');
const ADTLoader = require('../3D/loaders/ADTLoader');
const { exportTerrainBundle } = require('../3D/exporters/Metin2MapExport');
const {inspectRetryBundle}=require('../3D/exporters/Metin2MapRetry');
const {verifyHostApproval,retryFromHost}=require('../3D/exporters/Metin2ExportContext');
const {createCaptureSession,runProspectiveDiagnostics,diagnosticToolPins}=require('../3D/exporters/Metin2Provenance');
const RetryBuffer=require('../buffer');
const retryFS=require('node:fs/promises');
const {recommendedProfile,missingRecommendedTools}=require('../3D/exporters/Metin2Profiles');
const {captureTerrainMaterials}=require('../3D/exporters/Metin2TerrainMaterials');
const {mapCreatorArgs,waterSummary,runMapWorker}=require('../3D/exporters/Metin2MapCreator');
const {Worker}=require('node:worker_threads');
const ExportHelper = require('../casc/export-helper');
const WMOExporter = require('../3D/exporters/WMOExporter');
const M2Exporter = require('../3D/exporters/M2Exporter');
const WMOLoader = require('../3D/loaders/WMOLoader');
const TiledPNGWriter = require('../tiled-png-writer');
const PNGWriter = require('../png-writer');
const JSONWriter = require('../3D/writers/JSONWriter');
const wmo_minimap = require('../wmo-minimap');
const journal_encounters = require('../journal-encounters');

const TILE_SIZE = constants.GAME.TILE_SIZE;
const MAP_OFFSET = constants.GAME.MAP_OFFSET;

let selected_map_id = null;
let selected_map_dir = null;
let selected_map_name = null;
let selected_wdt = null;
let game_objects_db2 = null;
let current_wmo_minimap = null;

/**
 * Parse a map entry from the listbox.
 * @param {string} entry
 */
const parse_map_entry = (entry) => {
	const match = entry.match(/\[(\d+)\]\31([^\31]+)\31\(([^)]+)\)/);
	if (!match)
		throw new Error('unexpected map entry');

	return { id: parseInt(match[1]), name: match[2], dir: match[3] };
};

/**
 * Load a map tile.
 * @param {number} x
 * @param {number} y
 * @param {number} size
 */
const load_map_tile = async (x, y, size) => {
	if (!selected_map_dir)
		return false;

	try {
		const padded_x = x.toString().padStart(2, '0');
		const padded_y = y.toString().padStart(2, '0');
		const tile_path = util.format('world/minimaps/%s/map%s_%s.blp', selected_map_dir, padded_x, padded_y);
		const data = await core.view.casc.getFileByName(tile_path, false, true);
		const blp = new BLPFile(data);

		const canvas = blp.toCanvas(0b0111);

		const scale = size / blp.scaledWidth;
		const scaled = document.createElement('canvas');
		scaled.width = size;
		scaled.height = size;

		const ctx = scaled.getContext('2d');
		ctx.scale(scale, scale);
		ctx.drawImage(canvas, 0, 0);

		return ctx.getImageData(0, 0, size, size);
	} catch (e) {
		return false;
	}
};

/**
 * Load a WMO minimap tile.
 * Composites multiple tiles at the same position using alpha blending.
 * @param {number} x
 * @param {number} y
 * @param {number} size
 */
const load_wmo_minimap_tile = async (x, y, size) => {
	if (!current_wmo_minimap)
		return false;

	const key = `${x},${y}`;
	const tile_list = current_wmo_minimap.tiles_by_coord.get(key);

	if (!tile_list || tile_list.length === 0)
		return false;

	try {
		const scale = size / current_wmo_minimap.output_tile_size;
		return await wmo_minimap.composite_tile(tile_list, size, core.view.casc, scale);
	} catch (e) {
		return false;
	}
};

/**
 * Collect game objects from GameObjects.db2 for export.
 * @param {number} mapID
 * @param {function} filter
 */
const collect_game_objects = async (mapID, filter) => {
	if (game_objects_db2 === null) {
		game_objects_db2 = new Map();
		for (const row of (await db2.GameObjects.getAllRows()).values()) {
			const fid_row = await db2.GameObjectDisplayInfo.getRow(row.DisplayID);
			if (fid_row !== null) {
				row.FileDataID = fid_row.FileDataID;

				let map = game_objects_db2.get(row.OwnerID);
				if (map === undefined) {
					map = new Set();
					map.add(row);
					game_objects_db2.set(row.OwnerID, map);
				} else {
					map.add(row);
				}
			}
		}
	}

	const result = new Set();
	const map_objects = game_objects_db2.get(mapID);

	if (map_objects !== undefined) {
		for (const obj of map_objects) {
			if (filter !== undefined && filter(obj))
				result.add(obj);
		}
	}

	return result;
};

/**
 * Sample height at a specific position within a chunk using bilinear interpolation.
 * @param {Object} chunk
 * @param {number} localX
 * @param {number} localY
 * @returns {number}
 */
const sample_chunk_height = (chunk, localX, localY) => {
	const vx = localX * 8;
	const vy = localY * 8;

	const x0 = Math.floor(vx);
	const y0 = Math.floor(vy);
	const x1 = Math.min(8, x0 + 1);
	const y1 = Math.min(8, y0 + 1);

	const get_vert_idx = (x, y) => {
		let index = 0;
		for (let row = 0; row < y * 2; row++)
			index += (row % 2) ? 8 : 9;

		const is_short = !!(y * 2 % 2);
		index += is_short ? Math.min(x, 7) : Math.min(x, 8);
		return index;
	};

	const h00 = chunk.vertices[get_vert_idx(x0, y0)] + chunk.position[2];
	const h10 = chunk.vertices[get_vert_idx(x1, y0)] + chunk.position[2];
	const h01 = chunk.vertices[get_vert_idx(x0, y1)] + chunk.position[2];
	const h11 = chunk.vertices[get_vert_idx(x1, y1)] + chunk.position[2];

	const fx = vx - x0;
	const fy = vy - y0;

	const h0 = h00 * (1 - fx) + h10 * fx;
	const h1 = h01 * (1 - fx) + h11 * fx;

	return h0 * (1 - fy) + h1 * fy;
};

/**
 * Extract height data from a terrain tile.
 * @param {ADTExporter} adt
 * @param {number} resolution
 * @returns {Object|null}
 */
const extract_height_data_from_tile = async (adt, resolution) => {
	const map_dir = adt.mapDir;
	const tile_x = adt.tileX;
	const tile_y = adt.tileY;
	const prefix = util.format('world/maps/%s/%s', map_dir, map_dir);
	const tile_prefix = prefix + '_' + adt.tileY + '_' + adt.tileX;

	try {
		const root_fid = listfile.getByFilename(tile_prefix + '.adt');
		if (!root_fid) {
			log.write('cannot find fileDataID for %s.adt', tile_prefix);
			return null;
		}

		const root_file = await core.view.casc.getFile(root_fid);
		const root_adt = new ADTLoader(root_file);

		root_adt.loadRoot();

		if (!root_adt.chunks || root_adt.chunks.length === 0) {
			log.write('no chunks found in ADT file %s', tile_prefix);
			return null;
		}

		const heights = new Float32Array(resolution * resolution);
		for (let py = 0; py < resolution; py++) {
			for (let px = 0; px < resolution; px++) {
				const chunk_x = Math.floor(px * 16 / resolution);
				const chunk_y = Math.floor(py * 16 / resolution);
				const chunk_index = chunk_y * 16 + chunk_x;

				if (chunk_index >= root_adt.chunks.length)
					continue;

				const chunk = root_adt.chunks[chunk_index];
				if (!chunk || !chunk.vertices)
					continue;

				const local_x = (px * 16 / resolution) - chunk_x;
				const local_y = (py * 16 / resolution) - chunk_y;

				const height = sample_chunk_height(chunk, local_x, local_y);

				// rotate 90° CW to align with terrain mesh coordinate system
				const height_idx = (resolution - 1 - px) * resolution + py;
				heights[height_idx] = height;
			}
		}

		return {
			heights: heights,
			resolution: resolution,
			tileX: tile_x,
			tileY: tile_y
		};

	} catch (e) {
		log.write('error extracting height data from tile %s: %s', tile_prefix, e.message);
		return null;
	}
};

module.exports = {
	register() {
		this.registerNavButton('Maps', 'map.svg', InstallType.CASC);
	},

	template: `
		<div class="tab list-tab" id="tab-maps">
			<div class="map-placeholder">
				<div class="expansion-buttons">
					<button class="expansion-button show-all"
							title="Show All"
							:class="{ active: $core.view.selectedExpansionFilter === -1 }"
							@click="$core.view.selectedExpansionFilter = -1">
					</button>
					<button v-for="expansion in $core.view.constants.EXPANSIONS"
							:key="expansion.id"
							class="expansion-button"
							:title="expansion.name"
							:class="{ active: $core.view.selectedExpansionFilter === expansion.id }"
							@click="$core.view.selectedExpansionFilter = expansion.id"
							:style="'background-image: var(--expansion-icon-' + expansion.id + ')'">
					</button>
				</div>
			</div>
			<div class="list-container" id="maps-list-container">
				<component :is="$components.ListboxMaps" id="listbox-maps" class="listbox-icons" v-model:selection="$core.view.selectionMaps" :items="$core.view.mapViewerMaps" :filter="$core.view.userInputFilterMaps" :expansion-filter="$core.view.selectedExpansionFilter" :keyinput="true" :single="true" :regex="$core.view.config.regexFilters" :copymode="$core.view.config.copyMode" :pasteselection="$core.view.config.pasteSelection" :copytrimwhitespace="$core.view.config.removePathSpacesCopy" :includefilecount="true" unittype="map" persistscrollkey="maps" @contextmenu="handle_map_context"></component>
				<component :is="$components.ContextMenu" :node="$core.view.contextMenus.nodeMap" v-slot:default="context" @close="$core.view.contextMenus.nodeMap = null">
					<span @click.self="copy_map_names(context.node.selection)">Copy map name{{ context.node.count > 1 ? 's' : '' }}</span>
					<span @click.self="copy_map_internal_names(context.node.selection)">Copy internal name{{ context.node.count > 1 ? 's' : '' }}</span>
					<span @click.self="copy_map_ids(context.node.selection)">Copy map ID{{ context.node.count > 1 ? 's' : '' }}</span>
					<span @click.self="copy_map_export_paths(context.node.selection)">Copy export path{{ context.node.count > 1 ? 's' : '' }}</span>
					<span @click.self="open_map_export_directory(context.node.selection)">Open export directory</span>
				</component>
			</div>
			<div class="filter">
				<div class="regex-info" v-if="$core.view.config.regexFilters" :title="$core.view.regexTooltip">Regex Enabled</div>
				<input type="text" v-model="$core.view.userInputFilterMaps" placeholder="Filter maps..."/>
			</div>
			<component :is="$components.MapViewer" :map="$core.view.mapViewerSelectedMap" :loader="$core.view.mapViewerTileLoader" :tile-size="512" :zoom="12" :mask="$core.view.mapViewerChunkMask" :grid-size="$core.view.mapViewerGridSize" v-model:selection="$core.view.mapViewerSelection" :selectable="!$core.view.mapViewerIsWMOMinimap" :markers="$core.view.config.mapViewerShowEncounters ? $core.view.mapViewerMarkers : []"></component>
			<div class="spaced-preview-controls">
				<input v-if="$core.view.mapViewerHasWorldModel" type="button" value="Export Global WMO" @click="export_map_wmo" :class="{ disabled: $core.view.isBusy }"/>
				<input v-if="$core.view.mapViewerHasWorldModel" type="button" value="Export WMO Minimap" @click="export_map_wmo_minimap" :class="{ disabled: $core.view.isBusy }"/>
				<input type="button" value="Recommended Metin2 map settings" :disabled="$core.view.isBusy" @click="apply_recommended_map_profile"/>
				<input type="button" value="Metin2 Map Creator" :disabled="$core.view.isBusy" @click="mapCreatorOpen = !mapCreatorOpen"/>
				<input type="button" value="Open in Map Viewer (3D)" @click="view_map" :disabled="$core.view.isBusy || !$core.view.mapViewerSelectedDir"/>
				<component v-if="!$core.view.mapViewerIsWMOMinimap" :is="$components.MenuButton" :options="$core.view.menuButtonMapExport" :default="$core.view.config.exportMapFormat" @change="$core.view.config.exportMapFormat = $event" :disabled="$core.view.isBusy || $core.view.mapViewerSelection.length === 0" @click="export_map"></component>
			</div>

			<div id="maps-sidebar" class="sidebar" :style="mapCreatorOpen ? {overflowY:\'auto\',minHeight:0} : {}">
				<template v-if="mapCreatorOpen">
					<span class="header">Metin2 Map Creator</span>
					<p>Inspect an exported bundle and create a new native terrain map. Existing maps are never overwritten.</p>
					<fieldset :disabled="$core.view.isBusy" style="border:0; padding:0; margin:0; min-width:0;">
						<span class="header">New export provenance</span>
						<label><input type="checkbox" v-model="captureEnabled"/> Capture pinned source and tool evidence for new Metin2 map exports</label>
						<p v-if="!captureEnabled">Legacy export selected explicitly: no complete provenance, no automatic retry eligibility.</p>
						<label>Local INT producer manifest (absolute JSON path)</label>
						<input type="text" v-model="captureProducerFile"/>
						<label>Independently recorded producer manifest SHA-256</label>
						<input type="text" v-model="captureProducerDigest"/>
						<p>Observations are not an INT retry approval. Failed dependency closures stay incomplete.</p>
						<input type="button" value="Run isolated Stormwind 12-ID diagnostic" @click="run_stormwind_diagnostic"/>
						<hr/>
						<label>Terrain bundle</label>
						<component :is="$components.FileField" v-model="mapCreator.bundle"></component>
						<hr/>
						<span class="header">Retry failed models</span>
						<input type="button" value="Read-only retry inspection" @click="inspect_retry_bundle" :disabled="!mapCreator.bundle.trim()"/>
						<div v-if="retryAudit && retryBundle===mapCreator.bundle.trim()">
							<p>{{retryAudit.bundle.converted}} verified successful | {{retryAudit.bundle.failed}} failed</p>
							<p>Provenance: {{retryApproved?'Approved evidence checked; native/source verification still required':'NOT APPROVED'}}</p>
							<p v-if="retryAudit.capture">Captured revision {{retryAudit.capture.revisionId}} (observations/lineage, not approval).</p><p v-if="!retryApproved">{{retryAudit.missingHistoricalProof.join('; ')}}</p>
							<details v-if="retryAudit.bundle.failed"><summary>Failed model jobs</summary><p v-for="job in retryAudit.observedJobs.filter(j=>j.status==='failed')" :key="job.key" style="overflow-wrap:anywhere;">{{job.key}}: {{job.error}}</p></details>
							<label>INT-approved evidence JSON (absolute file path)</label>
							<input type="text" v-model="retryEvidence" @input="retryApproved=false"/>
							<label>Independently recorded INT SHA-256</label>
							<input type="text" v-model="retryDigest" @input="retryApproved=false"/>
							<input type="button" value="Verify approved evidence" @click="check_retry_evidence"/>
							<input type="button" value="Retry failed models into new revision" :disabled="!retryApproved" @click="run_retry"/>
						</div>
						<p style="white-space:pre-wrap;overflow-wrap:anywhere;">{{retryStatus}}</p>
						<input v-if="retryRevision" type="button" value="Use new bundle revision" @click="use_retry_revision"/>
						<hr/>
						<label>World scale (cm per WoW unit)</label>
						<input type="number" min="60" max="110" step="1" v-model.number="mapCreator.worldScale" @input="mapCreatorInspection=null"/>
						<p>96 = original import. Other scales require Native Instance Scaling for model placement. Re-inspect after changing scale.</p>
						<div style="display:flex; flex-direction:column; gap:4px; min-width:0;">
							<input type="button" value="Inspect bundle" @click="run_map_creator(true)" style="width:100%; min-width:0;"/>
							<button type="button" @click="capture_terrain_materials" :disabled="!mapCreator.bundle.trim()" style="width:100%; white-space:normal; overflow-wrap:anywhere; height:auto;">Capture original terrain materials (no models)</button>
						</div>
						<p>Material capture is source-only; installing advanced sidecars into a map is separately limited by size and scale.</p>
						<div v-if="mapCreatorInspection && mapCreatorInspectedBundle === mapCreator.bundle.trim()">
							<p>{{ mapCreatorInspection.mapSize.join(' x ') }} sectors | Scale {{mapCreatorInspection.cmPerWowUnit}} | {{ mapCreatorInspection.textureFileDataIDs.length }} terrain textures</p>
							<p v-if="mapCreatorInspection.cmPerWowUnit !== 96">Source extent: {{(mapCreatorInspection.sourceExtentCm[0]/100).toFixed(2)}} x {{(mapCreatorInspection.sourceExtentCm[1]/100).toFixed(2)}} m. Padding has blocked attributes.</p>
							<p v-for="reason in mapCreatorInspection.capabilities.advancedTerrainReasons" :key="reason" style="overflow-wrap:anywhere;">{{reason}}</p>
							<p v-if="mapCreatorInspection.capabilities.largeMapAuthoringRequired">Jolt/Playtest/server compiler limit: 64 sectors; this bundle has {{mapCreatorInspection.capabilities.sectors}}. Native model authoring is separate.</p>
							<p v-if="mapCreatorInspection.legacyUVRefresh">Old bundle: corrected UV scale will be installed as a new TextureSet without re-export.</p>
							<p v-if="mapCreatorInspection.textureUVConflicts.length">UV scale conflicts: {{mapCreatorInspection.textureUVConflicts.length}} (most frequent scale used).</p>
							<p>Water layers (verify source LiquidType IDs):</p>
							<div v-for="liquid in mapCreatorLiquids" :key="liquid.id">ID {{liquid.id}}: {{liquid.flat}} flat, {{liquid.nonFlat}} sloped, {{liquid.invalidDimensions + liquid.empty}} other skipped</div>
							<p v-if="!mapCreatorLiquids.length">No MH2O layers found.</p>
							<p v-if="mapCreatorInspection.modelExport && mapCreatorInspection.modelExport.objectScaling === 'instance'">Native instance scaling: requires an object-scaling compatible WorldEditor/client and matching compiler. Do not open the resulting map in older builds.</p>
							<p v-if="mapCreatorInspection.incomplete">INCOMPLETE source bundle; review inventory and model-export.json (if present).</p>
							<p v-if="mapCreatorInspection.modelExport">Native models in bundle: {{mapCreatorInspection.modelExport.converted}} converted, {{mapCreatorInspection.modelExport.failed}} failed. Enable experimental installation below to place supported models.</p>
						</div>
						<label>Water IDs (blank = no water)</label>
						<input type="text" v-model="mapCreator.waterTypes" placeholder="e.g. 2,5"/>
						<label>Map output parent folder</label>
						<component :is="$components.FileField" v-model="mapCreator.mapParent"></component>
						<label>New map name</label>
						<input type="text" v-model="mapCreator.mapName"/>
						<label>TextureSet directory</label>
						<component :is="$components.FileField" v-model="mapCreator.textureSets"></component>
						<label>DDS directory (matches game texture prefix)</label>
						<component :is="$components.FileField" v-model="mapCreator.dds"></component>
						<label>Environment filename (.msenv, optional)</label>
						<input type="text" v-model="mapCreator.environment" placeholder="Blank = WorldEditor default"/>
						<template v-if="mapCreator.environment.trim()">
							<label>Environment directory</label>
							<component :is="$components.FileField" v-model="mapCreator.environmentDir"></component>
						</template>
						<template v-if="mapCreatorInspection && mapCreatorInspectedBundle === mapCreator.bundle.trim()">
							<label class="ui-checkbox"><input type="checkbox" v-model="mapCreator.installModels" :disabled="!mapCreator.installModels && !mapCreatorInspection.capabilities.modelImportSupported"/><span>Install and place native models (experimental)</span></label>
							<p v-for="reason in mapCreatorInspection.capabilities.modelImportReasons" :key="reason">{{reason}}</p>
							<template v-if="mapCreator.installModels">
								<label v-if="mapCreatorInspection.capabilities.largeMapAuthoringRequired" class="ui-checkbox" style="align-items:flex-start;"><input type="checkbox" v-model="mapCreator.largeMapAuthoring"/><span style="white-space:normal;">Large map authoring only (no Jolt/Playtest/server compilation)</span></label>
								<label>Ymir Work root</label>
								<component :is="$components.FileField" v-model="mapCreator.ymirRoot"></component>
								<label>WorldEditor Property directory</label>
								<component :is="$components.FileField" v-model="mapCreator.propertyDir"></component>
								<p>Uses absolute Z, generates building properties and collision bindings. Unsupported placements are listed in the import report. Restart the editor after import.</p>
							</template>
						</template>
						<input type="button" value="Create Metin2 map" :disabled="!mapCreatorCanCreate" @click="run_map_creator(false)"/>
						<input v-if="mapCreatorOutput" type="button" value="Open generated map folder" @click="open_map_creator_output"/>
					</fieldset>
					<input v-if="retryBusy" type="button" value="Cancel retry / inspection" @click="retryCancelled=true"/>
					<p style="white-space:pre-wrap; overflow-wrap:anywhere;">{{mapCreatorStatus}}</p>
				</template>

				<span class="header">Map Display</span>
				<label class="ui-checkbox" title="Overlay red markers where dungeon/raid encounters take place">
					<input type="checkbox" v-model="$core.view.config.mapViewerShowEncounters"/>
					<span>Show Encounters</span>
				</label>
				<span class="header">Export Options</span>
				<label class="ui-checkbox" title="Include WMO objects (large objects such as buildings)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeWMO"/>
					<span>Export WMO</span>
				</label>
				<label class="ui-checkbox" v-if="$core.view.config.mapsIncludeWMO" title="Include objects inside WMOs (interior decorations)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeWMOSets"/>
					<span>Export WMO Sets</span>
				</label>
				<label class="ui-checkbox" title="Export M2 objects on this tile (smaller objects such as trees)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeM2"/>
					<span>Export M2</span>
				</label>
				<label class="ui-checkbox" title="Export foliage used on this tile (grass, etc)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeFoliage"/>
					<span>Export Foliage</span>
				</label>
				<label v-if="!$core.view.config.mapsExportRaw" class="ui-checkbox" title="Export raw liquid data (water, lava, etc)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeLiquid"/>
					<span>Export Liquids</span>
				</label>
				<label class="ui-checkbox" title="Export client-side interactable objects (signs, banners, etc)">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeGameObjects"/>
					<span>Export G-Objects</span>
				</label>
				<label v-if="!$core.view.config.mapsExportRaw" class="ui-checkbox" title="Include terrain holes for WMOs">
					<input type="checkbox" v-model="$core.view.config.mapsIncludeHoles"/>
					<span>Include Holes</span>
				</label>
				<span class="header">Model Textures</span>
				<label class="ui-checkbox" title="Include textures when exporting models">
					<input type="checkbox" v-model="$core.view.config.modelsExportTextures"/>
					<span>Textures</span>
				</label>
				<label v-if="$core.view.config.modelsExportTextures" class="ui-checkbox" title="Include alpha channel in exported model textures">
					<input type="checkbox" v-model="$core.view.config.modelsExportAlpha"/>
					<span>Texture Alpha</span>
				</label>
				<template v-if="!$core.view.config.mapsExportRaw">
					<span class="header">Terrain Texture Quality</span>
					<component :is="$components.MenuButton" :options="$core.view.menuButtonTextureQuality" :default="$core.view.config.exportMapQuality" @change="$core.view.config.exportMapQuality = $event" :disabled="$core.view.isBusy" :dropdown="true"></component>
					<span class="header">Heightmaps</span>
					<component :is="$components.MenuButton" :options="$core.view.menuButtonHeightmapResolution" :default="$core.view.config.heightmapResolution" @change="$core.view.config.heightmapResolution = $event" :disabled="$core.view.isBusy" :dropdown="true"></component>
					<component :is="$components.MenuButton" :options="$core.view.menuButtonHeightmapBitDepth" :default="$core.view.config.heightmapBitDepth" @change="$core.view.config.heightmapBitDepth = $event" :disabled="$core.view.isBusy" :dropdown="true" style="margin-top: 5px"></component>
					<template v-if="$core.view.config.heightmapResolution === -1">
						<span class="header" style="margin-top: 10px">Heightmap Resolution</span>
						<input type="number" v-model.number="$core.view.config.heightmapCustomResolution" :disabled="$core.view.isBusy" min="1" step="1" style="width: 100%; margin: unset; margin-top: 5px; padding: 10px; box-sizing: border-box;">
					</template>
				</template>
			</div>
		</div>
	`,

	data() {
		return {mapCreatorOpen:false,mapCreator:{bundle:'',worldScale:96,mapParent:'D:/ymir work',mapName:'metin2_map_wow_test',textureSets:'D:/ymir work/textureset',dds:'',environmentDir:'D:/ymir work/environment',environment:'',waterTypes:'',installModels:false,largeMapAuthoring:false,ymirRoot:'D:/ymir work',propertyDir:''},mapCreatorInspection:null,mapCreatorInspectedBundle:'',mapCreatorStatus:'',mapCreatorOutput:'',retryAudit:null,retryBundle:'',retryEvidence:'',retryDigest:'',retryApproved:false,retryStatus:'',retryRevision:'',retryBusy:false,retryCancelled:false,captureEnabled:true,captureProducerFile:'',captureProducerDigest:''};
	},
	computed: {
		mapCreatorLiquids(){return waterSummary(this.mapCreatorInspection);},
		mapCreatorCanCreate(){
			const inspection=this.mapCreatorInspection;
			if(!inspection||this.mapCreatorInspectedBundle!==this.mapCreator.bundle.trim()||inspection.cmPerWowUnit!==Number(this.mapCreator.worldScale))return false;
			const caps=inspection.capabilities;
			return !this.mapCreator.installModels||(caps.modelImportSupported&&(!caps.largeMapAuthoringRequired||this.mapCreator.largeMapAuthoring));
		}
	},
	methods: {
		retry_cancel(){if(this.retryCancelled)throw Error('Retry cancelled');},
		async capture_session(includeModels,cancel,expectedToolPins=null){
			if(!BUILD_RELEASE)throw Error('Use an independently identified packaged exporter for prospective capture');
			if(!path.isAbsolute(this.captureProducerFile.trim()))throw Error('Set an absolute local INT producer manifest in Map Creator');
			const artifactPath=path.join(constants.INSTALL_PATH,...(process.platform==='darwin'?['app.js']:['src','app.js']));
			return createCaptureSession({config:JSON.parse(JSON.stringify(this.$core.view.config)),casc:this.$core.view.casc,listfile,wrap:bytes=>new RetryBuffer(bytes),artifactPath,packageRoot:constants.INSTALL_PATH,includeModels,expectedToolPins,cancel,
			 producerBytes:await retryFS.readFile(this.captureProducerFile.trim()),producerDigest:this.captureProducerDigest.trim().toLowerCase()});
		},
		async capture_model(job,out,nativeConfig,context,helper){
			const data=context?await context.casc.getFile(job.fileDataID,'root'):await this.$core.view.casc.getFile(job.fileDataID);
			if(job.type==='M2')await new M2Exporter(data,[],job.fileDataID,context).exportAsOBJ(out,false,helper,[],true,job.scale,nativeConfig);
			else if(job.type==='WMO')await new WMOExporter(data,job.fileDataID,context).exportAsOBJ(out,helper,[],false,true,job.scale,nativeConfig);
			else throw Error('Unsupported map model type');
		},
		async run_stormwind_diagnostic(){
			if(this.$core.view.isBusy)return;
			this.retryBusy=true;this.retryCancelled=false;this.$core.view.isBusy++;
			const cancel=()=>this.retry_cancel(),helper={isCancelled:()=>{cancel();return false;},setCurrentTaskName(){},setCurrentTaskMax(){},setCurrentTaskValue(){},clearCurrentTask(){}};
			try{
				this.retryStatus='Checking current source and pinned native diagnostic tools';
				const session=await this.capture_session(true,cancel,diagnosticToolPins);
				const result=await runProspectiveDiagnostics({session,outputRoot:ExportHelper.getExportPath(path.join('diagnostics','stormwind')),convertModel:(j,out,c,context)=>this.capture_model(j,out,c,context,helper),cancel,progress:(name,done,total)=>{this.retryStatus=name+' '+done+'/'+total;}});
				this.retryStatus='DIAGNOSTIC ONLY (not historical retry): '+result.converted+' converted, '+result.failed+' failed. '+result.directory;
			}catch(e){this.retryStatus='Diagnostic error: '+e.message;}finally{this.retryBusy=false;this.$core.view.isBusy--;}
		},
		async retry_options(){
			const bundleRoot=this.mapCreator.bundle.trim();
			if(!path.isAbsolute(bundleRoot)||!path.isAbsolute(this.retryEvidence.trim()))throw Error('Select absolute bundle and evidence paths');
			if(!BUILD_RELEASE)throw Error('Use an independently approved packaged exporter build for native retry');
			const artifactPath=path.join(constants.INSTALL_PATH,...(process.platform==='darwin'?['app.js']:['src','app.js']));
			const config=JSON.parse(JSON.stringify(this.$core.view.config)),casc=this.$core.view.casc;
			return {bundleRoot,approvalBytes:await retryFS.readFile(this.retryEvidence.trim()),approvalSha256:this.retryDigest.trim().toLowerCase(),config,casc,artifactPath,packageRoot:constants.INSTALL_PATH,cancel:()=>this.retry_cancel(),
			 progress:(name,done,total)=>{this.retryStatus=name+' '+done+'/'+total;},wrap:bytes=>new RetryBuffer(bytes),
			 createM2:(data,id,context)=>new M2Exporter(data,[],id,context),createWMO:(data,id,context)=>new WMOExporter(data,id,context)};
		},
		async inspect_retry_bundle(){
			if(this.$core.view.isBusy)return;
			this.retryBusy=true;this.retryCancelled=false;this.retryApproved=false;this.retryAudit=null;this.retryRevision='';this.$core.view.isBusy++;
			try{
				const bundleRoot=this.mapCreator.bundle.trim();if(!path.isAbsolute(bundleRoot))throw Error('Select an absolute bundle directory');
				const audit=await inspectRetryBundle({bundleRoot,cancel:()=>this.retry_cancel(),progress:(name,done,total)=>{this.retryStatus=name+' '+done+'/'+total;}});
				this.retryAudit=audit;this.retryBundle=bundleRoot;this.retryStatus='Read-only inspection complete. '+audit.bundle.converted+' verified, '+audit.bundle.failed+' failed. No retry approval inferred.';
			}catch(e){this.retryStatus='Error: '+e.message;}finally{this.retryBusy=false;this.$core.view.isBusy--;}
		},
		async check_retry_evidence(){
			if(this.$core.view.isBusy)return;
			this.retryBusy=true;this.retryCancelled=false;this.retryApproved=false;this.$core.view.isBusy++;
			try{const o=await this.retry_options(),v=await verifyHostApproval(o);this.retryAudit=v.audit;this.retryBundle=o.bundleRoot;this.retryApproved=true;this.retryStatus='Evidence digest, snapshot, source identity, options and packaged artifact match. Full native and dependency checks run before retry.';}
			catch(e){this.retryStatus='Blocked: '+e.message;}finally{this.retryBusy=false;this.$core.view.isBusy--;}
		},
		async run_retry(){
			if(this.$core.view.isBusy||!this.retryApproved||this.retryBundle!==this.mapCreator.bundle.trim())return;
			this.retryBusy=true;this.retryCancelled=false;this.retryRevision='';this.$core.view.isBusy++;
			try{
				const result=await retryFromHost(await this.retry_options());this.retryRevision=result.directory;
				this.retryStatus=(result.incomplete?'INCOMPLETE revision':'Verified revision')+': '+result.preserved+' preserved, '+result.attempted+' attempted, '+(result.converted-result.preserved)+' recovered, '+result.failed+' failed. '+result.directory+' | Details: retry-report.json';
			}catch(e){this.retryStatus='Error: '+e.message;}
			finally{this.retryApproved=false;this.retryBusy=false;this.$core.view.isBusy--;}
		},
		use_retry_revision(){if(!this.retryRevision||this.$core.view.isBusy)return;this.mapCreator.bundle=this.retryRevision;this.mapCreatorInspection=null;this.mapCreatorInspectedBundle='';this.mapCreator.largeMapAuthoring=false;this.retryAudit=null;this.retryApproved=false;this.retryStatus='New revision selected. Inspect before creating a new map.';},
		async capture_terrain_materials(){
			if(this.$core.view.isBusy)return;
			const helper=new ExportHelper(1,'Terrain material pack');helper.start();
			try{
				const bundle=this.mapCreator.bundle.trim();
				if(!path.isAbsolute(bundle))throw Error('Select the existing terrain bundle directory');
				const result=await captureTerrainMaterials({bundleRoot:bundle,casc:this.$core.view.casc,listfile,WDTLoader,BLPFile,
					log:message=>log.write('%s',message),
					cancel:()=>{if(this.$core.view.exportCancelled)throw Error('Export cancelled');},
					progress:(name,value,max)=>{helper.setCurrentTaskName(name);helper.setCurrentTaskMax(max);helper.setCurrentTaskValue(value);this.mapCreatorStatus=name+' '+value+'/'+max;}});
				this.mapCreatorStatus='Material pack: '+result.directory+' | '+result.blendMode+' | '+result.textureCount+' source textures'+(result.verification.wdtExact?'':' | Changed WDT accepted; selected ADTs verified');
				helper.mark(result.directory,true);
			}catch(e){this.mapCreatorStatus='Error: '+e.message;helper.mark('Terrain material pack',false,e.message,e.stack);}
			finally{helper.finish();}
		},
		async run_map_creator(inspect) {
			if(this.$core.view.isBusy)return;
			this.$core.view.isBusy++;
			try{
				this.mapCreatorStatus=inspect?'Inspecting bundle...':'Creating map...';
				if(inspect){this.mapCreatorInspection=null;this.mapCreatorInspectedBundle='';this.mapCreator.largeMapAuthoring=false;}
				else {if(!this.mapCreatorCanCreate)throw Error('Inspect the current bundle and confirm a supported import mode first');this.mapCreatorOutput='';}
				const form={...this.mapCreator},args=mapCreatorArgs(form,inspect,path);
				const src=process.platform==='darwin'?constants.INSTALL_PATH:path.join(constants.INSTALL_PATH,'src');
				const result=await runMapWorker(Worker,path.join(src,'js','workers','metin2-map-convert.js'),args,p=>{this.mapCreatorStatus=p.label+' '+p.value+'/'+p.max;});
				if(inspect){
					this.mapCreatorInspection=result;this.mapCreatorInspectedBundle=form.bundle.trim();
					this.mapCreator.dds=result.texturePrefix||this.mapCreator.dds;
					// Retain model-install intent: an unsupported mode blocks creation until the user deliberately deselects it or changes scale.
					this.mapCreatorStatus='Inspection complete. Choose verified water IDs and create a new map.';
				}else{
					this.mapCreatorOutput=result.output;this.mapCreatorStatus=result.message+(result.objectImport?`\nObjects: ${result.objectImport.placed} placed, ${result.objectImport.skipped} skipped. See wow-object-import.json. Restart WorldEditor.`:"");
				}
			}catch(e){this.mapCreatorStatus='Error: '+e.message;this.$core.setToast('error',e.message,null,-1);}
			finally{this.$core.view.isBusy--;}
		},
		open_map_creator_output(){if(this.mapCreatorOutput)nw.Shell.openItem(this.mapCreatorOutput);},
		view_map() {
			this.$core.view.mapViewerMapDir = selected_map_dir;
			this.$core.view.mapViewerMapName = selected_map_name;
			this.$core.view.mapViewerMapId = selected_map_id;
			this.$core.view.mapViewerActive = true;
		},

		handle_map_context(data) {
			this.$core.view.contextMenus.nodeMap = {
				selection: data.selection,
				count: data.selection.length
			};
		},

		copy_map_names(selection) {
			const names = selection.map(entry => {
				const map = parse_map_entry(entry);
				return map.name;
			});
			nw.Clipboard.get().set(names.join('\n'), 'text');
		},

		copy_map_internal_names(selection) {
			const names = selection.map(entry => {
				const map = parse_map_entry(entry);
				return map.dir;
			});
			nw.Clipboard.get().set(names.join('\n'), 'text');
		},

		copy_map_ids(selection) {
			const ids = selection.map(entry => {
				const map = parse_map_entry(entry);
				return map.id;
			});
			nw.Clipboard.get().set(ids.join('\n'), 'text');
		},

		copy_map_export_paths(selection) {
			const paths = selection.map(entry => {
				const map = parse_map_entry(entry);
				return ExportHelper.getExportPath(path.join('maps', map.dir));
			});
			nw.Clipboard.get().set(paths.join('\n'), 'text');
		},

		open_map_export_directory(selection) {
			if (selection.length === 0)
				return;

			const map = parse_map_entry(selection[0]);
			const dir = ExportHelper.getExportPath(path.join('maps', map.dir));
			nw.Shell.openItem(dir);
		},

		async load_map(mapID, mapDir, mapName) {
			const map_dir_lower = mapDir.toLowerCase();

			this.$core.hideToast();

			selected_map_id = mapID;
			selected_map_dir = map_dir_lower;
			selected_map_name = mapName ?? null;

			selected_wdt = null;
			current_wmo_minimap = null;
			this.$core.view.mapViewerMarkers = [];
			this.$core.view.mapViewerHasWorldModel = false;
			this.$core.view.mapViewerIsWMOMinimap = false;
			this.$core.view.mapViewerGlobalWMO = null;
			this.$core.view.mapViewerGridSize = null;
			this.$core.view.mapViewerSelection.splice(0);

			const wdt_path = util.format('world/maps/%s/%s.wdt', map_dir_lower, map_dir_lower);
			log.write('loading map preview for %s (%d)', map_dir_lower, mapID);

			try {
				const data = await this.$core.view.casc.getFileByName(wdt_path);
				const wdt = selected_wdt = new WDTLoader(data);
				wdt.load();

				if (wdt.worldModelPlacement)
					this.$core.view.mapViewerHasWorldModel = true;

				const has_terrain = wdt.tiles && wdt.tiles.some(tile => tile === 1);
				const has_global_wmo = wdt.worldModelPlacement !== undefined;

				if (!has_terrain && has_global_wmo) {
					// resolve global WMO file data ID for map viewer
					const placement = wdt.worldModelPlacement;
					let gwmo_id = 0;
					if (wdt.worldModel)
						gwmo_id = listfile.getByFilename(wdt.worldModel);
					if (!gwmo_id)
						gwmo_id = placement.id;

					if (gwmo_id)
						this.$core.view.mapViewerGlobalWMO = { file_data_id: gwmo_id, placement };

					// try to load WMO minimap
					await this.setup_wmo_minimap(wdt);

					if (current_wmo_minimap) {
						this.$core.view.mapViewerTileLoader = load_wmo_minimap_tile;
						this.$core.view.mapViewerChunkMask = current_wmo_minimap.mask;
						this.$core.view.mapViewerGridSize = current_wmo_minimap.grid_size;
						this.$core.view.mapViewerIsWMOMinimap = true;
						this.$core.view.mapViewerSelectedMap = mapID;
						this.$core.view.mapViewerSelectedDir = mapDir;
						this.load_wmo_encounter_markers(mapID, current_wmo_minimap, placement);
						this.$core.setToast('info', 'Showing WMO minimap. Use "Export Global WMO" to export the world model.', null, 6000);
						return;
					}

					this.$core.setToast('info', 'This map has no terrain tiles. Use "Export Global WMO" to export the world model.', null, 6000);
				}

				// use terrain minimap loader
				this.$core.view.mapViewerTileLoader = load_map_tile;
				this.$core.view.mapViewerChunkMask = wdt.tiles;
				this.$core.view.mapViewerSelectedMap = mapID;
				this.$core.view.mapViewerSelectedDir = mapDir;
				this.load_encounter_markers(mapID);
			} catch (e) {
				log.write('cannot load %s, defaulting to all chunks enabled', wdt_path);
				this.$core.view.mapViewerTileLoader = load_map_tile;
				this.$core.view.mapViewerChunkMask = null;
				this.$core.view.mapViewerSelectedMap = mapID;
				this.$core.view.mapViewerSelectedDir = mapDir;
				this.load_encounter_markers(mapID);
			}
		},

		// resolve journal encounter markers for dungeon/raid maps, non-blocking
		async load_encounter_markers(mapID) {
			const markers = await journal_encounters.get_encounters_for_map(mapID);

			// ignore if the user switched maps while resolving
			if (this.$core.view.mapViewerSelectedMap === mapID)
				this.$core.view.mapViewerMarkers = markers;
		},

		// resolve encounter markers projected onto a global WMO minimap, non-blocking
		async load_wmo_encounter_markers(mapID, minimap_data, placement) {
			const markers = await journal_encounters.get_wmo_encounters_for_map(mapID, minimap_data, placement);

			if (this.$core.view.mapViewerSelectedMap === mapID)
				this.$core.view.mapViewerMarkers = markers;
		},

		async setup_wmo_minimap(wdt) {
			try {
				const placement = wdt.worldModelPlacement;
				let file_data_id = 0;

				if (wdt.worldModel) {
					file_data_id = listfile.getByFilename(wdt.worldModel);
					if (!file_data_id)
						return;
				} else {
					if (!placement.id)
						return;

					file_data_id = placement.id;
				}

				const wmo_data = await this.$core.view.casc.getFile(file_data_id);
				const wmo = new WMOLoader(wmo_data, file_data_id);
				await wmo.load();

				const wmo_id = wmo.wmoID;
				if (!wmo_id)
					return;

				await wmo_minimap.load_minimap_textures();
				current_wmo_minimap = wmo_minimap.compute_minimap_layout(wmo_id, wmo.groupInfo);

				if (current_wmo_minimap)
					log.write('loaded WMO minimap: %d tiles, %dx%d canvas, %dx%d grid', current_wmo_minimap.tiles.length, current_wmo_minimap.canvas_width, current_wmo_minimap.canvas_height, current_wmo_minimap.grid_width, current_wmo_minimap.grid_height);
			} catch (e) {
				log.write('failed to setup WMO minimap: %s', e.message);
				current_wmo_minimap = null;
			}
		},

		async export_map_wmo() {
			const helper = new ExportHelper(1, 'WMO');
			helper.start();

			try {
				if (!selected_wdt || !selected_wdt.worldModelPlacement)
					throw new Error('map does not contain a world model.');

				const placement = selected_wdt.worldModelPlacement;
				let file_data_id = 0;
				let file_name;

				if (selected_wdt.worldModel) {
					file_name = selected_wdt.worldModel;
					file_data_id = listfile.getByFilename(file_name);

					if (!file_data_id)
						throw new Error('invalid world model path: ' + file_name);
				} else {
					if (placement.id === 0)
						throw new Error('map does not define a valid world model.');

					file_data_id = placement.id;
					file_name = listfile.getByID(file_data_id) || 'unknown_' + file_data_id + '.wmo';
				}

				const mark_file_name = ExportHelper.replaceExtension(file_name, '.obj');
				const export_path = ExportHelper.getExportPath(mark_file_name);

				const data = await this.$core.view.casc.getFile(file_data_id);
				const wmo = new WMOExporter(data, file_data_id);

				wmo.setDoodadSetMask({ [placement.doodadSetIndex]: { checked: true } });
				await wmo.exportAsOBJ(export_path, helper);

				if (helper.isCancelled())
					return;

				helper.mark(mark_file_name, true);
			} catch (e) {
				helper.mark('world model', false, e.message, e.stack);
			}

			WMOExporter.clearCache();
			helper.finish();
		},

		async export_map_wmo_minimap() {
			const helper = new ExportHelper(1, 'minimap');
			helper.start();

			try {
				let minimap_data = current_wmo_minimap;

				if (!minimap_data) {
					if (!selected_wdt || !selected_wdt.worldModelPlacement)
						throw new Error('map does not contain a world model.');

					await this.setup_wmo_minimap(selected_wdt);
					minimap_data = current_wmo_minimap;

					if (!minimap_data)
						throw new Error('no minimap textures found for this WMO.');
				}

				const filename = `${selected_map_dir}_wmo_minimap.png`;
				const relative_path = path.join('maps', selected_map_dir, filename);
				const out_path = ExportHelper.getExportPath(relative_path);

				await wmo_minimap.export_minimap(minimap_data, this.$core.view.casc, out_path, helper, selected_wdt.worldModelPlacement, selected_map_id, selected_map_name);

				if (helper.isCancelled())
					return;

				const export_paths = this.$core.openLastExportStream();
				await export_paths?.writeLine('png:' + out_path);
				export_paths?.close();

				helper.mark(relative_path, true);
			} catch (e) {
				helper.mark('WMO minimap', false, e.message, e.stack);
			}

			helper.finish();
		},

		apply_recommended_map_profile() {
			if(this.$core.view.isBusy)return;
			const cfg=this.$core.view.config,id='map-instance';
			try {
				Object.assign(cfg,recommendedProfile(cfg,id));
				const missing=missingRecommendedTools(cfg,id,process.env);
				this.$core.setToast(missing.length?'error':'success',missing.length?'Map profile applied. Configure: '+missing.join(', '):'Recommended map settings active. Native Instance Scaling selected; choose world scale in Map Creator.');
			} catch(e){this.$core.setToast('error',e.message);}
		},
		async export_map() {
			const format = this.$core.view.config.exportMapFormat;
			if (format === 'OBJ')
				await this.export_selected_map();
			else if (format === 'PNG')
				await this.export_selected_map_as_png();
			else if (format === 'RAW')
				await this.export_selected_map_as_raw();
			else if (format === 'METIN2_TERRAIN' || format === 'METIN2_OBJECT_INVENTORY' || format === 'METIN2_OBJECT_MODELS' || format === 'METIN2_INSTANCE_MODELS')
				await this.export_selected_map_as_metin2_terrain(format !== 'METIN2_TERRAIN', format === 'METIN2_OBJECT_MODELS' || format === 'METIN2_INSTANCE_MODELS', format === 'METIN2_INSTANCE_MODELS' ? 'instance' : 'baked');
			else if (format === 'MINIMAP')
				await this.export_selected_minimap_tiles();
			else if (format === 'HEIGHTMAPS')
				await this.export_selected_map_as_heightmaps();
		},

		async export_selected_map() {
			const export_tiles = this.$core.view.mapViewerSelection;
			const export_quality = this.$core.view.config.exportMapQuality;

			if (export_tiles.length === 0)
				return this.$core.setToast('error', 'You haven\'t selected any tiles; hold shift and click on a map tile to select it.', null, -1);

			const helper = new ExportHelper(export_tiles.length, 'tile');
			helper.start();

			const dir = ExportHelper.getExportPath(path.join('maps', selected_map_dir));
			const export_paths = this.$core.openLastExportStream();
			const mark_path = path.join('maps', selected_map_dir, selected_map_dir);

			for (const index of export_tiles) {
				if (helper.isCancelled())
					break;

				const adt = new ADTExporter(selected_map_id, selected_map_dir, index);

				let game_objects = undefined;
				if (this.$core.view.config.mapsIncludeGameObjects === true) {
					const start_x = MAP_OFFSET - (adt.tileX * TILE_SIZE) - TILE_SIZE;
					const start_y = MAP_OFFSET - (adt.tileY * TILE_SIZE) - TILE_SIZE;
					const end_x = start_x + TILE_SIZE;
					const end_y = start_y + TILE_SIZE;

					game_objects = await collect_game_objects(selected_map_id, obj => {
						const [posX, posY] = obj.Pos;
						return posX > start_x && posX < end_x && posY > start_y && posY < end_y;
					});
				}

				try {
					const out = await adt.export(dir, export_quality, game_objects, helper);
					await export_paths?.writeLine(out.type + ':' + out.path);
					helper.mark(mark_path, true);
				} catch (e) {
					helper.mark(mark_path, false, e.message, e.stack);
				}
			}

			export_paths?.close();
			ADTExporter.clearCache();
			helper.finish();
		},

		async export_selected_map_as_metin2_terrain(includeObjectInventory = false, includeModels = false, objectScaling = 'baked') {
			const tiles = [...this.$core.view.mapViewerSelection];
			const helper = new ExportHelper(1, 'Metin2 terrain bundle');
			helper.start();
			try {
				const cancel=()=>{if(this.$core.view.exportCancelled)throw Error('Export cancelled');};
				const capture=this.captureEnabled?await this.capture_session(includeModels,cancel):null;
				const result = await exportTerrainBundle({
					tiles, mapDir: selected_map_dir, includeObjectInventory, objectScaling,capture,
					convertModel: includeModels ? (job,out,nativeConfig,context)=>this.capture_model(job,out,nativeConfig,context??null,helper) : null,
					outputRoot: ExportHelper.getExportPath(path.join('maps', selected_map_dir, 'metin2')),
					config: capture?.config??this.$core.view.config, casc: this.$core.view.casc, listfile, WDTLoader, ADTLoader, BLPFile,
					cancel,
					progress: (name, value, max) => {
						helper.setCurrentTaskName(name);
						helper.setCurrentTaskMax(max);
						helper.setCurrentTaskValue(value);
					}
				});
				this.mapCreator.bundle=result.directory;
				this.mapCreatorOpen=true;
				this.mapCreatorInspection=null;
				this.mapCreatorInspectedBundle='';
				this.mapCreatorStatus=(result.incomplete?'INCOMPLETE bundle: some requested objects or models are missing. Inspect reports before creating a partial map.':'Bundle exported. Inspect it to create a map.')+(result.modelExport?' Models: '+result.modelExport.converted+' converted, '+result.modelExport.failed+' failed. See objects/model-export.json.':'')+(capture?' Provenance observations: provenance.json (not an approval).':' Legacy unpinned export; no automatic retry eligibility.');
				const stream = this.$core.openLastExportStream();
				try { if(!result.incomplete)await stream?.writeLine('METIN2_TERRAIN:' + result.directory); }
				finally { stream?.close(); }
				helper.mark(path.join(ExportHelper.getRelativeExport(result.directory), 'terrain-bundle.json'), !result.incomplete, result.incomplete?this.mapCreatorStatus:undefined);
			} catch (e) {
				this.mapCreatorStatus='Error: '+e.message;
				helper.mark('Metin2 terrain', false, e.message, e.stack);
			} finally { helper.finish(); }
		},

		async export_selected_map_as_raw() {
			const export_tiles = this.$core.view.mapViewerSelection;

			if (export_tiles.length === 0)
				return this.$core.setToast('error', 'You haven\'t selected any tiles; hold shift and click on a map tile to select it.', null, -1);

			const helper = new ExportHelper(export_tiles.length, 'tile');
			helper.start();

			const dir = ExportHelper.getExportPath(path.join('maps', selected_map_dir));
			const export_paths = this.$core.openLastExportStream();
			const mark_path = path.join('maps', selected_map_dir, selected_map_dir);

			for (const index of export_tiles) {
				if (helper.isCancelled())
					break;

				const adt = new ADTExporter(selected_map_id, selected_map_dir, index);

				try {
					const out = await adt.export(dir, 0, undefined, helper);
					await export_paths?.writeLine(out.type + ':' + out.path);
					helper.mark(mark_path, true);
				} catch (e) {
					helper.mark(mark_path, false, e.message, e.stack);
				}
			}

			export_paths?.close();
			ADTExporter.clearCache();
			helper.finish();
		},

		async export_selected_map_as_png() {
			const export_tiles = this.$core.view.mapViewerSelection;

			if (export_tiles.length === 0)
				return this.$core.setToast('error', 'You haven\'t selected any tiles; hold shift and click on a map tile to select it.', null, -1);

			const helper = new ExportHelper(export_tiles.length + 1, 'tile');
			helper.start();

			try {
				const tile_coords = export_tiles.map(index => ({
					index,
					x: Math.floor(index / constants.GAME.MAP_SIZE),
					y: index % constants.GAME.MAP_SIZE
				}));

				const min_x = Math.min(...tile_coords.map(t => t.x));
				const max_x = Math.max(...tile_coords.map(t => t.x));
				const min_y = Math.min(...tile_coords.map(t => t.y));
				const max_y = Math.max(...tile_coords.map(t => t.y));

				const first_tile = await load_map_tile(tile_coords[0].x, tile_coords[0].y, 512);
				if (!first_tile)
					throw new Error('unable to load first tile to determine tile size');

				const tile_size = first_tile.width;
				log.write('detected tile size: %dx%d pixels', tile_size, tile_size);

				const tiles_wide = (max_x - min_x) + 1;
				const tiles_high = (max_y - min_y) + 1;
				const final_width = tiles_wide * tile_size;
				const final_height = tiles_high * tile_size;

				log.write('PNG canvas %dx%d pixels (%d x %d tiles)', final_width, final_height, tiles_wide, tiles_high);

				const writer = new TiledPNGWriter(final_width, final_height, tile_size);

				for (const tile_coord of tile_coords) {
					if (helper.isCancelled())
						break;

					const tile_data = await load_map_tile(tile_coord.x, tile_coord.y, tile_size);

					if (tile_data) {
						const rel_x = tile_coord.x - min_x;
						const rel_y = tile_coord.y - min_y;

						writer.addTile(rel_x, rel_y, tile_data);
						log.write('added tile %d,%d at position %d,%d', tile_coord.x, tile_coord.y, rel_x, rel_y);
						helper.mark(`Tile ${tile_coord.x} ${tile_coord.y}`, true);
					} else {
						log.write('failed to load tile %d,%d, leaving gap', tile_coord.x, tile_coord.y);
						helper.mark(`Tile ${tile_coord.x} ${tile_coord.y}`, false, 'Tile not available');
					}
				}

				const sorted_tiles = [...export_tiles].sort((a, b) => a - b);
				const tile_hash = crypto.createHash('md5').update(sorted_tiles.join(',')).digest('hex').substring(0, 8);

				const filename = `${selected_map_dir}_${tile_hash}.png`;
				const out_path = ExportHelper.getExportPath(path.join('maps', selected_map_dir, filename));

				await writer.write(out_path);

				const stats = writer.getStats();
				log.write('map export complete: %s (%d tiles)', out_path, stats.totalTiles);

				// sidecar describing the stitched image's world-space placement. world_x =
				// north, world_y = west (yards), matching the wmo minimap sidecar so a single
				// loader handles both. image axes: horizontal = tileY (x), vertical = tileX (y);
				// top-left is (min_x, min_y), bottom-right spans one tile past (max_x, max_y).
				const meta = new JSONWriter(out_path.replace(/\.[^.\\/]+$/, '.json'));
				meta.addProperty('map_id', selected_map_id);
				meta.addProperty('map_dir', selected_map_dir);
				meta.addProperty('map_name', selected_map_name);
				meta.addProperty('tile_size', tile_size);
				meta.addProperty('tiles', { min_x, max_x, min_y, max_y, wide: tiles_wide, high: tiles_high });
				meta.addProperty('image', { width: final_width, height: final_height });
				meta.addProperty('corners', {
					top_left: {
						world_x: (32 - min_y) * TILE_SIZE,
						world_y: (32 - min_x) * TILE_SIZE,
					},
					bottom_right: {
						world_x: (32 - (max_y + 1)) * TILE_SIZE,
						world_y: (32 - (max_x + 1)) * TILE_SIZE,
					},
				});
				meta.addProperty('modf', null);
				await meta.write();
				log.write('map export meta written: %s', meta.out);

				const export_paths = this.$core.openLastExportStream();
				await export_paths?.writeLine('png:' + out_path);
				export_paths?.close();

				helper.mark(path.join('maps', selected_map_dir, filename), true);

			} catch (e) {
				helper.mark('PNG export', false, e.message, e.stack);
				log.write('PNG export failed: %s', e.message);
			}

			helper.finish();
		},

		async export_selected_minimap_tiles() {
			const export_tiles = this.$core.view.mapViewerSelection;

			if (export_tiles.length === 0)
				return this.$core.setToast('error', 'You haven\'t selected any tiles; hold shift and click on a map tile to select it.', null, -1);

			const helper = new ExportHelper(export_tiles.length, 'tile');
			helper.start();

			const dir = ExportHelper.getExportPath(path.join('maps', selected_map_dir, 'minimap'));
			const export_paths = this.$core.openLastExportStream();

			for (const index of export_tiles) {
				if (helper.isCancelled())
					break;

				const x = Math.floor(index / constants.GAME.MAP_SIZE);
				const y = index % constants.GAME.MAP_SIZE;
				const tile_name = util.format('map%s_%s', x.toString().padStart(2, '0'), y.toString().padStart(2, '0'));
				const mark_path = path.join('maps', selected_map_dir, 'minimap', tile_name);

				try {
					const tile_data = await load_map_tile(x, y, 512);
					if (!tile_data)
						throw new Error('minimap tile not available');

					const png = new PNGWriter(tile_data.width, tile_data.height);
					png.getPixelData().set(tile_data.data);

					const out_path = path.join(dir, tile_name + '.png');
					await png.write(out_path);

					await export_paths?.writeLine('png:' + out_path);
					helper.mark(mark_path, true);
				} catch (e) {
					helper.mark(mark_path, false, e.message, e.stack);
				}
			}

			export_paths?.close();
			helper.finish();
		},

		async initialize() {
			this.$core.showLoadingScreen(3);
			await this.$core.progressLoadingScreen('Loading WMO minimap textures...');

			await wmo_minimap.load_minimap_textures();

			await this.$core.progressLoadingScreen('Loading maps...');

			const maps = [];
			for (const [id, entry] of await db2.Map.getAllRows()) {
				const wdt_path = `world/maps/${entry.Directory}/${entry.Directory}.wdt`;

				if (entry.WdtFileDataID) {
					if (!listfile.existsByID(entry.WdtFileDataID))
						listfile.addEntry(entry.WdtFileDataID, wdt_path);

					maps.push(util.format('%d\x19[%d]\x19%s\x19(%s)', entry.ExpansionID, id, entry.MapName_lang, entry.Directory));
				} else if (listfile.getByFilename(wdt_path)) {
					maps.push(util.format('%d\x19[%d]\x19%s\x19(%s)', entry.ExpansionID, id, entry.MapName_lang, entry.Directory));
				}
			}

			this.$core.view.mapViewerMaps = maps;
			this.$core.hideLoadingScreen();
		},

		async export_selected_map_as_heightmaps() {
			const export_tiles = this.$core.view.mapViewerSelection;
			let export_resolution = this.$core.view.config.heightmapResolution;

			if (export_tiles.length === 0)
				return this.$core.setToast('error', 'You haven\'t selected any tiles; hold shift and click on a map tile to select it.', null, -1);

			if (export_resolution === -1)
				export_resolution = this.$core.view.config.heightmapCustomResolution;

			if (export_resolution <= 0)
				return this.$core.setToast('error', 'Invalid heightmap resolution selected.', null, -1);

			const dir = ExportHelper.getExportPath(path.join('maps', selected_map_dir, 'heightmaps'));
			const export_paths = this.$core.openLastExportStream();

			this.$core.setToast('progress', 'Calculating height range across all tiles...', null, -1, false);
			let global_min_height = Infinity;
			let global_max_height = -Infinity;

			for (let i = 0; i < export_tiles.length; i++) {
				const tile_index = export_tiles[i];

				try {
					const adt = new ADTExporter(selected_map_id, selected_map_dir, tile_index);
					const height_data = await extract_height_data_from_tile(adt, export_resolution);

					if (height_data && height_data.heights) {
						let tile_min = Infinity;
						let tile_max = -Infinity;

						for (let j = 0; j < height_data.heights.length; j++) {
							const height = height_data.heights[j];
							if (height < tile_min)
								tile_min = height;

							if (height > tile_max)
								tile_max = height;
						}

						global_min_height = Math.min(global_min_height, tile_min);
						global_max_height = Math.max(global_max_height, tile_max);

						log.write('tile %d: height range [%f, %f]', tile_index, tile_min, tile_max);
					}
				} catch (e) {
					log.write('failed to extract height data from tile %d: %s', tile_index, e.message);
				}
			}

			if (global_min_height === Infinity || global_max_height === -Infinity) {
				this.$core.hideToast();
				return this.$core.setToast('error', 'No valid height data found in selected tiles', null, -1);
			}

			const height_range = global_max_height - global_min_height;
			log.write('global height range: [%f, %f] (range: %f)', global_min_height, global_max_height, height_range);

			this.$core.hideToast();

			const helper = new ExportHelper(export_tiles.length, 'heightmap');
			helper.start();

			for (let i = 0; i < export_tiles.length; i++) {
				const tile_index = export_tiles[i];

				if (helper.isCancelled())
					break;

				const tile_id = Math.floor(tile_index / constants.GAME.MAP_SIZE) + '_' + (tile_index % constants.GAME.MAP_SIZE);
				const filename = `heightmap_${tile_id}.png`;

				try {
					const adt = new ADTExporter(selected_map_id, selected_map_dir, tile_index);
					const height_data = await extract_height_data_from_tile(adt, export_resolution);

					if (!height_data || !height_data.heights) {
						helper.mark(`heightmap_${tile_id}.png`, false, 'no height data available');
						continue;
					}

					const out_path = path.join(dir, filename);

					const writer = new PNGWriter(export_resolution, export_resolution);
					const bit_depth = this.$core.view.config.heightmapBitDepth;

					if (bit_depth === 32) {
						writer.bytesPerPixel = 4;
						writer.bitDepth = 8;
						writer.colorType = 6;

						const pixel_data = writer.getPixelData();

						for (let j = 0; j < height_data.heights.length; j++) {
							const normalized_height = (height_data.heights[j] - global_min_height) / height_range;
							const float_buffer = new ArrayBuffer(4);
							const float_view = new Float32Array(float_buffer);
							const byte_view = new Uint8Array(float_buffer);
							float_view[0] = normalized_height;

							const pixel_offset = j * 4;
							pixel_data[pixel_offset] = byte_view[0];
							pixel_data[pixel_offset + 1] = byte_view[1];
							pixel_data[pixel_offset + 2] = byte_view[2];
							pixel_data[pixel_offset + 3] = byte_view[3];
						}
					} else if (bit_depth === 16) {
						writer.bytesPerPixel = 2;
						writer.bitDepth = 16;
						writer.colorType = 0;

						const pixel_data = writer.getPixelData();

						for (let j = 0; j < height_data.heights.length; j++) {
							const normalized_height = (height_data.heights[j] - global_min_height) / height_range;
							const gray_value = Math.floor(normalized_height * 65535);
							const pixel_offset = j * 2;

							pixel_data[pixel_offset] = (gray_value >> 8) & 0xFF;
							pixel_data[pixel_offset + 1] = gray_value & 0xFF;
						}
					} else {
						writer.bytesPerPixel = 1;
						writer.bitDepth = 8;
						writer.colorType = 0;

						const pixel_data = writer.getPixelData();

						for (let j = 0; j < height_data.heights.length; j++) {
							const normalized_height = (height_data.heights[j] - global_min_height) / height_range;
							pixel_data[j] = Math.floor(normalized_height * 255);
						}
					}

					await writer.write(out_path);

					await export_paths?.writeLine('png:' + out_path);

					helper.mark(path.join('maps', selected_map_dir, 'heightmaps', filename), true);
					log.write('exported heightmap: %s', out_path);

				} catch (e) {
					helper.mark(filename, false, e.message, e.stack);
					log.write('failed to export heightmap for tile %d: %s', tile_index, e.message);
				}
			}

			export_paths?.close();
			helper.finish();
		}
	},

	async mounted() {
		this.$core.view.mapViewerTileLoader = load_map_tile;

		this.$core.view.$watch('selectionMaps', async selection => {
			const first = selection[0];

			if (!this.$core.view.isBusy && first) {
				const map = parse_map_entry(first);
				if (selected_map_id !== map.id)
					this.load_map(map.id, map.dir, map.name);
			}
		});

		await this.initialize();
	}
};
