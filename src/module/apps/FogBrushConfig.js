const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Scene settings that no longer exist; a Scene's Save or Reset removes them.
 * fogImageOverlayZIndex (Mask Sorting Order): the Fog Picture is always on top now.
 */
const RETIRED_KEYS = ["fogImageOverlayZIndex"];

export default class FogBrushConfig extends HandlebarsApplicationMixin(ApplicationV2) {
	/**
	 * @param {Scene} [scene]   The Scene whose fog settings to edit; none for the world's defaults
	 * @param {object} [options]
	 */
	constructor(scene, options = {}) {
		// Each Scene's window, and the world's, is its own: one never takes over another's edits
		super({ ...options, id: FogBrushConfig.idFor(scene) });
		this.scene = scene ?? null;
	}

	/** @param {Scene} [scene] */
	static idFor(scene) {
		return scene ? `fog-brush-scene-config-${scene.id}` : "fog-brush-world-config";
	}

	/**
	 * Open the window for a Scene (or the world's defaults), or bring forward the one already open.
	 * @param {Scene} [scene]
	 */
	static open(scene) {
		const open = foundry.applications.instances.get(FogBrushConfig.idFor(scene));
		if (open) {
			open.bringToFront();
			return open.render({ force: true });
		}
		return new FogBrushConfig(scene).render({ force: true });
	}

	static DEFAULT_OPTIONS = {
		id: "fog-brush-world-config",
		form: {
			handler: FogBrushConfig.handler,
			closeOnSubmit: true,
		},
		position: {
			width: 500,
			height: "auto",
		},
		tag: "form",
		window: {
			icon: "fas fa-cloud",
			title: "FOGBRUSH.fogConfiguration",
			contentClasses: ["standard-form"],
		},
		options: {
			scrollable: true,
		},
		actions: {
			reset: FogBrushConfig.#reset
		}
	};

	static PARTS = {
		body: {
			template: "modules/fog-brush/templates/scene-config.html",
		},
		footer: {
			template: "templates/generic/form-footer.hbs",
		},
	};

	/* -------------------------------------------- */

	/** The window says which Scene it edits. */
	get title() {
		const title = game.i18n.localize(this.options.window.title);
		return this.scene ? `${title}: ${this.scene.name}` : title;
	}

	/** Whether the canvas is showing this window's Scene. */
	get #sceneIsViewed() {
		return !!this.scene && canvas.ready && (canvas.scene === this.scene);
	}

	/* -------------------------------------------- */

	/**
	 * Obtain module metadata and merge it with game settings which track current module visibility
	 * @return {Object}   The data provided to the template when rendering the form
	 */
	async _prepareContext() {
		// The world's window shows the world's defaults; a Scene's shows its own values over them.
		// (canvas.fogBrush.getSetting reads the viewed Scene first, which the world's window must not.)
		const world = game.settings.get("fog-brush", "config");
		const get = (key) => (this.scene ? this.scene.getFlag("fog-brush", key) : undefined) ?? world[key];
		return {
			rootId: this.id,
			fields: game.settings.settings.get("fog-brush.config").type.fields,
			gmColorAlpha: Math.round(get("gmColorAlpha")),
			assistantColorAlpha: Number.isFinite(get("assistantColorAlpha")) ? Math.round(get("assistantColorAlpha")) : null,
			gmColorTint: foundry.utils.Color.from(get("gmColorTint")).css,
			playerColorTint: foundry.utils.Color.from(get("playerColorTint")).css,
			playerFogAlpha: Math.round(get("playerFogAlpha")),
			blurEnable: get("blurEnable"),
			blurredMap: get("blurredMap"),
			blurredMapStrength: Math.round(get("blurredMapStrength")),
			blurredMapDim: Math.round(get("blurredMapDim")),
			playerTokensOverFog: get("playerTokensOverFog"),
			fogImageOverlayFilePath: get("fogImageOverlayFilePath"),
			fogImageOverlayGMAlpha: Math.round(get("fogImageOverlayGMAlpha")),
			fogImageOverlayPlayerAlpha: Math.round(get("fogImageOverlayPlayerAlpha")),
			buttons: [
				{
					type: "submit",
					icon: "fas fa-save",
					label: this.scene ? "SETTINGS.Save" : "FOGBRUSH.saveAsDef",
				},
				{
					type: "button",
					action: "reset",
					icon: "fas fa-undo",
					label: "SETTINGS.Reset",
				}
			],
		};
	}

	/**
	 * This method is called upon form submission after form data is validated
	 * @param event {Event}       The initial triggering submission event
	 * @param formData {Object}   The object of validated form data with which to update the object
	 * @private
	 */
	static async handler(event, form, formData) {
		const settings = foundry.utils.expandObject(formData.object)["fog-brush"].config;
		if (this.scene) {
			// One update for the whole form: each Scene update redraws the canvas on every other client.
			const defaultSettings = game.settings.get("fog-brush", "config");
			const saved = this.scene.flags["fog-brush"] ?? {};
			const flags = {};
			for (const [key, val] of Object.entries(settings)) {
				// A blank (the Assistant GM opacity) is no override: the world's value applies.
				if (val === null) {
					if (key in saved) flags[key] = _del;
					continue;
				}
				const isEqualToDefault = defaultSettings[key] === val || defaultSettings[key]?.css === val;
				if (!isEqualToDefault) flags[key] = val;
				else if (key in saved) flags[key] = _del;
			}
			for (const key of RETIRED_KEYS) if (key in saved) flags[key] = _del;
			if (foundry.utils.isEmpty(flags)) return;
			await this.scene.update({ flags: { "fog-brush": flags } });
			// Every other client draws the canvas again on the update; this one does it here, if it shows the Scene
			if (this.#sceneIsViewed) await canvas.draw();
		} else {
			// The setting's onChange draws every client's canvas again
			await game.settings.set("fog-brush", "config", settings);
		}
	}

	static async #reset() {
		if (this.scene) {
			// One update dropping every key this Scene overrides (never its fog state or history).
			const saved = this.scene.flags["fog-brush"] ?? {};
			const flags = {};
			for (const key of [...Object.keys(game.settings.get("fog-brush", "config")), ...RETIRED_KEYS]) {
				if (key in saved) flags[key] = _del;
			}
			if (!foundry.utils.isEmpty(flags)) {
				await this.scene.update({ flags: { "fog-brush": flags } });
				if (this.#sceneIsViewed) await canvas.draw();
			}
		} else {
			await game.settings.set("fog-brush", "config", undefined);
		}
		this.render();
	}
}
