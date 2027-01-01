const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Where the toolbar opens until it is first dragged: beside the left bar, near the top. */
const DEFAULT_POSITION = { left: 110, top: 70 };

/** The gap between the toolbar and the brush palette opened under it. */
const PALETTE_GAP = 8;

/**
 * The floating toolbar: Fog Brush's tools, toggles and buttons in a small window a GM can drag anywhere, instead of
 * the tools column on Foundry's left bar, which is hidden while it shows. A client setting, off by default. It shows
 * only while the Fog Brush control is active; the control's own button stays on the left bar, since core switches to
 * the layer through it. A click does what the same button on the left bar does. It reopens where it was last
 * dragged, Escape leaves it open, and its close button turns the setting off, which puts the tools back.
 */
export default class FogBrushToolbar extends HandlebarsApplicationMixin(ApplicationV2) {
	static DEFAULT_OPTIONS = {
		id: "fog-brush-toolbar",
		classes: ["fog-brush-toolbar"],
		window: {
			title: "FOGBRUSH.controlTitle",
			icon: "fas fa-cloud",
			minimizable: false,
			resizable: false
		},
		position: { width: "auto", height: "auto" },
		actions: {
			tool: FogBrushToolbar.#onTool
		}
	};

	/** @override */
	static PARTS = {
		tools: {
			template: "modules/fog-brush/templates/floating-toolbar.html"
		}
	};

	/** The toolbar on screen, if any. */
	static instance = null;

	/** Whether this browser has the floating toolbar turned on. */
	static get enabled() {
		return !!game.settings.get("fog-brush", "floatingToolbar");
	}

	constructor(options = {}) {
		const saved = game.settings.get("fog-brush", "toolbarPosition") ?? {};
		const left = Number.isFinite(saved.left) ? saved.left : DEFAULT_POSITION.left;
		const top = Number.isFinite(saved.top) ? saved.top : DEFAULT_POSITION.top;
		super(foundry.utils.mergeObject({ position: { left, top } }, options));
	}

	/**
	 * The Fog Brush tools as core's toolbar has them (so the fog's eye, a gridless Scene and the Room tool hide and show
	 * the same ones), in two rows: the drawing tools, then the toggles and buttons, Reset last.
	 * @override
	 */
	async _prepareContext(_options) {
		const tools = Object.values(ui.controls.controls?.fogBrush?.tools ?? {})
			.filter((t) => t.visible !== false)
			.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		const current = ui.controls.control?.name === "fogBrush" ? ui.controls.tool?.name : null;
		const view = (t) => ({
			name: t.name,
			icon: t.icon,
			title: t.title,
			active: t.toggle ? !!t.active : (!t.button && (t.name === current))
		});
		const rows = [
			tools.filter((t) => !t.toggle && !t.button),
			[
				...tools.filter((t) => t.toggle),
				...tools.filter((t) => t.button && (t.name !== "reset")),
				...tools.filter((t) => t.name === "reset")
			]
		];
		return { rows: rows.filter((row) => row.length).map((row) => row.map(view)) };
	}

	/**
	 * The brush palette, open when the toolbar first shows (both open with the layer), is moved under it if the two
	 * overlap. Run once the toolbar's first render has placed it: core positions a window after its render hooks.
	 */
	static #clearPalette() {
		const palette = canvas.fogBrush?.palette;
		const below = FogBrushToolbar.paletteBelow();
		if (!palette?.rendered || !below) return;
		const a = FogBrushToolbar.instance.element.getBoundingClientRect();
		const b = palette.element.getBoundingClientRect();
		const overlap = (a.left < b.right) && (b.left < a.right) && (a.top < b.bottom) && (b.top < a.bottom);
		if (overlap) palette.setPosition(below);
	}

	/**
	 * Where the brush palette opens while the toolbar shows: under it, lined up with its left edge. Null while the
	 * toolbar is not on screen.
	 * @returns {{left: number, top: number}|null}
	 */
	static paletteBelow() {
		const toolbar = FogBrushToolbar.instance;
		if (!toolbar?.rendered) return null;
		const rect = toolbar.element.getBoundingClientRect();
		return { left: Math.round(rect.left), top: Math.round(rect.bottom + PALETTE_GAP) };
	}

	/**
	 * Where it was dragged, kept for the next time (a client setting). Only a drag: core also moves a window inside a
	 * browser window made narrower, and that spot is not where it should reopen.
	 * @inheritDoc
	 */
	_onFirstRender(context, options) {
		super._onFirstRender(context, options);
		// Core drags a window by its header, and ends the drag on the pointer's release
		this.window.header?.addEventListener("pointerdown", (event) => {
			if (event.target.closest(".header-control")) return;
			const { left, top } = this.position;
			this.element.addEventListener("pointerup", () => {
				if ((this.position.left !== left) || (this.position.top !== top)) this.#savePosition();
			}, { once: true });
		});
	}

	#savePosition() {
		const left = Math.round(this.position.left);
		const top = Math.round(this.position.top);
		if (!Number.isFinite(left) || !Number.isFinite(top)) return;
		game.settings.set("fog-brush", "toolbarPosition", { left, top });
	}

	/**
	 * Not into a window of its own: it closes and opens again with the Fog Brush control, which a browser window
	 * cannot follow.
	 * @override
	 */
	_canDetach() {
		return false;
	}

	/**
	 * Escape closes every framed window, and would take the tools away before the layer saw the key (a polygon drawn
	 * corner by corner is dropped by it): the toolbar stays, as the tools column on the left bar does.
	 * @inheritDoc
	 */
	async close(options = {}) {
		if (options.closeKey) return this;
		return super.close(options);
	}

	/** @inheritDoc */
	_onClose(options) {
		super._onClose(options);
		if (FogBrushToolbar.instance === this) FogBrushToolbar.instance = null;
		// Closed as core's toolbar went to another control, which may have come back while it closed
		if (options.fogBrushSync) {
			queueMicrotask(() => FogBrushToolbar.sync());
			return;
		}
		// Closed by its close button: the floating toolbar is turned off and the tools go back to the left bar
		document.body.classList.remove("fog-brush-toolbar-on");
		if (FogBrushToolbar.enabled) game.settings.set("fog-brush", "floatingToolbar", false);
	}

	/**
	 * Show the toolbar while it is turned on and the Fog Brush control is active, hiding the left bar's tools column
	 * meanwhile; otherwise close it. Called whenever core's toolbar renders (a control changed, a canvas draw) or
	 * changes a tool or toggle without rendering, and when the setting changes.
	 */
	static sync() {
		const show = FogBrushToolbar.enabled && !!game.user?.isGM && !!canvas?.ready
			&& (ui.controls?.control?.name === "fogBrush");
		document.body.classList.toggle("fog-brush-toolbar-on", show);
		const toolbar = FogBrushToolbar.instance;
		// Closing (its fade after the close button, or closed here): a render now would open it again once closed.
		// When it has closed, it is settled there.
		if (toolbar?.state === ApplicationV2.RENDER_STATES.CLOSING) return;
		if (show) {
			FogBrushToolbar.instance ??= new FogBrushToolbar();
			const opening = !FogBrushToolbar.instance.rendered;
			// Forced only to open it: a forced render brings the window to the front, and core's toolbar renders
			// often (a tool, a canvas draw, another package), which would lift it over the window in use.
			const rendering = FogBrushToolbar.instance.render({ force: opening });
			if (opening) rendering.then(() => FogBrushToolbar.#clearPalette());
		} else if (toolbar) {
			toolbar.close({ animate: false, fogBrushSync: true });
		}
	}

	/**
	 * What the same button on the left bar does, as core's toolbar routes a click: a button runs, a toggle flips, a
	 * tool is picked.
	 * @this {FogBrushToolbar}
	 * @param {PointerEvent} event
	 * @param {HTMLElement} target
	 */
	static #onTool(event, target) {
		const name = target.dataset.tool;
		const tool = ui.controls.controls?.fogBrush?.tools?.[name];
		if (!tool || !canvas.ready) return;
		if (tool.button) return tool.onChange?.(event, true);
		if (tool.toggle) return ui.controls.activate({ control: "fogBrush", toggles: { [name]: !tool.active }, event });
		return ui.controls.activate({ control: "fogBrush", tool: name, event });
	}
}
