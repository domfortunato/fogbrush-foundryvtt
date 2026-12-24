import { BrushControls } from "./BrushControls.js";

export default class FogBrushPalette extends BrushControls {
	static DEFAULT_OPTIONS = {
		classes: ["placeable-palette", "faded-ui"],
		id: "fog-brush-palette",
		position: {
			scale: .8,
			width: 250
		},
		actions: {
			closePalette: FogBrushPalette.#onClosePalette
		}
	};

	get title() {
		return _loc("FOGBRUSH.BrushControls.label");
	}

	_onClose(options) {
		super._onClose(options);
		canvas.fogBrush.palette = null;
	}

	async _onFirstRender(context, options) {
		await super._onFirstRender(context, options);
		canvas.fogBrush.palette = this;
	}

	async _renderFrame(options) {
		const frame = await super._renderFrame(options);
		this.window.close.dataset.action = "closePalette";
		return frame;
	}

	static #onClosePalette() {
		return ui.controls.activate({ toggles: { togglePalette2: false } });
	}
}
