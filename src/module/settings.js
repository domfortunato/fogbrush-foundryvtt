import FogBrushConfig from "./apps/FogBrushConfig.js";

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

export function registerSettings() {
	const { BooleanField, ColorField, FilePathField, NumberField, SchemaField } = foundry.data.fields;
	// Register global config settings
	game.settings.registerMenu("fog-brush", "config", {
		name: "FOGBRUSH.SETTINGS.config.name",
		label: "FOGBRUSH.SETTINGS.config.label",
		hint: "FOGBRUSH.SETTINGS.config.hint",
		icon: "fas fa-cloud",
		type: FogBrushConfig,
		restricted: true,
	});

	game.settings.register("fog-brush", "previewPlayerVision", {
		name: "FOGBRUSH.SETTINGS.previewPlayerVision.name",
		hint: "FOGBRUSH.SETTINGS.previewPlayerVision.hint",
		scope: "world",
		config: true,
		default: true,
		type: Boolean
	});
	game.settings.register("fog-brush", "config", {
		scope: "world",
		config: false,
		type: new SchemaField({
			blurEnable: new BooleanField({ initial: true, label: "FOGBRUSH.blurEnable" }),
			gmColorAlpha: percent(60, { label: "FOGBRUSH.gmColorAlpha", hint: "FOGBRUSH.gmColorAlphaHint" }),
			// Blank (null): an Assistant GM sees the fog at the GM opacity, as before this setting existed.
			assistantColorAlpha: percent(null, {
				nullable: true, label: "FOGBRUSH.assistantColorAlpha", hint: "FOGBRUSH.assistantColorAlphaHint"
			}),
			// 100 (opaque) is how players have always seen the fog. Not named `playerColorAlpha`, a key that
			// older Scenes may still carry with a value nobody set for this setting.
			playerFogAlpha: percent(100, { label: "FOGBRUSH.playerFogAlpha", hint: "FOGBRUSH.playerFogAlphaHint" }),
			// The viewed Level's background, blurred, under the fog colour. Off: the fog is flat colour.
			blurredMap: new BooleanField({ initial: false, label: "FOGBRUSH.blurredMap", hint: "FOGBRUSH.blurredMapHint" }),
			blurredMapStrength: percent(50, {
				min: 1, label: "FOGBRUSH.blurredMapStrength", hint: "FOGBRUSH.blurredMapStrengthHint"
			}),
			blurredMapDim: percent(40, { label: "FOGBRUSH.blurredMapDim", hint: "FOGBRUSH.blurredMapDimHint" }),
			// Off: every token stays under the fog, as before this setting existed.
			playerTokensOverFog: new BooleanField({
				initial: false, label: "FOGBRUSH.playerTokensOverFog", hint: "FOGBRUSH.playerTokensOverFogHint"
			}),
			gmColorTint: new ColorField({ required: true, nullable: false, initial: "#000000", label: "FOGBRUSH.gmColorTint" }),
			playerColorTint: new ColorField({ required: true, nullable: false, initial: "#000000", label: "FOGBRUSH.playerColorTint" }),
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
	// What the brush does, 0 (reveal) to 100 (hide): each GM's own, kept in their browser. The layer sets it.
	game.settings.register("fog-brush", "brushOpacity", {
		scope: "client",
		config: false,
		type: percent(0)
	});
	game.settings.register("fog-brush", "fadeDuration", {
		name: "FOGBRUSH.SETTINGS.fadeDuration.name",
		hint: "FOGBRUSH.SETTINGS.fadeDuration.hint",
		scope: "world",
		config: true,
		type: new NumberField({
			required: true,
			nullable: false,
			initial: 0,
			min: 0,
			max: 3000,
			step: 100,
			integer: true
		})
	});
	game.settings.register("fog-brush", "revealOnDoorOpen", {
		name: "FOGBRUSH.SETTINGS.revealOnDoorOpen.name",
		hint: "FOGBRUSH.SETTINGS.revealOnDoorOpen.hint",
		scope: "world",
		config: true,
		default: false,
		type: Boolean,
	});
	game.settings.register("fog-brush", "confirmFogDisable", {
		name: "FOGBRUSH.SETTINGS.confirmFogDisable.name",
		hint: "FOGBRUSH.SETTINGS.confirmFogDisable.hint",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});
	game.settings.register("fog-brush", "autoEnableSceneFog", {
		name: "FOGBRUSH.SETTINGS.autoEnableSceneFog.name",
		hint: "FOGBRUSH.SETTINGS.autoEnableSceneFog.hint",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});
	game.settings.register("fog-brush", "zIndex", {
		name: "FOGBRUSH.SETTINGS.zIndex.name",
		hint: "FOGBRUSH.SETTINGS.zIndex.hint",
		scope: "world",
		config: true,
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
 */
export async function migrateSettings() {
	if (!game.users.activeGM?.isSelf) return;
	if (game.settings.get("fog-brush", "zIndex") === 190) {
		await game.settings.set("fog-brush", "zIndex", 220);
		const config = game.settings.get("fog-brush", "config");
		await game.settings.set("fog-brush", "config", { ...config, playerTokensOverFog: true });
		console.log("Fog Brush | Z-Index Under Tokens is gone: set to Above Tokens, with Player Tokens Over the Fog on");
	}
}

/**
 * Preview Player Vision: a GM controlling a player's token sees the fog as players do, while the world setting is on.
 * Letting the token go keeps the player's look while the toolbar's Player View is on.
 * Hooked once at load; the setting is read each time, so switching it needs no hook added or removed.
 */
export function controlToken(token, active) {
	if (!game.user.isGM || !game.settings.get("fog-brush", "previewPlayerVision")) return;
	const layer = canvas.fogBrush;
	if (layer?.visible) layer.showFogAs((active && !!token.actor?.hasPlayerOwner) || layer.playerView);
}
