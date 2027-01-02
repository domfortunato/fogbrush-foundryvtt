import FogBrushConfig from "./apps/FogBrushConfig.js";
import FogBrushToolbar from "./apps/FogBrushToolbar.js";
import { PATTERNS } from "./clouds.js";

/**
 * A whole-number percentage, `min` (0) to 100. A label or hint is passed only when given: DataField takes an
 * option set to undefined over its own default ("").
 * @param {number|null} initial
 * @param {{min?: number, nullable?: boolean, label?: string, hint?: string}} [options]
 */
function percent(initial, { min = 0, nullable = false, label, hint } = {}) {
	const options = { required: !nullable, nullable, initial, min, max: 100, step: 1, integer: true };
	if (label) options.label = label;
	if (hint) options.hint = hint;
	return new foundry.data.fields.NumberField(options);
}

/** A world setting shown in core's settings window, its name and hint under FOGBRUSH.SETTINGS.<key>. */
function worldSetting(key, options) {
	game.settings.register("fog-brush", key, {
		name: `FOGBRUSH.SETTINGS.${key}.name`, hint: `FOGBRUSH.SETTINGS.${key}.hint`, scope: "world", config: true,
		...options
	});
}

export function registerSettings() {
	const { BooleanField, ColorField, FilePathField, NumberField, SchemaField, StringField } = foundry.data.fields;
	// Register global config settings
	game.settings.registerMenu("fog-brush", "config", {
		name: "FOGBRUSH.SETTINGS.config.name",
		label: "FOGBRUSH.SETTINGS.config.label",
		hint: "FOGBRUSH.SETTINGS.config.hint",
		icon: "fas fa-cloud",
		type: FogBrushConfig,
		restricted: true,
	});

	worldSetting("previewPlayerVision", { default: true, type: Boolean, onChange: () => showFogAsViewed() });
	game.settings.register("fog-brush", "config", {
		scope: "world",
		config: false,
		type: new SchemaField({
			blurEnable: new BooleanField({ initial: true, label: "FOGBRUSH.blurEnable", hint: "FOGBRUSH.blurEnableHint" }),
			gmColorAlpha: percent(60, { label: "FOGBRUSH.gmColorAlpha", hint: "FOGBRUSH.gmColorAlphaHint" }),
			// Blank (null): an Assistant GM sees the fog at the GM opacity, as before this setting existed.
			assistantColorAlpha: percent(null, {
				nullable: true, label: "FOGBRUSH.assistantColorAlpha", hint: "FOGBRUSH.assistantColorAlphaHint"
			}),
			// 100 (opaque) is how players have always seen the fog. Not named `playerColorAlpha`, a key that
			// older Scenes may still carry with a value nobody set for this setting.
			playerFogAlpha: percent(100, { label: "FOGBRUSH.playerFogAlpha", hint: "FOGBRUSH.playerFogAlphaHint" }),
			// Beyond the canvas, the colour the margin shows (the fog as this user sees it) in place of the Scene's
			// Background Color; the Scene's colour itself is left alone (MaskLayer#backgroundColor)
			matchBackground: new BooleanField({
				initial: true, label: "FOGBRUSH.matchBackground", hint: "FOGBRUSH.matchBackgroundHint"
			}),
			// Off: the margin stays fogged whatever is drawn, as before this setting existed (MaskLayer#reach)
			removableMargin: new BooleanField({
				initial: false, label: "FOGBRUSH.removableMargin", hint: "FOGBRUSH.removableMarginHint"
			}),
			// The viewed Level's background, blurred, under the fog colour. Off: the fog is flat colour.
			blurredMap: new BooleanField({ initial: false, label: "FOGBRUSH.blurredMap", hint: "FOGBRUSH.blurredMapHint" }),
			blurredMapStrength: percent(50, {
				min: 1, label: "FOGBRUSH.blurredMapStrength", hint: "FOGBRUSH.blurredMapStrengthHint"
			}),
			blurredMapDim: percent(40, { label: "FOGBRUSH.blurredMapDim", hint: "FOGBRUSH.blurredMapDimHint" }),
			// A texture over the fog colour (Textured Fog). Off: the fog is as before this setting existed. Its colour is a
			// little lighter than a dark fog's (#0c0e16): the recipe of the module's banner. The keys keep the name of
			// the first pattern, clouds.
			clouds: new BooleanField({ initial: false, label: "FOGBRUSH.clouds", hint: "FOGBRUSH.cloudsHint" }),
			// required, so the list has no blank choice
			cloudsPattern: new StringField({
				required: true, initial: PATTERNS[0], label: "FOGBRUSH.cloudsPattern", hint: "FOGBRUSH.cloudsPatternHint",
				choices: Object.fromEntries(PATTERNS.map((id) => [id, `FOGBRUSH.cloudsPatterns.${id}`]))
			}),
			cloudsColor: new ColorField({ required: true, nullable: false, initial: "#343a4a", label: "FOGBRUSH.cloudsColor" }),
			cloudsStrength: percent(100, { label: "FOGBRUSH.cloudsStrength", hint: "FOGBRUSH.cloudsStrengthHint" }),
			cloudsSize: percent(50, { min: 1, label: "FOGBRUSH.cloudsSize", hint: "FOGBRUSH.cloudsSizeHint" }),
			cloudsDrift: percent(0, { label: "FOGBRUSH.cloudsDrift", hint: "FOGBRUSH.cloudsDriftHint" }),
			// Space's nebula in a second colour, over the first; blank for one layer
			cloudsColor2: new ColorField({
				required: false, nullable: true, initial: null, label: "FOGBRUSH.cloudsColor2", hint: "FOGBRUSH.cloudsColor2Hint"
			}),
			// Off: every token stays under the fog, as before this setting existed.
			playerTokensOverFog: new BooleanField({
				initial: false, label: "FOGBRUSH.playerTokensOverFog", hint: "FOGBRUSH.playerTokensOverFogHint"
			}),
			gmColorTint: new ColorField({ required: true, nullable: false, initial: "#000000", label: "FOGBRUSH.gmColorTint" }),
			playerColorTint: new ColorField({ required: true, nullable: false, initial: "#000000", label: "FOGBRUSH.playerColorTint" }),
			// Off: no Fog Picture, though a file stays chosen for later. Worlds and Scenes that had a picture before this
			// setting existed have it ticked by migrateSettings.
			fogPicture: new BooleanField({ initial: false, label: "FOGBRUSH.fogPicture", hint: "FOGBRUSH.fogPictureHint" }),
			fogImageOverlayFilePath: new FilePathField({
				categories: ["IMAGE", "VIDEO"],
				initial: "",
				required: false,
				// No overlay is a blank path: a FilePathField refuses one unless told, and the settings are validated
				// strictly, so without this the world defaults window could not save with no overlay image chosen
				blank: true,
				label: "FOGBRUSH.fogImageOverlay",
				hint: "FOGBRUSH.fogImageOverlayNotes",
			}),
			fogImageOverlayGMAlpha: percent(60, { label: "FOGBRUSH.fogImageOverlayGMAlpha" }),
			fogImageOverlayPlayerAlpha: percent(60, { label: "FOGBRUSH.fogImageOverlayPlayerAlpha" })
		}),
		onChange: (v) => {
			const layer = canvas.fogBrush;
			if (!layer) return;
			layer.settings = v;
			// The fog's colours, opacity, blur and overlay are read as the canvas draws
			if (canvas.ready) canvas.draw();
		}
	});
	// How far migrateSettings has brought this world's data (see there); 0 for a world it has never run in.
	game.settings.register("fog-brush", "dataVersion", {
		scope: "world",
		config: false,
		type: Number,
		default: 0
	});
	// What the brush does, 0 (reveal) to 100 (hide): each GM's own, kept in their browser. The layer sets it.
	game.settings.register("fog-brush", "brushOpacity", {
		scope: "client",
		config: false,
		type: percent(0)
	});
	// The floating toolbar (this browser): the Fog Brush tools in a window a GM can drag anywhere, instead of the
	// column on the left bar. Its window keeps where it was dragged in toolbarPosition.
	game.settings.register("fog-brush", "floatingToolbar", {
		name: "FOGBRUSH.SETTINGS.floatingToolbar.name",
		hint: "FOGBRUSH.SETTINGS.floatingToolbar.hint",
		scope: "client",
		config: true,
		type: Boolean,
		default: false,
		onChange: () => FogBrushToolbar.sync()
	});
	game.settings.register("fog-brush", "toolbarPosition", {
		scope: "client",
		config: false,
		type: Object,
		default: {}
	});
	worldSetting("fadeDuration", {
		type: new NumberField({
			required: true, nullable: false, initial: 0, min: 0, max: 3000, step: 100, integer: true
		})
	});
	worldSetting("revealOnDoorOpen", { default: false, type: Boolean });
	worldSetting("confirmFogDisable", { default: true, type: Boolean });
	worldSetting("autoEnableSceneFog", { default: true, type: Boolean });
	worldSetting("zIndex", {
		type: new NumberField({
			required: true,
			nullable: false,
			initial: 1120,
			// No "Under Tokens" (190): see migrateSettings
			choices: {
				220: "FOGBRUSH.SETTINGS.zIndex.choices.tokens",
				1020: "FOGBRUSH.SETTINGS.zIndex.choices.controls",
				1120: "FOGBRUSH.SETTINGS.zIndex.choices.interface"
			},
			integer: true
		}),
		onChange: () => {
			const layer = canvas.fogBrush;
			if (layer) layer.zIndex = layer.getZIndex();
		}
	});
}

/**
 * Bring a world's settings up to date, once, on the active GM's client.
 * Z-Index "Under Tokens" (190) is gone: core erases what lies under its token layer in each token's shape, so every
 * token showed through the fog, monsters in unrevealed rooms too. A world that chose it gets the fog over the tokens
 * (Above Tokens) and Player Tokens Over the Fog on in its defaults, which keeps the party in sight.
 * Data version 1, the Fog Picture's box (Use a Fog Picture, off by default): a picture chosen before it existed was
 * shown, so each Scene with a picture of its own, and the world's defaults with one, get the box ticked. The version
 * is written last, so a failed write is tried again next time. Scenes in compendiums are not reached. Until it runs,
 * MaskLayer#fogPicturePath draws such a picture as if its box were ticked.
 * The writes are world settings, so one GM client that may write them does it: the active GM may be an Assistant in
 * a world that keeps settings from Assistants, whose writes the server would refuse.
 */
export async function migrateSettings() {
	if (!game.user.isDesignated((user) => user.active && user.isGM && user.can("SETTINGS_MODIFY"))) return;
	if (game.settings.get("fog-brush", "dataVersion") < 1) {
		const updates = game.scenes.filter((scene) => {
			const flags = scene.flags["fog-brush"] ?? {};
			return Boolean(flags.fogImageOverlayFilePath) && !("fogPicture" in flags);
		}).map((scene) => ({ _id: scene.id, "flags.fog-brush.fogPicture": true }));
		if (updates.length) await game.scenes.documentClass.updateDocuments(updates);
		const config = game.settings.get("fog-brush", "config");
		if (config.fogImageOverlayFilePath && !config.fogPicture) {
			await game.settings.set("fog-brush", "config", { ...config, fogPicture: true });
		}
		await game.settings.set("fog-brush", "dataVersion", 1);
		console.log(`Fog Brush | Use a Fog Picture ticked where a picture was chosen: ${updates.length} Scene(s)`);
	}
	if (game.settings.get("fog-brush", "zIndex") === 190) {
		// Z-Index last: it is what marks the world as not yet moved, so a failed first write is tried again next time
		const config = game.settings.get("fog-brush", "config");
		await game.settings.set("fog-brush", "config", { ...config, playerTokensOverFog: true });
		await game.settings.set("fog-brush", "zIndex", 220);
		console.log("Fog Brush | Fog Drawn Above: Under Tokens is gone; set to Tokens, with Player Tokens Over the Fog on");
	}
}

/**
 * Preview Player Vision: a GM controlling a player's token sees the fog as players do, while the world setting is on
 * (MaskLayer#seesAsPlayer). Hooked once at load, for each token controlled or let go: the look follows every token
 * controlled, not the last one the hook was called for, and letting go keeps the player's look while the toolbar's
 * Player View is on.
 */
export function controlToken() {
	if (game.user.isGM) showFogAsViewed();
}

/** Show the fog as this user sees it now, on the viewed Scene, if its layer is drawn. */
function showFogAsViewed() {
	const layer = canvas?.fogBrush;
	if (layer?.fogColorLayer && !layer.fogColorLayer.destroyed) layer.showFogAs();
}
