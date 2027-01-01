const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** The brush palette: its size and opacity, shown beside the canvas while the control's palette toggle is on. */
export default class FogBrushPalette extends HandlebarsApplicationMixin(ApplicationV2) {
	static DEFAULT_OPTIONS = {
		id: "fog-brush-palette",
		classes: ["placeable-palette", "faded-ui"],
		tag: "aside",
		position: {
			scale: .8,
			width: 250
		},
		window: {
			title: "FOGBRUSH.BrushControls.label",
			icon: "fas fa-cloud"
		},
		actions: {
			brushOpacityToggle: FogBrushPalette.#onBrushOpacityToggle,
			closePalette: FogBrushPalette.#onClosePalette
		}
	};

	/** @override */
	static PARTS = {
		list: {
			id: "list",
			template: "modules/fog-brush/templates/brush-controls.html",
		}
	};

	/** @override */
	async _prepareContext(_options) {
		return {
			displayContainer: canvas.fogBrush.activeTool === "brush",
			brushSize: canvas.fogBrush.brushSize,
			brushOpacity: canvas.fogBrush.brushOpacityPercent,
		};
	}

	/** @inheritDoc */
	async _onFirstRender(context, options) {
		await super._onFirstRender(context, options);
		canvas.fogBrush.palette = this;
	}

	/** @inheritDoc */
	_onRender(context, options) {
		super._onRender(context, options);
		// The sliders act when let go
		this.element.querySelector("input[name='brushSize']")
			?.addEventListener("change", (event) => canvas.fogBrush.setBrushSize(Number(event.target.value)));
		this.element.querySelector("input[name='brushOpacity']")
			?.addEventListener("change", (event) => canvas.fogBrush.setBrushOpacity(Number(event.target.value)));
	}

	/** @inheritDoc */
	async _renderFrame(options) {
		const frame = await super._renderFrame(options);
		this.window.close.dataset.action = "closePalette";
		return frame;
	}

	/** @inheritDoc */
	_onClose(options) {
		super._onClose(options);
		canvas.fogBrush.palette = null;
		if (options.closeKey) canvas.fogBrush.paletteClosedByKey();
	}

	static #onBrushOpacityToggle(event, target) {
		event.preventDefault();
		canvas.fogBrush.setBrushOpacity(Number(target.dataset.value));
	}

	static #onClosePalette() {
		return ui.controls.activate({ toggles: { togglePalette2: false } });
	}
}
