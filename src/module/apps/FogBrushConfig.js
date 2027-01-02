import { PATTERN_LOOKS, PATTERNS } from "../clouds.js";
import { NEED_SOURCES, NEEDY_SETTINGS, unusedSettings } from "../inUse.js";
import { CLOUD_PRESETS, PRESET_KEYS, lightestLook, presetFor, presetsFor } from "../presets.js";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Scene settings that no longer exist; a Scene's Save or Reset removes them.
 * fogImageOverlayZIndex (Mask Sorting Order): the Fog Picture is always on top now.
 * stars (a switch in builds before 2.2.0): the stars are the Space pattern's own.
 */
const RETIRED_KEYS = ["fogImageOverlayZIndex", "stars"];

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
	 * Open the window for a Scene (or the world's defaults), or bring forward the one already open, as it is:
	 * drawing it again would put back the saved values over any not yet saved.
	 * @param {Scene} [scene]
	 */
	static async open(scene) {
		const open = foundry.applications.instances.get(FogBrushConfig.idFor(scene));
		if (open) {
			if (open.minimized) await open.maximize();
			open.bringToFront();
			return open;
		}
		return new FogBrushConfig(scene).render({ force: true });
	}

	/**
	 * A Scene's window left open follows its padding, which decides whether Tools Reach the Margin does anything: the
	 * updateScene hook calls this on each client, and only a window open on that Scene greys out again (nothing typed in
	 * it is lost).
	 * @param {Scene} scene
	 * @param {object} changed
	 */
	static followScene(scene, changed) {
		if (!("padding" in changed)) return;
		foundry.applications.instances.get(FogBrushConfig.idFor(scene))?.#greyOut();
	}

	/** What each field showed when the window was drawn, as the form gives it back. */
	#shown = {};

	static DEFAULT_OPTIONS = {
		// The stylesheet gives its labels a column wide enough for one line each, and dims what is greyed out
		classes: ["fog-brush-config"],
		form: {
			handler: FogBrushConfig.handler,
			closeOnSubmit: true,
		},
		position: {
			width: 560,
			height: "auto",
		},
		tag: "form",
		window: {
			icon: "fas fa-cloud",
			title: "FOGBRUSH.fogConfiguration",
			contentClasses: ["standard-form"],
		},
		actions: {
			reset: FogBrushConfig.#reset
		}
	};

	static PARTS = {
		body: {
			template: "modules/fog-brush/templates/scene-config.html",
			// Its root scrolls: drawn again (Reset), it stays where it was
			scrollable: [""],
		},
		footer: {
			template: "templates/generic/form-footer.hbs",
		},
	};

	/* -------------------------------------------- */

	/** The window says which Scene it edits; the world's is Default Fog Configuration, as its settings menu. */
	get title() {
		if (!this.scene) return game.i18n.localize("FOGBRUSH.SETTINGS.config.name");
		return `${game.i18n.localize(this.options.window.title)}: ${this.scene.name}`;
	}

	/**
	 * Save changes to this window's Scene in one update, and show them here if the canvas shows the Scene: colours
	 * and opacities as they are, anything else by drawing the canvas again (as every other client does).
	 * @param {object} flags   Keys of flags["fog-brush"] to set, or to delete with _del
	 */
	async #saveSceneFlags(flags) {
		if (foundry.utils.isEmpty(flags)) return;
		await this.scene.update({ flags: { "fog-brush": flags } });
		if (!canvas.ready || (canvas.scene !== this.scene)) return;
		if (!canvas.fogBrush?.showSettingsChange(Object.keys(flags))) await canvas.draw();
	}

	/* -------------------------------------------- */

	/**
	 * Obtain module metadata and merge it with game settings which track current module visibility
	 * @return {Object}   The data provided to the template when rendering the form
	 */
	async _prepareContext() {
		// The world's window shows the world's defaults; a Scene's shows its own values over them.
		// (canvas.fogBrush.getSetting reads the viewed Scene first, which the world's window must not.)
		const { ColorField, NumberField } = foundry.data.fields;
		const world = game.settings.get("fog-brush", "config");
		const fields = game.settings.settings.get("fog-brush.config").type.fields;
		const context = {
			rootId: this.id,
			fields,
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
		for (const [key, field] of Object.entries(fields)) {
			const value = (this.scene ? this.scene.getFlag("fog-brush", key) : undefined) ?? world[key];
			// Colours as CSS for the pickers, none (Space's second colour) blank; percentages whole, a blank one (the
			// Assistant GM opacity) left blank
			if (field instanceof ColorField) {
				const colour = foundry.utils.Color.from(value);
				context[key] = colour.valid ? colour.css : "";
			} else if (field instanceof NumberField) context[key] = Number.isFinite(value) ? Math.round(value) : null;
			else context[key] = value;
		}
		this.#shown = Object.fromEntries(Object.keys(fields).map((key) => [key, context[key]]));
		// The Preset list offers the shown pattern's looks (a pattern a Scene's flags name that is not one is clouds)
		const pattern = PATTERNS.includes(context.cloudsPattern) ? context.cloudsPattern : PATTERNS[0];
		context.cloudPresets = Object.fromEntries(presetsFor(pattern).map(({ id }) => [id, `FOGBRUSH.cloudsPresets.${id}`]));
		context.cloudPreset = presetFor(...PRESET_KEYS.map((key) => context[key]));
		return context;
	}

	/** @override */
	async _onRender(context, options) {
		await super._onRender(context, options);
		this.#greyOut();
	}

	/**
	 * The Fog Texture and the Blurred Map are one or the other: ticking either unticks the other (see
	 * MaskLayer#drawBlurredMap). The Preset list follows the pattern and the colours (#followPresets). Then what does
	 * nothing with the values now shown is greyed out. Nothing is saved until Save.
	 * @param {object} formConfig
	 * @param {Event} event
	 */
	_onChangeForm(formConfig, event) {
		super._onChangeForm(formConfig, event);
		const other = { clouds: "blurredMap", blurredMap: "clouds" }[event.target?.name?.split(".").pop()];
		if (other && event.target.checked) {
			const box = this.form?.querySelector(`[name$=".${other}"]`);
			if (box) box.checked = false;
		}
		this.#followPresets(event);
		this.#greyOut();
	}

	/**
	 * Grey out each setting that does nothing with the values the window shows (inUse.js): its control disabled, so
	 * it cannot be changed and is left out of the form when saved (its value kept, see handler), and its row dimmed.
	 */
	#greyOut() {
		const form = this.form;
		if (!form) return;
		const control = (key) => form.querySelector((key === "preset") ? "select.fog-brush-preset" : `[name$=".${key}"]`);
		const values = Object.fromEntries(NEED_SOURCES.map((key) => {
			const el = control(key);
			return [key, (el?.type === "checkbox") ? el.checked : el?.value];
		}));
		values.padding = this.scene?.padding;
		const unused = new Set(unusedSettings(values));
		for (const key of NEEDY_SETTINGS) {
			const el = control(key);
			if (!el) continue;
			el.disabled = unused.has(key);
			el.closest(".form-group")?.classList.toggle("fog-brush-off", unused.has(key));
		}
	}

	/**
	 * The Fog Texture section's Preset list offers the looks for the Pattern chosen above it: choosing one fills in its
	 * fog colour (the GM's and the players') and its colours, the second blank if it has none; a change to one of those
	 * colours shows the look they now make, or Your Custom Colors. A Pattern chosen starts on its lightest look, filled
	 * in; so does Use a Fog Texture ticked while the colours are still the module's defaults (never colours set by hand).
	 * @param {Event} event
	 */
	#followPresets(event) {
		const select = this.form?.querySelector("select.fog-brush-preset");
		if (!select) return;
		const name = event.target?.name ?? "";
		const picker = (key) => this.form.querySelector(`[name$=".${key}"]`);
		if (name.endsWith(".cloudsPattern")) {
			this.#offerPresets(select, event.target.value);
			this.#fillLook(select, picker, lightestLook(event.target.value));
			return;
		}
		if (name.endsWith(".clouds")) {
			if (event.target.checked && this.#defaultColors(picker)) {
				this.#fillLook(select, picker, lightestLook(picker("cloudsPattern")?.value));
			}
			return;
		}
		if (event.target === select) {
			const look = CLOUD_PRESETS.find(({ id }) => id === select.value);
			if (look) this.#fillLook(select, picker, look);
			return;
		}
		if (!PRESET_KEYS.some((key) => name.endsWith(`.${key}`))) return;
		select.value = presetFor(...PRESET_KEYS.map((key) => picker(key)?.value));
	}

	/**
	 * Fill in a look's colours, and show it in the list.
	 * @param {HTMLSelectElement} select
	 * @param {(key: string) => HTMLElement} picker
	 * @param {object} look   One of CLOUD_PRESETS
	 */
	#fillLook(select, picker, look) {
		// Each picker announces its change, which comes back here and sets the list to what the colours make
		picker("gmColorTint").value = look.fog;
		picker("playerColorTint").value = look.fog;
		picker("cloudsColor").value = look.clouds;
		picker("cloudsColor2").value = look.clouds2 ?? "";
		select.value = look.id;
	}

	/**
	 * Whether the colours a look fills in are still the module's defaults, as a Scene that never set its own shows them.
	 * The second colour counts only for a pattern that draws one, as in presetFor.
	 * @param {(key: string) => HTMLElement} picker
	 * @returns {boolean}
	 */
	#defaultColors(picker) {
		const fields = game.settings.settings.get("fog-brush.config").type.fields;
		const css = (value) => String(value ?? "").toLowerCase();
		const second = PATTERN_LOOKS[picker("cloudsPattern")?.value]?.second;
		return ["gmColorTint", "playerColorTint", "cloudsColor", ...(second ? ["cloudsColor2"] : [])]
			.every((key) => css(picker(key)?.value) === css(fields[key].initial));
	}

	/**
	 * Fill the Preset list with a pattern's looks, after Your Custom Colors.
	 * @param {HTMLSelectElement} select
	 * @param {string} pattern
	 */
	#offerPresets(select, pattern) {
		const option = (id, label) => new Option(game.i18n.localize(label), id);
		const looks = presetsFor(pattern).map(({ id }) => option(id, `FOGBRUSH.cloudsPresets.${id}`));
		select.replaceChildren(option("", "FOGBRUSH.cloudsPresetNone"), ...looks);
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
			// One update for the whole form: an update of anything but colours and opacities draws the canvas again
			// on every client.
			const defaultSettings = game.settings.get("fog-brush", "config");
			const fields = game.settings.settings.get("fog-brush.config").type.fields;
			const saved = this.scene.flags["fog-brush"] ?? {};
			const flags = {};
			const refused = [];
			for (const [key, given] of Object.entries(settings)) {
				const field = fields[key];
				const colour = field instanceof foundry.data.fields.ColorField;
				// A blank (the Assistant GM opacity, an emptied colour) is no override: the world's value applies. But a
				// colour that may be none (Space's second colour) emptied where the world has one is none here.
				if ((given === null) || (colour && (given === ""))) {
					if (colour && field.nullable && (defaultSettings[key] ?? null) !== null) {
						if (saved[key] !== "") flags[key] = "";
					} else if (key in saved) flags[key] = _del;
					continue;
				}
				// A colour as the world's setting would take it: a Scene's flags are not checked when saved, and one
				// the fog cannot be drawn in would stop this Scene's canvas from drawing
				const val = colour ? field.clean(given) : given;
				if (colour && field.validate(val)) {
					refused.push(game.i18n.localize(field.label));
					continue;
				}
				// Left as the window showed it, a value the Scene does not set stays the world's, whatever that is now
				if (!(key in saved) && (val === this.#shown[key])) continue;
				const isEqualToDefault = defaultSettings[key] === val || defaultSettings[key]?.css === val;
				if (isEqualToDefault) {
					if (key in saved) flags[key] = _del;
					continue;
				}
				// Already the Scene's: nothing to write (an update that changes nothing would still draw the canvas here)
				const kept = colour ? (String(saved[key] ?? "").toLowerCase() === val) : (saved[key] === val);
				if (!(key in saved) || !kept) flags[key] = val;
			}
			if (refused.length) {
				const fields = game.i18n.getListFormatter().format(refused);
				ui.notifications.warn("FOGBRUSH.notSaved", { format: { fields } });
			}
			for (const key of RETIRED_KEYS) if (key in saved) flags[key] = _del;
			await this.#saveSceneFlags(flags);
		} else {
			// A greyed-out setting is not in the form (#greyOut): it keeps the world's value, which the setting would
			// otherwise put back to its own default
			const fields = game.settings.settings.get("fog-brush.config").type.fields;
			const world = game.settings.get("fog-brush", "config");
			for (const key of Object.keys(fields)) if (!(key in settings)) settings[key] = world[key];
			// A blank colour the setting may leave empty (Space's second colour) is none: a colour field takes no blank
			for (const [key, field] of Object.entries(fields)) {
				const none = (field instanceof foundry.data.fields.ColorField) && field.nullable && (settings[key] === "");
				if (none) settings[key] = null;
			}
			// The setting's onChange draws every client's canvas again
			await game.settings.set("fog-brush", "config", settings);
		}
	}

	static async #reset() {
		// Saved at once, not only in the form, so asked first
		const confirmed = await foundry.applications.api.DialogV2.confirm({
			window: { title: game.i18n.localize("FOGBRUSH.resetConfigTitle") },
			content: `<p>${game.i18n.localize(this.scene ? "FOGBRUSH.resetConfigScene" : "FOGBRUSH.resetConfigWorld")}</p>`
		});
		if (!confirmed) return;
		if (this.scene) {
			// One update dropping every key this Scene overrides (never its fog state or history).
			const saved = this.scene.flags["fog-brush"] ?? {};
			const flags = {};
			for (const key of [...Object.keys(game.settings.get("fog-brush", "config")), ...RETIRED_KEYS]) {
				if (key in saved) flags[key] = _del;
			}
			await this.#saveSceneFlags(flags);
		} else {
			await game.settings.set("fog-brush", "config", undefined);
		}
		this.render();
	}
}
