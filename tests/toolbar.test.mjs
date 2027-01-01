import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// The floating toolbar's own logic, with Foundry's window, settings and toolbar substituted. What it looks like and
// how core draws it are the browser probe's (dev:toolbar).

/** Core's ApplicationV2, as far as the toolbar uses it. */
class ApplicationV2 {
	constructor(options = {}) {
		this.options = options;
		this.position = { ...options.position };
		this.renders = [];
		this.closed = [];
		this.rect = { left: 110, top: 70, right: 400, bottom: 150 };
		this.element = { getBoundingClientRect: () => this.rect };
	}

	get rendered() {
		return this.renders.length > 0 && !this.closed.length;
	}

	async render(options) {
		this.renders.push(options);
		return this;
	}

	async close(options = {}) {
		this.closed.push(options);
		this._onClose(options);
		return this;
	}

	_onClose() {}

	_onPosition() {}
}

const mergeObject = (a, b) => {
	const out = { ...a };
	for (const [k, v] of Object.entries(b ?? {})) {
		out[k] = (v && (typeof v === "object") && !Array.isArray(v)) ? mergeObject(out[k] ?? {}, v) : v;
	}
	return out;
};

globalThis.foundry = {
	applications: { api: { ApplicationV2, HandlebarsApplicationMixin: (base) => base } },
	// Run at once: the test reads what a drag saves without waiting out the delay
	utils: { mergeObject, debounce: (fn) => fn }
};

const classes = new Set();
globalThis.document = {
	body: {
		classList: {
			toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
			remove: (name) => classes.delete(name)
		}
	}
};

const { default: FogBrushToolbar } = await import("../src/module/apps/FogBrushToolbar.js");
const onTool = FogBrushToolbar.DEFAULT_OPTIONS.actions.tool;

let settings;
let writes;
let activations;
let buttonRuns;

/** A Fog Brush tool as prepareSceneControls makes it. */
const tool = (name, more = {}) => ({ name, title: `FOGBRUSH.${name}`, icon: `fa-${name}`, order: 2, ...more });

beforeEach(() => {
	settings = new Map([["floatingToolbar", true], ["toolbarPosition", {}]]);
	writes = [];
	activations = [];
	buttonRuns = [];
	classes.clear();
	FogBrushToolbar.instance = null;
	globalThis.game = {
		user: { isGM: true },
		settings: {
			get: (_ns, key) => settings.get(key),
			set: (_ns, key, value) => {
				settings.set(key, value);
				writes.push([key, value]);
			}
		}
	};
	const tools = {
		fogBrushToggle: tool("fogBrushToggle", { order: 0, toggle: true, active: true }),
		brush: tool("brush", { order: 1 }),
		grid: tool("grid", { order: 1, visible: false }),
		room: tool("room"),
		box: tool("box"),
		eraser: tool("eraser", { toggle: true, active: false }),
		// Before the cog here, to show the toolbar puts Reset last whatever the order it comes in
		reset: tool("reset", { button: true, onChange: (event, active) => buttonRuns.push(["reset", event, active]) }),
		playerView: tool("playerView", { toggle: true, active: true }),
		sceneConfig: tool("sceneConfig", { button: true, onChange: () => buttonRuns.push(["sceneConfig"]) })
	};
	globalThis.ui = {
		controls: {
			controls: { fogBrush: { name: "fogBrush", tools } },
			control: { name: "fogBrush" },
			tool: tools.room,
			activate: (options) => activations.push(options)
		}
	};
	globalThis.canvas = { ready: true, fogBrush: { palette: null } };
});

test("the toolbar shows the tools core's toolbar shows, drawing tools first, toggles then buttons, Reset last", async () => {
	const { rows } = await new FogBrushToolbar()._prepareContext({});
	assert.deepEqual(rows.map((row) => row.map((t) => t.name)), [
		["brush", "room", "box"],
		["fogBrushToggle", "eraser", "playerView", "sceneConfig", "reset"]
	]);
	const active = rows.flat().filter((t) => t.active).map((t) => t.name);
	assert.deepEqual(active, ["room", "fogBrushToggle", "playerView"], "the current tool and the toggles that are on");
	assert.deepEqual(rows[0][0], { name: "brush", icon: "fa-brush", title: "FOGBRUSH.brush", active: false });
});

test("with the fog off, core hides the drawing tools and the toolbar has a single row", async () => {
	for (const name of ["brush", "room", "box", "eraser"]) ui.controls.controls.fogBrush.tools[name].visible = false;
	const { rows } = await new FogBrushToolbar()._prepareContext({});
	assert.deepEqual(rows.map((row) => row.map((t) => t.name)), [["fogBrushToggle", "playerView", "sceneConfig", "reset"]]);
});

test("a click does what the same button on the left bar does: a tool is picked, a toggle flipped, a button run", () => {
	const event = { type: "click" };
	const click = (name) => onTool(event, { dataset: { tool: name } });
	click("box");
	click("eraser");
	click("playerView");
	click("reset");
	assert.deepEqual(activations, [
		{ control: "fogBrush", tool: "box", event },
		{ control: "fogBrush", toggles: { eraser: true }, event },
		{ control: "fogBrush", toggles: { playerView: false }, event }
	]);
	assert.deepEqual(buttonRuns, [["reset", event, true]], "a button runs itself, as core runs it, and changes no tool");
	canvas.ready = false;
	click("brush");
	assert.equal(activations.length, 3, "nothing without a canvas");
});

test("it opens where it was last dragged, else beside the left bar, and keeps where it is dragged", () => {
	assert.deepEqual(new FogBrushToolbar().position, { left: 110, top: 70 });
	settings.set("toolbarPosition", { left: 300, top: 420 });
	const toolbar = new FogBrushToolbar();
	assert.deepEqual(toolbar.position, { left: 300, top: 420 });
	toolbar._onPosition({ left: 300.4, top: 419.6 });
	assert.equal(writes.length, 0, "the same place is not saved again");
	toolbar._onPosition({ left: 512.6, top: 80.2 });
	assert.deepEqual(writes, [["toolbarPosition", { left: 513, top: 80 }]]);
	toolbar._onPosition({ left: "auto" });
	assert.equal(writes.length, 1, "a position with no place (a size change) saves nothing");
});

test("it opens while the setting is on and the Fog Brush control is active, with the left bar's tools hidden", async () => {
	FogBrushToolbar.sync();
	const toolbar = FogBrushToolbar.instance;
	assert.ok(toolbar, "open");
	assert.deepEqual(toolbar.renders, [{ force: true }]);
	assert.ok(classes.has("fog-brush-toolbar-on"));
	FogBrushToolbar.sync();
	assert.deepEqual(toolbar.renders[1], { force: false }, "drawn again in place, not brought to the front");
	assert.equal(FogBrushToolbar.instance, toolbar, "one toolbar");

	ui.controls.control = { name: "tokens" };
	FogBrushToolbar.sync();
	assert.equal(FogBrushToolbar.instance, null);
	assert.deepEqual(toolbar.closed, [{ animate: false, fogBrushSync: true }]);
	assert.ok(!classes.has("fog-brush-toolbar-on"), "the left bar's tools are back");
	assert.equal(writes.length, 0, "leaving the control keeps the setting on");

	ui.controls.control = { name: "fogBrush" };
	game.user.isGM = false;
	FogBrushToolbar.sync();
	assert.equal(FogBrushToolbar.instance, null, "never for a player");
	game.user.isGM = true;
	settings.set("floatingToolbar", false);
	FogBrushToolbar.sync();
	assert.equal(FogBrushToolbar.instance, null, "nor with the setting off");
});

test("Escape leaves it open; its close button turns the setting off, which puts the tools back", async () => {
	FogBrushToolbar.sync();
	const toolbar = FogBrushToolbar.instance;
	assert.equal(await toolbar.close({ closeKey: true }), toolbar);
	assert.deepEqual(toolbar.closed, [], "Escape does not close it");
	await toolbar.close({});
	assert.deepEqual(writes, [["floatingToolbar", false]]);
	assert.equal(FogBrushToolbar.instance, null);
	assert.ok(!classes.has("fog-brush-toolbar-on"));
});

test("it never moves into a browser window of its own", () => {
	assert.equal(new FogBrushToolbar()._canDetach(), false);
});

test("the brush palette opens under the toolbar, and one already open under it is moved clear", async () => {
	assert.equal(FogBrushToolbar.paletteBelow(), null, "no toolbar on screen");
	const palette = { rendered: true, moves: [], rect: { left: 100, top: 100, right: 300, bottom: 250 } };
	palette.element = { getBoundingClientRect: () => palette.rect };
	palette.setPosition = (p) => palette.moves.push(p);
	canvas.fogBrush.palette = palette;
	FogBrushToolbar.sync();
	await Promise.resolve();
	assert.deepEqual(FogBrushToolbar.paletteBelow(), { left: 110, top: 158 });
	assert.deepEqual(palette.moves, [{ left: 110, top: 158 }], "the palette it covered");

	ui.controls.control = { name: "tokens" };
	FogBrushToolbar.sync();
	ui.controls.control = { name: "fogBrush" };
	palette.rect = { left: 600, top: 100, right: 800, bottom: 250 };
	FogBrushToolbar.sync();
	await Promise.resolve();
	assert.equal(palette.moves.length, 1, "a palette clear of it stays where it is");
});
