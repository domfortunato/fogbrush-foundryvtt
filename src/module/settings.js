import FogBrushConfig from "./apps/FogBrushConfig.js";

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
		type: Boolean,
		onChange: (v) => {
			if (game.user.isGM) {
				if (v) Hooks.on("controlToken", controlToken);
				else Hooks.off("controlToken", controlToken);
			}
		}
	});
	game.settings.register("fog-brush", "config", {
		scope: "world",
		config: false,
		type: new SchemaField({
			blurEnable: new BooleanField({ initial: true, label: "FOGBRUSH.blurEnable" }),
			gmColorAlpha: new NumberField({
				required: true,
				nullable: false,
				initial: 60,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.gmColorAlpha",
				hint: "FOGBRUSH.gmColorAlphaHint"
			}),
			// Blank (null): an Assistant GM sees the fog at the GM opacity, as before this setting existed.
			assistantColorAlpha: new NumberField({
				required: false,
				nullable: true,
				initial: null,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.assistantColorAlpha",
				hint: "FOGBRUSH.assistantColorAlphaHint"
			}),
			// 100 (opaque) is how players have always seen the fog. Not named `playerColorAlpha`, a key that
			// older Scenes may still carry with a value nobody set for this setting.
			playerFogAlpha: new NumberField({
				required: true,
				nullable: false,
				initial: 100,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.playerFogAlpha",
				hint: "FOGBRUSH.playerFogAlphaHint"
			}),
			// The viewed Level's background, blurred, under the fog colour. Off: the fog is flat colour.
			blurredMap: new BooleanField({ initial: false, label: "FOGBRUSH.blurredMap", hint: "FOGBRUSH.blurredMapHint" }),
			blurredMapStrength: new NumberField({
				required: true,
				nullable: false,
				initial: 50,
				min: 1,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.blurredMapStrength",
				hint: "FOGBRUSH.blurredMapStrengthHint"
			}),
			blurredMapDim: new NumberField({
				required: true,
				nullable: false,
				initial: 40,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.blurredMapDim",
				hint: "FOGBRUSH.blurredMapDimHint"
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
			fogImageOverlayGMAlpha: new NumberField({
				required: true,
				nullable: false,
				initial: 60,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.fogImageOverlayGMAlpha"
			}),
			fogImageOverlayPlayerAlpha: new NumberField({
				required: true,
				nullable: false,
				initial: 60,
				min: 0,
				max: 100,
				step: 1,
				integer: true,
				label: "FOGBRUSH.fogImageOverlayPlayerAlpha"
			}),
			fogImageOverlayZIndex: new NumberField({
				required: true,
				nullable: false,
				initial: 6000,
				integer: true,
				choices: {
					4000: "FOGBRUSH.fogImageOverlayZIndexOptions.4000",
					6000: "FOGBRUSH.fogImageOverlayZIndexOptions.6000",
				},
				label: "FOGBRUSH.fogImageOverlayZIndex"
			})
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
		type: new NumberField({
			required: true,
			nullable: false,
			initial: 0,
			min: 0,
			max: 100,
			step: 1,
			integer: true
		})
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
			choices: {
				190: "FOGBRUSH.SETTINGS.zIndex.choices.belowTokens",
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

/** Preview Player Vision: a GM controlling a player's token sees the fog as players do. */
export function controlToken(token, active) {
	if (canvas.fogBrush?.visible) canvas.fogBrush.showFogAs(active && !!token.actor?.hasPlayerOwner);
}
