const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class BrushControls extends HandlebarsApplicationMixin(ApplicationV2) {
	static DEFAULT_OPTIONS = {
		id: "fog-brush-filter-config",
		tag: "aside",
		position: {
			width: 560,
			// height: "auto"
		},
		window: {
			title: "FOGBRUSH.BrushControls.label",
			icon: "fas fa-cloud",
			// minimizable: false
		},
		actions: {
			brushOpacityToggle: BrushControls.brushOpacityToggle
		},
	};

	/** @override */
	static PARTS = {
		list: {
			id: "list",
			template: "modules/fog-brush/templates/brush-controls.html",
		}
	};

	/* -------------------------------------------- */

	// _configureRenderOptions(options) {
	// 	super._configureRenderOptions(options);
	// 	if ( options.isFirstRender && ui.nav ) {
	// 		const {right, top} = ui.nav.element.getBoundingClientRect();
	// 		const uiScale = game.settings.get("core", "uiConfig").uiScale;
	// 		options.position.left ??= right + (16 * uiScale);
	// 		options.position.top ??= top;
	// 	}
	// }

	/* -------------------------------------------- */

	/** @inheritDoc */
	_onRender(context, options) {
		super._onRender(context, options);
		// The sliders act when let go
		this.element.querySelector("input[name='brushSize']")
			?.addEventListener("change", BrushControls.brushSize.bind(this));
		this.element.querySelector("input[name='brushOpacity']")
			?.addEventListener("change", BrushControls.brushOpacity.bind(this));
	}

	/* -------------------------------------------- */

	/** @override */
	_onClose(options) {
		super._onClose(options);
		delete canvas.scene?.apps[this.id];
	}

	/* -------------------------------------------- */

	/** @override */
	async _prepareContext(_options) {
		const displayContainer = canvas.fogBrush.activeTool === "brush";
		return {
			displayContainer,
			brushSize: canvas.fogBrush.brushSize,
			brushOpacity: canvas.fogBrush.brushOpacityPercent,
		};
	}

	/* -------------------------------------------- */

	static async brushSize(event) {
		event?.preventDefault();
		canvas.fogBrush.setBrushSize(Number(event.target.value));
	}

	static async brushOpacity(event) {
		event.preventDefault();
		canvas.fogBrush.setBrushOpacity(Number(event.target.value));
	}

	static async brushOpacityToggle(event, target) {
		event.preventDefault();
		canvas.fogBrush.setBrushOpacity(Number(target.dataset.value));
	}
}
