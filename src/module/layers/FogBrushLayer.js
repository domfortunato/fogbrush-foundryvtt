/* FogBrushLayer extends MaskLayer
 *
 * Implements tools for manipulating the MaskLayer
 */

import FogBrushConfig from "../apps/FogBrushConfig.js";
import FogBrushPalette from "../apps/FogBrushPalette.js";
import FogBrushToolbar from "../apps/FogBrushToolbar.js";
import { getRoomVertices } from "../roomGeometry.js";
import { historySources, onlyHistoryChanged, settingKeys } from "../history.js";
import { closedPolygonPoints, percentToHex } from "../helpers.js";
import BrushPreview from "./BrushPreview.js";
import MaskLayer from "./MaskLayer.js";

/** The tools' previews, over every part of the fog (MaskLayer's go up to 8000): the GM sees where a tool will draw. */
const PREVIEW_Z = 9000;

export default class FogBrushLayer extends MaskLayer {
	constructor() {
		super();

		// Register event listerenrs
		Hooks.on("ready", () => {
			this._registerMouseListeners();
		});

		this.DEFAULTS = {
			handlesize: 20
		};

		// React to changes to current scene
		Hooks.on("updateScene", this._updateScene.bind(this));
		Hooks.on("canvasReady", () => {
			this._onCanvasLevelChange(canvas.level?.id ?? null);
		});
		Hooks.on("canvasPan", (_canvas, position) => {
			const levelId = position?.level ?? canvas.level?.id ?? null;
			this._onCanvasLevelChange(levelId);
		});
		Hooks.on("renderSceneControls", (controls) => this.followToolbar(controls));
	}

	/**
	 * Core drops a tool it hides (every drawing tool while the fog is off, Grid on a gridless Scene) and presses the
	 * control's first tool instead, without calling onToolChange: the layer takes the tool the toolbar shows.
	 * @param {SceneControls} controls
	 */
	followToolbar(controls) {
		const tool = controls.control?.name === "fogBrush" ? controls.tool : null;
		if (!tool || tool.toggle || tool.button || !(tool.name in this.#tools)) return;
		if (tool.name !== this.activeTool) this._changeTool(tool.name);
	}

	get paletteOpen() {
		return this.#paletteOpen;
	}

	#paletteOpen = false;

	async togglePlaceablePalette(toggle) {
		await this.palette?.close({ animate: false });
		// The palette goes with the drawing tools. Not the toolbar's say: on a canvas draw the layer is activated
		// before core builds the new Scene's toolbar.
		if (!this.visible) return;
		this.#setPaletteOpen(toggle !== undefined ? !!toggle : this.#paletteOpen);
		if ( !this.#paletteOpen ) return;
		// Under the floating toolbar while it shows, else where core opens its own palettes
		const palette = new FogBrushPalette({ position: FogBrushToolbar.paletteBelow() ?? { top: 180, left: 100 } });
		await palette.render({ force: true });
	}

	/** The palette closed by Esc, which closes every window without asking its control: the toggle goes up. */
	paletteClosedByKey() {
		this.#setPaletteOpen(false);
	}

	#setPaletteOpen(paletteOpen) {
		if ( this.#paletteOpen === paletteOpen ) return;
		this.#paletteOpen = paletteOpen;
		for ( const control of Object.values(ui.controls.controls) ) {
			if ( control.tools.togglePalette2 ) control.tools.togglePalette2.active = paletteOpen;
		}
		ui.controls.render();
	}

	// Start from the saved opacity: the canvas builds its layers after the settings are loaded.
	#brushOpacityPercent = game.settings.get("fog-brush", "brushOpacity");

	/** What a stroke paints into the mask: a grey from 0x000000 (reveal) to 0xffffff (hide). */
	brushOpacity = percentToHex(this.#brushOpacityPercent);

	/** The brush's opacity as the palette shows it, 0 (reveal) to 100 (hide). */
	get brushOpacityPercent() {
		return this.#brushOpacityPercent;
	}

	/**
	 * Sets if an operation is currently happening.
	 * Has some special cases for features that draw when pointerup event is triggered.
	 * @type {Boolean|"box"|"ellipse"|"grid"|"room"}
	 * */
	op = false;

	roomExpand = false;

	static get layerOptions() {
		return foundry.utils.mergeObject(super.layerOptions, {
			name: "fogBrush",
		});
	}

	/** The drawing tool chosen in the scene controls: "brush", "grid", "room", "polygon", "box" or "ellipse". */
	activeTool;

	#lastPosition;

	/** Where the brush last left a dab, while a stroke is being drawn. */
	#brushPrev;

	#previewTint = 0xff0000;

	#rightclick;

	/**
	 * What each drawing tool does with the pointer, given the canvas point and the event: `down` when a press
	 * starts an operation, `move` at every move, and `up` when the operation it began (`op` set to its name) is
	 * released. A brush stroke's `op` is true instead: #endOperation ends it.
	 */
	#tools = {
		brush: { down: (p) => this._pointerDownBrush(p), move: (p) => this._pointerMoveBrush(p) },
		grid: { down: () => this._pointerDownGrid(), move: (p) => this._pointerMoveGrid(p) },
		room: {
			down: (p, e) => this._pointerDownRoom(p, e),
			move: (p, e) => this._pointerMoveRoom(p, e),
			up: (p, e) => this._pointerUpRoom(p, e)
		},
		polygon: {
			down: (p) => this._pointerDownPolygon(p),
			move: (p) => {
				this._pointerMovePolygon(p);
				this.#rightclick = false;
			}
		},
		box: this.#dragShape({ tool: "box", shape: this.BRUSH_TYPES.BOX, preview: "boxPreview" }),
		ellipse: this.#dragShape({ tool: "ellipse", shape: this.BRUSH_TYPES.ELLIPSE, preview: "ellipsePreview", centred: true })
	};

	/* -------------------------------------------- */

	/** Whether the tools' preview shapes exist: made at the first activation after each canvas draw. */
	get #previewsReady() {
		return !!this.boxPreview && !this.boxPreview.destroyed;
	}

	#makePreviews() {
		const { BOX, ELLIPSE, POLYGON } = this.BRUSH_TYPES;
		const handle = this.DEFAULTS.handlesize;
		const preview = (shape, more) => this.addChild(
			new BrushPreview({ shape, alpha: 0.4, visible: false, zIndex: PREVIEW_Z, ...more })
		);
		this.boxPreview = preview(BOX);
		this.ellipsePreview = preview(ELLIPSE);
		this.polygonPreview = preview(POLYGON);
		// The polygon's first corner: a press near it closes the shape
		const size = handle * 2;
		this.polygonHandle = preview(BOX, { fill: 0xff6400, width: size, height: size, zIndex: PREVIEW_Z + 5 });
		// Pointer used for Polygon, Box and Ellipse tools
		this.genericPointer = preview(ELLIPSE, { width: handle / 2, height: handle / 2, zIndex: PREVIEW_Z + 5 });
		// The grid space the Grid tool would paint. Drawn here, not in core's grid highlight, which is under the fog
		this.gridPreview = this.addChild(new PIXI.Graphics());
		this.gridPreview.zIndex = PREVIEW_Z;
	}

	/**
	 * Show the grid space at top-left corner x, y as the Grid tool's preview, shaped as core's grid highlight shapes
	 * one; with no corner, none.
	 * @param {number} [x]
	 * @param {number} [y]
	 */
	#showGridSpace(x, y) {
		const g = this.gridPreview;
		if (!g || g.destroyed) return;
		g.clear();
		if ((x === undefined) || canvas.grid.isGridless) return;
		const cx = x + (canvas.grid.sizeX / 2);
		const cy = y + (canvas.grid.sizeY / 2);
		const points = canvas.grid.getShape().map((pt) => ({ x: pt.x + cx, y: pt.y + cy }));
		g.beginFill(this.#previewTint, 0.4).drawPolygon(points).endFill();
	}

	/**
	 * The walls the Room tool shows (it fills the space they enclose): core draws them under the fog, so they are
	 * drawn over it too, as the tool's own preview is.
	 * @override
	 */
	_toolsOverFog() {
		return [{ shapes: () => ((this.active && (this.activeTool === "room")) ? [canvas.walls.objects] : []), over: true }];
	}

	_activate() {
		super._activate();
		this.brushSize ??= canvas.grid.size / 2;
		// The previews are the layer's children: a canvas draw destroys them, and they last until it does
		if (!this.#previewsReady) this.#makePreviews();
		// For cases when the layer is redrawn: leaving the layer hid the Room tool's walls (clearActiveTool)
		if (this.activeTool) this.setPreviewTint();
		if (this.activeTool === "room") this.#showWalls(true);
		this.togglePlaceablePalette();
	}

	/** @inheritDoc */
	_deactivate() {
		super._deactivate();
		// An operation still going (the layer is left mid-stroke, or the canvas is about to draw another Scene)
		// is saved now, where it began, and nothing carries over to the next one.
		if (this.op || this.historyBuffer.length) {
			this.#endOperation(null, { cancel: true }).catch((err) => console.error("Fog Brush | saving the fog failed:", err));
		}
		this.clearActiveTool();
		// The window closes; whether it was open is kept, so it opens again with the layer
		this.palette?.close({ animate: false });
	}

	_changeTool(tool) {
		this.clearActiveTool();
		this.activeTool = tool;
		this.setPreviewTint();
		if (tool === "grid") this._initGrid();
		if (tool === "room") this.#showWalls(true);
		// The brush, a grid space and a room show where they would draw before the pointer first moves. The toolbar
		// can change the tool before the layer is first activated, when there are no previews yet.
		if (this.#previewsReady && ["brush", "grid", "room"].includes(tool)) this.#tools[tool].move(canvas.mousePosition);
		// As it is: forced, a minimised palette would open and jump in front at every change
		this.palette?.render();
		ui.controls.render({ reset: true });
	}

	static prepareSceneControls() {
		const fog = canvas.fogBrush;
		const shown = fog?.visible;
		// A tool shows with the fog and comes after the brush, unless `more` says otherwise
		const tool = (name, title, icon, more) => [name, { name, title, icon, visible: shown, order: 2, ...more }];
		return {
			name: "fogBrush",
			title: "FOGBRUSH.controlTitle",
			layer: "fogBrush",
			icon: "fas fa-cloud",
			// After core's controls (which use 0 to 8): SceneControls sorts by order
			order: 100,
			visible: game.user.isGM,
			onChange: (event, active) => {
				if ( active ) canvas.fogBrush.activate();
			},
			onToolChange: (event, { name }, active) => {
				if ( active ) canvas.fogBrush._changeTool(name);
			},
			activeTool: "brush",
			tools: Object.fromEntries([
				tool("fogBrushToggle", "FOGBRUSH.onoff", "fas fa-eye", {
					visible: true, order: 0, toggle: true, active: shown,
					onChange: () => canvas.fogBrush.#toggleFromControls()
				}),
				tool("brush", "FOGBRUSH.brushTool", "fas fa-paint-brush", { order: 1 }),
				tool("grid", "FOGBRUSH.gridTool", "fas fa-grid", { visible: canvas.grid?.type !== 0 && shown, order: 1 }),
				tool("room", "FOGBRUSH.roomTool", "fas fa-block-brick"),
				tool("polygon", "FOGBRUSH.polygonTool", "fas fa-draw-polygon"),
				tool("box", "FOGBRUSH.boxTool", "fas icon-fa-rectangle"),
				tool("ellipse", "FOGBRUSH.ellipseTool", "fas icon-fa-ellipse"),
				tool("eraser", "FOGBRUSH.eraser", "fas fa-eraser", {
					toggle: true, active: fog?.brushOpacityPercent === 0,
					onChange: (event, active) => canvas.fogBrush.toggleEraser(active)
				}),
				tool("expand", "FOGBRUSH.expand", "fas fa-up-right-and-down-left-from-center", {
					visible: shown && (fog?.activeTool === "room"), toggle: true, active: fog?.roomExpand ?? false,
					onChange: (event, active) => canvas.fogBrush.roomExpand = active
				}),
				tool("snap", "CONTROLS.CommonForceSnap", "fa-solid fa-plus", {
					visible: shown && !canvas.grid?.isGridless && ["box", "ellipse", "polygon"].includes(fog?.activeTool),
					toggle: true, active: canvas.forceSnapVertices,
					onChange: (event, toggled) => canvas.forceSnapVertices = toggled
				}),
				tool("togglePalette2", "CONTROLS.Palette", "fa-solid fa-palette", {
					toggle: true, active: !!fog?.paletteOpen,
					onChange: (event, toggled) => canvas.fogBrush.togglePlaceablePalette(toggled)
				}),
				tool("playerView", "FOGBRUSH.playerView", "fa-solid fa-user", {
					toggle: true, active: !!fog?.playerView,
					onChange: (event, active) => canvas.fogBrush.setPlayerView(active)
				}),
				tool("sceneConfig", "FOGBRUSH.sceneConfig", "fas fa-cog", {
					button: true, onChange: () => FogBrushConfig.open(canvas.scene)
				}),
				tool("reset", "FOGBRUSH.reset", "fas fa-trash", { button: true, onChange: () => canvas.fogBrush.#confirmReset() })
			])
		};
	}

	/** The eye button: switch the fog off (asking first, if the world wants that) or on. */
	async #toggleFromControls() {
		if (game.settings.get("fog-brush", "confirmFogDisable") && this.getSetting("visible")) {
			const confirmed = await foundry.applications.api.DialogV2.confirm({
				window: { title: game.i18n.localize("FOGBRUSH.disableFog") },
				content: game.i18n.localize("FOGBRUSH.confirmDisableFog")
			});
			// SceneControls has already shown the button as pressed: put it back
			if (!confirmed) return ui.controls.render({ reset: true });
		}
		return this.toggle();
	}

	/** The Reset button: ask whether to reset the Scene's fog or blank it. */
	#confirmReset() {
		// The dialog acts on the Scene it was opened for, and only while that Scene is viewed
		const scene = canvas.scene;
		const onScene = (act) => () => (canvas.scene === scene ? act() : undefined);
		return foundry.applications.api.DialogV2.wait({
			window: { title: game.i18n.localize("FOGBRUSH.reset") },
			content: game.i18n.localize("FOGBRUSH.confirmReset"),
			buttons: [
				{ label: "FOGBRUSH.resetAction", action: "reset", icon: "fas fa-trash", callback: onScene(() => this.resetMask()) },
				{ label: "FOGBRUSH.blank", action: "blank", icon: "fas fa-eye", callback: onScene(() => this.blankMask()) },
				// Enter cancels: the other two replace the Scene's fog history
				{ label: "COMMON.Cancel", action: "cancel", icon: "fas fa-times", default: true }
			]
		});
	}

	async toggle() {
		await super.toggle();
		if (!this.activeTool) this._changeTool("brush");
		await this.#showToolsFor(this.visible);
	}

	/**
	 * The toolbar and palette for the fog switched on or off (here, or by another GM): the drawing tools show only
	 * while it is on, and the palette goes with them, coming back if it was open.
	 * @param {boolean} shown
	 */
	async #showToolsFor(shown) {
		if (!game.user.isGM) return;
		if (!shown) this.palette?.close({ animate: false });
		await ui.controls.render({ reset: true });
		if (shown && this.active) await this.togglePlaceablePalette();
	}

	/**
	 * Set what the brush does, from 0 (reveal) to 100 (hide): the one place it changes, so the strokes, the
	 * preview, the palette and the eraser button agree. It is kept for this browser (each GM has their own).
	 * @param {number} percent
	 */
	setBrushOpacity(percent) {
		this.#brushOpacityPercent = Math.clamp(Math.round(Number(percent) || 0), 0, 100);
		this.brushOpacity = percentToHex(this.#brushOpacityPercent);
		game.settings.set("fog-brush", "brushOpacity", this.#brushOpacityPercent);
		this.setPreviewTint();
		this.palette?.render();
		ui.controls.render({ reset: true });
	}

	toggleEraser(active) {
		this.setBrushOpacity(active ? 0 : 100);
	}

	/**
	 * Player View: show this GM the fog as players see it (their opacity, tint, overlay and blurred map), or as a GM
	 * again. It lasts until switched off, through other layers and canvas draws, and is not saved.
	 * @param {boolean} active
	 */
	setPlayerView(active) {
		this.playerView = !!active;
		// Between a tear-down and the next draw there is nothing to show; the draw shows it
		if (this.fogColorLayer && !this.fogColorLayer.destroyed) this.showFogAs();
	}

	/* -------------------------------------------- */
	/*  Event Listeners and Handlers                */
	/* -------------------------------------------- */

	/**
   * React to updates of canvas.scene flags
   */
	_updateScene(scene, changed, data, userId) {
		// Check if update applies to current viewed scene
		if (!canvas.ready || (scene !== canvas.scene)) return;
		const fog = changed.flags?.["fog-brush"];
		if (fog !== undefined) {
			// This level's history: draw what changed (your own new batch again, to the same result)
			const touched = historySources(scene, this.getHistoryKey())
				.filter((key) => foundry.utils.hasProperty(changed, `flags.fog-brush.${key}`));
			if (touched.length) {
				// A record replaced (Reset, Blank) is drawn in full: its batches are named by their place, as the
				// record before it may have been. Someone else's new batch fades in when the world asks for it; your
				// own shows at once.
				const full = touched.some((key) => foundry.utils.hasProperty(changed, `flags.fog-brush.${key}.events`));
				const fade = (full || (userId === game.user.id)) ? 0 : game.settings.get("fog-brush", "fadeDuration");
				this.renderHistory({ fade, full });
			}
			// Any other Fog Brush flag, on the clients that did not make it: the fog switched on or off, or a colour or
			// opacity, shows as it is; anything else (the picture, the Blurred Map) draws the canvas again. History, any
			// level's, changes nothing but the fog drawn above.
			if (!onlyHistoryChanged(fog) && (game.user.id !== userId)) {
				const keys = settingKeys(fog);
				if (!this.showSettingsChange(keys)) canvas.draw();
				else if (keys.includes("visible")) this.#showToolsFor(this.visible);
			}
		}
		if (
			game.user.isGM
			&& this.activeTool === "grid"
			&& (changed.grid?.size || changed.grid?.type)
		) {
			this._initGrid();
		}
	}

	async _onCanvasLevelChange(newLevelId) {
		if (newLevelId === this._activeLevelId) return;
		this._historyContextVersion += 1;
		if (this.historyBuffer.length > 0) {
			await this.commitHistory();
		}
		this._activeLevelId = newLevelId;
		this.renderHistory({ full: true });
	}

	/**
   * Adds the mouse listeners to the layer
   */
	_registerMouseListeners() {
		this.addListener("pointerup", this._pointerUp);
		// Let go off the layer (in the padding, over the sidebar): an operation core does not end with a drop, one
		// begun by a second press within its double-click time, ends here
		this.addListener("pointerupoutside", this._pointerUp);
		this.addListener("pointermove", this._pointerMove);
	}

	/**
	 * Where a shape tool puts a point: the pointer, or with Force Snap on, the grid vertex nearest it (a square's
	 * corner, a hexagon's corner). Gridless: nothing to snap to.
	 */
	getPositions(p) {
		if (!canvas.forceSnapVertices || canvas.grid.isGridless) return { x: p.x, y: p.y };
		const { x, y } = canvas.grid.getSnappedPoint({ x: p.x, y: p.y }, { mode: CONST.GRID_SNAPPING_MODES.VERTEX });
		return { x, y };
	}

	setPreviewTint() {
		// Red while the brush hides fully, green while it reveals, even in part
		this.#previewTint = this.#brushOpacityPercent < 100 ? 0x00ff00 : 0xff0000;
		if (!this.#previewsReady) return;
		const previews = [this.ellipsePreview, this.boxPreview, this.polygonPreview, this.genericPointer];
		for (const preview of previews) preview.tint = this.#previewTint;
		if (this.activeTool === "grid" && this.#lastPosition) this.#showGridSpace(this.#lastPosition.x, this.#lastPosition.y);
	}

	/**
   * Sets the active tool & shows preview for brush & grid tools
   * @param {Number}  Size in pixels
   */
	async setBrushSize(s) {
		this.brushSize = s;
		if (this.#previewsReady) {
			this.ellipsePreview.width = s * 2;
			this.ellipsePreview.height = s * 2;
		}
		this.palette?.render();
	}

	/**
   * Aborts any active drawing tools
   */
	clearActiveTool() {
		this.#showGridSpace();
		if (!this.#previewsReady) return;
		for (const preview of [this.boxPreview, this.ellipsePreview, this.polygonHandle, this.genericPointer]) {
			preview.visible = false;
		}
		this.#hidePolygonPreview();
		this.polygon = [];
		// Cancel op flag only if not in a brush operation
		if (this.activeTool !== "brush") this.op = false;
		if (this.activeTool === "room") this.#showWalls(false);
	}

	/** Show the small pointer the Polygon, Box, Ellipse and Room tools draw from, at a point. */
	#showPointer({ x, y }) {
		this.genericPointer.visible = true;
		this.genericPointer.x = x;
		this.genericPointer.y = y;
	}

	#hidePolygonPreview() {
		this.polygonPreview.clear();
		this.polygonPreview.visible = false;
	}

	/** Show the walls while the Room tool is chosen (it fills the space they enclose), and hide them after. */
	#showWalls(shown) {
		canvas.walls.objects.visible = shown;
		canvas.walls.placeables.forEach((l) => l.renderFlags.set({ refreshState: true }));
	}

	/**
	 * The canvas point a pointer event happened at, rounded to whole pixels. Read from the event itself, not
	 * core's canvas.mousePosition: that follows pointer moves only, and a finger on a touch screen does not
	 * move before it touches, so a tap would land where the last touch ended. (On a mouse it also runs one
	 * move behind this layer's own listeners, which are called before the stage's.)
	 * @param {PIXI.FederatedPointerEvent} [e]
	 * @returns {{x: number, y: number}}
	 */
	#eventPoint(e) {
		const p = typeof e?.getLocalPosition === "function" ? e.getLocalPosition(canvas.stage) : canvas.mousePosition;
		return { x: Math.round(p.x), y: Math.round(p.y) };
	}

	/**
	 * Where a press lands, if it may start an operation: not while the fog is off (nothing drawn would show, and it
	 * would be saved), not while the last one is still being saved, and only on the Scene. An operation that could
	 * not be saved is saved again instead. What an operation draws is saved where it began, whatever the canvas
	 * shows by the time it ends.
	 * @returns {{x: number, y: number}|null}
	 */
	#pressPoint(e) {
		if (!this.visible || this.lock) return null;
		if (this.historyBuffer.length > 0) {
			this.#endOperation(null);
			return null;
		}
		const p = this.#eventPoint(e);
		if (!canvas.dimensions.sceneRect.contains(p.x, p.y)) return null;
		this._strokeContext = this._getHistoryContext();
		return p;
	}

	_onClickLeft(e) {
		const p = this.#pressPoint(e);
		if (!p) return;
		this.op = true;
		this.#tools[this.activeTool]?.down(p, e);
		// Call _pointermove so single click will still draw brush if mouse does not move
		this._pointerMove(e);
	}

	_onClickLeft2(e) {
		// Core sends a second press within 250 ms here instead of to _onClickLeft: only the polygon tool takes it
		// as a double-click (closing the shape); for every other tool it is a click like any other.
		if (this.activeTool !== "polygon") return this._onClickLeft(e);
		if (!this.#pressPoint(e)) return;
		this._pointerDown2Polygon();
		this._pointerMove(e);
	}

	_onClickRight(e) {
		if (this.historyBuffer.length > 0) return;
		// Todo: Not sure why this doesnt trigger when drawing ellipse & box
		if (["box", "ellipse"].includes(this.activeTool)) {
			this.clearActiveTool();
		} else if (this.activeTool === "polygon") this.#rightclick = true;
	}

	_pointerMove(e) {
		this.#tools[this.activeTool]?.move(this.#eventPoint(e), e);
	}

	async _pointerUp(e) {
		if (e.button === 0) {
			await this.#endOperation(e);
		} else if (e.button === 2) {
			if (this.activeTool === "polygon" && this.#rightclick) {
				this.clearActiveTool();
			}
		}
	}

	/**
	 * A left drag released anywhere, the map or not: over the sidebar or the hotbar the layer hears no pointerup
	 * of its own, and core's canvas reports the drop here. After a release on the map this finds nothing to do.
	 */
	_onDragLeftDrop(e) {
		return this.#endOperation(e);
	}

	/** A left drag cancelled (a right-click while dragging): a box, ellipse or room is dropped; a stroke is saved. */
	_onDragLeftCancel(e) {
		return this.#endOperation(e, { cancel: true });
	}

	/**
	 * End the operation in progress: draw what a release draws (unless cancelled), then save what was drawn as
	 * one batch. Safe to call when nothing is in progress, and when called again for the same release.
	 * @param {PIXI.FederatedPointerEvent|null} e
	 * @param {object} [options]
	 * @param {boolean} [options.cancel]   Draw nothing more: hide the shape being dragged
	 */
	async #endOperation(e, { cancel = false } = {}) {
		const op = this.op;
		if (!op && !this.historyBuffer.length) return;
		this.op = false;
		if (cancel) {
			if (this.#previewsReady) {
				this.boxPreview.visible = false;
				if (op === "ellipse") this.ellipsePreview.visible = false;
				if (op === "room") this.#hidePolygonPreview();
			}
		} else if (e) {
			const p = this.#eventPoint(e);
			if (op !== true) this.#tools[op]?.up?.(p, e);
			// A stroke's op is true: its last dab goes where it was released
			else if (this.activeTool === "brush") this.#finishBrush(p);
		}
		this.#brushPrev = null;
		// Wait for a save in progress, then save anything drawn since
		while (this.lock) {
			await new Promise((resolve) => {
				setTimeout(resolve, 10);
			});
		}
		if (this.historyBuffer.length === 0) return;
		try {
			await this.commitHistory();
		} catch(err) {
			// Kept to be saved again at the next press; until then only this GM sees it
			console.error("Fog Brush | saving the fog failed:", err);
			ui.notifications.error("FOGBRUSH.saveFailed", { localize: true });
		}
	}

	/**
   * Brush Tool
   *
   * A stroke leaves a dab where it starts, one every half brush size along the way (a move shorter than that
   * waits for the next), and one where it ends: a dab each pointer move would save the same dab again and again.
   */
	_pointerDownBrush(p) {
		this.#brushPrev = { x: p.x, y: p.y };
		this.#stampBrush(p);
	}

	#stampBrush({ x, y }) {
		this.renderBrush({
			shape: this.BRUSH_TYPES.ELLIPSE,
			x: Math.round(x),
			y: Math.round(y),
			fill: this.brushOpacity,
			width: this.brushSize,
			height: this.brushSize,
		});
	}

	/** The stroke's last dab, where it was released (unless a dab is there already). */
	#finishBrush(p) {
		const prev = this.#brushPrev;
		if (!prev || !canvas.dimensions.sceneRect.contains(p.x, p.y)) return;
		if ((Math.round(p.x) !== Math.round(prev.x)) || (Math.round(p.y) !== Math.round(prev.y))) this.#stampBrush(p);
	}

	_pointerMoveBrush(p) {
		if (!canvas.dimensions.sceneRect.contains(p.x, p.y)) {
			this.ellipsePreview.visible = false;
			return;
		}
		this.ellipsePreview.visible = true;
		const size = this.brushSize;
		this.ellipsePreview.width = size * 2;
		this.ellipsePreview.height = size * 2;
		this.ellipsePreview.x = p.x;
		this.ellipsePreview.y = p.y;
		// If drag operation has started
		if (this.op && this.#brushPrev) {
			const last = this._renderBrushLine(this.#brushPrev, p);
			if (last) this.#brushPrev = last;
		}
	}

	/**
	 * Dabs from the last one towards the pointer, a step apart, not counting the one already at `prev`.
	 * @returns {{x: number, y: number}|null}   Where the last new dab went, or null when the move was too short
	 */
	_renderBrushLine(prev, current) {
		const dx = current.x - prev.x;
		const dy = current.y - prev.y;
		const distance = Math.hypot(dx, dy);
		const step = Math.max(this.brushSize * 0.5, 4);
		if (distance < step) return null;
		const count = Math.floor(distance / step);
		let last = null;
		for (let i = 1; i <= count; i += 1) {
			const t = (i * step) / distance;
			last = { x: Math.round(prev.x + (dx * t)), y: Math.round(prev.y + (dy * t)) };
			this.#stampBrush(last);
		}
		return last;
	}

	/**
	 * The Box and Ellipse tools: press, drag, release to draw. A box is drawn from the corner pressed, its sides
	 * negative when dragged up or left; an ellipse from its centre, the drag its radii (its preview twice that).
	 * Before a press, and while another operation goes on, the pointer shows where the shape would start.
	 */
	#dragShape({ tool, shape, preview, centred = false }) {
		const scale = centred ? 2 : 1;
		const side = centred ? Math.abs : (v) => v;
		return {
			down: (p) => {
				const { x, y } = this.getPositions(p);
				this.op = tool;
				this.dragStart.x = x;
				this.dragStart.y = y;
				this[preview].x = x;
				this[preview].y = y;
				this[preview].visible = true;
			},
			move: (p, e) => {
				const point = this.getPositions(p);
				if (this.op !== tool) {
					this.#showPointer(point);
					return;
				}
				this.genericPointer.visible = false;
				const d = this._getDragBounds(point, e);
				this[preview].visible = true;
				this[preview].width = d.w * scale;
				this[preview].height = d.h * scale;
			},
			up: (p, e) => {
				const d = this._getDragBounds(this.getPositions(p), e);
				const { x, y } = this.dragStart;
				// A click, or a drag snapped back to where it began, covers nothing: no empty step to save
				if (d.w && d.h) {
					this.renderBrush({ shape, x, y, width: side(d.w), height: side(d.h), fill: this.brushOpacity });
				}
				this[preview].visible = false;
			}
		};
	}

	/*
   * Polygon Tool
   */
	_pointerDownPolygon(p) {
		if (!this.polygon) this.polygon = [];
		const { x, y } = this.getPositions(p);
		if (this.polygon.length) {
			// A point close enough to the first vertex closes the polygon
			const xo = Math.abs(this.polygon[0].x - x);
			const yo = Math.abs(this.polygon[0].y - y);
			if (xo < this.DEFAULTS.handlesize && yo < this.DEFAULTS.handlesize) {
				// Closed with fewer than three corners, it would cover nothing
				if (this.polygon.length >= 3) this._pointerClosePolygon();
				return;
			}
		} else {
			// The first vertex: draw the polygon's handle
			this.polygonHandle.x = x - this.DEFAULTS.handlesize;
			this.polygonHandle.y = y - this.DEFAULTS.handlesize;
			this.polygonHandle.visible = true;
		}
		this._pointerUpdatePolygon(x, y);
	}

	_pointerDown2Polygon() {
		if (!this.polygon || this.polygon.length < 3) return;
		this._pointerClosePolygon();
	}

	_pointerClosePolygon() {
		const verts = closedPolygonPoints(this.polygon);
		// render the new shape to history
		this.renderBrush({
			shape: this.BRUSH_TYPES.POLYGON,
			vertices: verts,
			fill: this.brushOpacity,
		});
		// Reset the preview shape
		this.#hidePolygonPreview();
		this.polygonHandle.visible = false;
		this.polygon = [];
	}

	_pointerUpdatePolygon(x, y) {
		// Add new vertex to polygon
		this.polygon.push({ x, y });
		this._updatePolygonPreview();
	}

	_updatePolygonPreview() {
		// Redraw polygon with all edges and vertices visible
		this.polygonPreview.clear();
		if (this.polygon.length === 0) {
			this.polygonPreview.visible = false;
			return;
		}
		// Draw filled polygon (semi-transparent)
		this.polygonPreview.beginFill(0xffffff, 0.3);
		this.polygonPreview.drawPolygon(closedPolygonPoints(this.polygon));
		this.polygonPreview.endFill();
		// Draw edges with zoom-independent width
		const zoomInverse = 1 / canvas.stage.scale.x;
		this.polygonPreview.lineStyle(2 * zoomInverse, 0xffffff, 0.8);
		for (let i = 0; i < this.polygon.length; i++) {
			const curr = this.polygon[i];
			const next = this.polygon[(i + 1) % this.polygon.length];
			this.polygonPreview.moveTo(curr.x, curr.y);
			this.polygonPreview.lineTo(next.x, next.y);
		}
		// Draw vertex handles
		const handleSize = this.DEFAULTS.handlesize / 2;
		for (const vert of this.polygon) {
			this.polygonPreview.lineStyle(0);
			this.polygonPreview.beginFill(0xff6400, 0.8);
			this.polygonPreview.drawRect(vert.x - handleSize, vert.y - handleSize, handleSize * 2, handleSize * 2);
			this.polygonPreview.endFill();
		}
		this.polygonPreview.visible = true;
	}

	_pointerMovePolygon(p) {
		// Show preview with ghost line from last vertex to cursor
		const { x, y } = this.getPositions(p);
		this.#showPointer({ x, y });

		if (!this.polygon || this.polygon.length === 0) return;
		if (!canvas.dimensions.sceneRect.contains(p.x, p.y)) {
			this.polygonPreview.visible = false;
			this.genericPointer.visible = false;
			return;
		}
		this.polygonPreview.visible = true;
		// Update polygon preview first (edges + vertices)
		this._updatePolygonPreview();
		// Draw ghost line from last vertex to cursor
		const lastVert = this.polygon[this.polygon.length - 1];
		const zoomInverse = 1 / canvas.stage.scale.x;
		this.polygonPreview.lineStyle(2 * zoomInverse, 0xffff00, 0.6);
		this.polygonPreview.moveTo(lastVert.x, lastVert.y);
		this.polygonPreview.lineTo(x, y);
	}

	_pointerUpRoom(p, e) {
		if (this.roomExpand) return;
		this.#showPointer(p);
		this._drawRoom(p, e);
		this.#hidePolygonPreview();
	}

	_pointerDownRoom(p, e) {
		if (!this.roomExpand) {
			this.op = "room";
			this.polygonOrigin = { x: p.x, y: p.y };
			this.genericPointer.visible = false;
			return;
		}
		this._drawRoom(p, e);
	}

	_drawRoom(p, e) {
		const vertices = this._getRoomVertices(p, e);
		// Outside the map there is no room: an empty polygon would be an empty Undo step
		if (vertices.length < 6) return;

		this.renderBrush({
			shape: this.BRUSH_TYPES.POLYGON,
			vertices,
			fill: this.brushOpacity,
		});
	}

	_pointerMoveRoom(p, e) {
		if (!this.op && !this.roomExpand) {
			this.genericPointer.x = p.x;
			this.genericPointer.y = p.y;
			return;
		}
		if (!canvas.dimensions.sceneRect.contains(p.x, p.y)) {
			this.polygonPreview.visible = false;
			return;
		}
		this.polygonPreview.visible = true;
		this.polygonPreview.clear();
		this.polygonPreview.beginFill(0xffffff);
		this.polygonPreview.drawPolygon(this._getRoomVertices(p, e));
		this.polygonPreview.endFill();
	}

	_getRoomVertices(p, e) {
		const { x, y } = !this.roomExpand ? this.polygonOrigin : p;
		const radius = !this.roomExpand ? Math.max(Math.abs(p.x - x), Math.abs(p.y - y)) : null;
		const sceneRect = canvas.dimensions.sceneRect;
		if (p.x < sceneRect.left || p.x > sceneRect.right || p.y < sceneRect.top || p.y > sceneRect.bottom) return [];
		return getRoomVertices({ x, y }, { radius, passThroughOpenDoors: !!e?.shiftKey });
	}

	/**
   * Grid Tool
   */
	_pointerDownGrid() {
		// Set active drag operation
		this.op = "grid";
		this._initGrid();
	}

	_pointerMoveGrid(p) {
		this.#showGridSpace();
		if (!canvas.dimensions.sceneRect.contains(p.x, p.y) || canvas.grid.isGridless) return;
		// The grid space under the pointer, as core's grid has it (its size, its hexagons' corners)
		const offset = canvas.grid.getOffset({ x: p.x, y: p.y });
		const { x, y } = canvas.grid.getTopLeftPoint(offset);
		this.#showGridSpace(x, y);
		this.#lastPosition = { x, y };
		if (!this.op) return;
		const cell = `${offset.i},${offset.j}`;
		if (this.dupes.has(cell)) return;
		this.dupes.add(cell);
		if (canvas.grid.isSquare) {
			this.renderBrush({
				shape: this.BRUSH_TYPES.BOX,
				x,
				y,
				width: canvas.grid.size,
				height: canvas.grid.size,
				fill: this.brushOpacity,
			});
		} else {
			this.renderBrush({
				shape: this.BRUSH_TYPES.POLYGON,
				vertices: canvas.grid.getVertices(offset).flatMap((v) => [v.x, v.y]),
				fill: this.brushOpacity,
			});
		}
	}

	/*
   * Returns height and width given a pointer coord and event for modifer keys.
   * Callers pass the snapped point (getPositions), so both corners keep to the grid.
   */
	_getDragBounds(p, e) {
		let h = p.y - this.dragStart.y;
		let w = p.x - this.dragStart.x;
		if (e?.shiftKey) {
			const ws = Math.sign(w);
			const hs = Math.sign(h);
			if (Math.abs(h) > Math.abs(w)) w = Math.abs(h) * ws;
			else h = Math.abs(w) * hs;
		}
		return { w, h };
	}

	/** The grid spaces painted in this drag, so each is painted once. */
	_initGrid() {
		this.dupes = new Set();
	}
}
