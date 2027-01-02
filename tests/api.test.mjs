import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// Exercise the real API, layer methods, and history writer. Only Foundry's host,
// PIXI renderer, and polygon engine are substituted; geometry needs in-app QA.
let sweeps;
let makePolygon;
globalThis.PIXI = { Graphics: class {}, Sprite: class {}, Container: class {}, BLEND_MODES: { NORMAL: 0, ERASE: 26 } };
globalThis.Hooks = { on() {} };
globalThis.CONST = { USER_ROLES: { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 } };
// Foundry's ForcedDeletion operator: the Scene stub below deletes a key given it
globalThis._del = Object.freeze({ forcedDeletion: true });
let ids = 0;
globalThis.foundry = {
	utils: {
		// Core's Color, as far as the layer reads it: a number, valid when it is an RGB integer
		Color: class Color extends Number {
			get valid() {
				const v = this.valueOf();
				return Number.isInteger(v) && (v >= 0) && (v <= 0xffffff);
			}

			static from(value) {
				if (value instanceof Color) return value;
				if (typeof value === "string") return new Color(Number.parseInt(value.replace(/^#/, ""), 16));
				return new Color((typeof value === "number") ? value : Number.NaN);
			}
		},
		deepClone: structuredClone,
		randomID: (n = 16) => String(ids++).padStart(n, "x"),
		hasProperty: (object, key) => {
			let target = object;
			for (const part of key.split(".")) {
				if (!target || (typeof target !== "object") || !(part in target)) return false;
				target = target[part];
			}
			return true;
		}
	},
	applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base) => base } },
	canvas: {
		layers: { InteractionLayer: class {} },
		geometry: {
			ClockwiseSweepPolygon: class {
				// Core's sense rule, the part the Room tool's sweep changes: an edge of no sense for the type is left out
				_testEdgeInclusion(edge, edgeTypes) {
					return Boolean(edgeTypes[edge.type]?.mode) && (edge[this.config.type] !== 0);
				}

				static create(origin, config) {
					sweeps.push({ origin, config });
					return { points: makePolygon(origin) };
				}
			}
		}
	}
};

const { createAPI } = await import("../src/module/api.js");
const { historyBatches, onlyHistoryChanged } = await import("../src/module/history.js");
const { default: FogBrushLayer } = await import("../src/module/layers/FogBrushLayer.js");
const { getDoorOrigins } = await import("../src/module/roomGeometry.js");
const { multiply } = await import("../src/module/background.js");
const { CWSPNoDoors } = await import("../src/module/ClockwiseSweep.js");
const { controlToken, migrateSettings } = await import("../src/module/settings.js");
const { default: OverFog, TILE_OVER_FOG, playerMovementShapes, playerRulerShapes, playerTokenShapes, tileShapes } =
	await import("../src/module/layers/OverFog.js");
let layer;
let scene;
let api;
let writes;
let rendered;
let flags;
let beforeWrite;

/**
 * Hold every Scene write until release(), as a slow connection would; entered settles as the first write starts.
 * With fail, each held write then fails.
 */
function holdWrites({ fail = false } = {}) {
	const saving = Promise.withResolvers();
	const entered = Promise.withResolvers();
	beforeWrite = async () => {
		entered.resolve();
		await saving.promise;
		if (fail) throw new Error("Offline");
	};
	return { entered: entered.promise, release: saving.resolve };
}

const isPlainObject = (v) => !!v && (typeof v === "object") && !Array.isArray(v) && (v !== _del);

/** Foundry's update merge, as far as flags go: objects merge key by key, arrays and values replace, _del deletes. */
function merge(target, change) {
	if (!isPlainObject(change)) return structuredClone(change);
	const out = isPlainObject(target) ? { ...target } : {};
	for (const [k, v] of Object.entries(change)) {
		if (v === _del) delete out[k];
		else out[k] = merge(out[k], v);
	}
	return out;
}

/** The batches in force under a flag key, oldest first. */
const batches = (key = "history") => historyBatches(flags.get(key));
const active = (key = "history") => batches(key).length;

function door(c = [50, 20, 50, 80], extras = {}) {
	const wall = { id: "door", documentName: "Wall", isDoor: true, c, levels: new Set(), ...extras };
	scene.walls.set(wall.id, wall);
	return wall;
}

beforeEach(() => {
	sweeps = [];
	writes = [];
	rendered = [];
	flags = new Map([["visible", true]]);
	beforeWrite = undefined;
	makePolygon = ({ x, y }) => [x, y, x + 1, y, x, y + 1];
	globalThis.game = { user: { isGM: true }, settings: { get: () => ({}) } };
	scene = {
		id: "scene", walls: new Map(),
		getFlag: (_scope, key) => flags.get(key),
		async update(data) {
			if (beforeWrite) await beforeWrite();
			const changes = data.flags["fog-brush"];
			writes.push({ changes });
			for (const [key, value] of Object.entries(changes)) {
				if (value === _del) flags.delete(key);
				else flags.set(key, merge(flags.get(key), value));
			}
			return scene;
		},
		unsetFlag() {
			throw new Error("Saving history must never delete the existing flag first.");
		}
	};
	layer = new FogBrushLayer();
	// The Scene's fog is on (flags "visible"), as MaskLayer#_draw would show it
	layer.visible = true;
	layer.maskTexture = {};
	layer.renderHistory = () => rendered.push(true);
	globalThis.canvas = {
		ready: true, scene, fogBrush: layer, level: null,
		dimensions: { sceneRect: {
			x: 0, y: 0, width: 100, height: 100, left: 0, right: 100, top: 0, bottom: 100,
			contains: (x, y) => x >= 0 && x < 100 && y >= 0 && y < 100
		} }
	};
	api = createAPI();
});

test("versioned API reveals from explicit coordinates without touching mouse or brush settings", async () => {
	assert.equal(api.apiVersion, 1);
	assert.ok(Object.isFrozen(api));
	Object.defineProperty(canvas, "mousePosition", { get() {
		throw new Error("Mouse dependency");
	} });
	Object.defineProperty(layer, "brushOpacity", { get() {
		throw new Error("Brush dependency");
	} });
	assert.deepEqual(await api.revealFromPoint({ x: 20, y: 30 }), {
		status: "committed", sceneId: "scene", levelId: null, polygons: 1
	});
	assert.equal(writes.length, 1);
	assert.equal(batches()[0].ops[0].fill, 0);
	assert.equal(sweeps[0].config.passThroughOpenDoors, false);
	assert.equal(sweeps[0].config.radius, null);
	assert.deepEqual(sweeps[0].origin, { x: 20, y: 30 });
	assert.deepEqual(layer.historyBuffer, []);
});

test("Apply Fog paints white for area, point and door and shares single-step Undo", async () => {
	await api.applyArea({ shape: "rectangle", x: 10, y: 20, width: 30, height: 40 });
	await api.applyFromPoint({ x: 20, y: 30 });
	await api.applyDoorSides({ wall: door() });
	assert.equal(writes.length, 3);
	for (const batch of batches()) for (const event of batch.ops) assert.equal(event.fill, 0xffffff);
	assert.equal(active(), 3);
	await layer._onUndoKey();
	assert.equal(active(), 2);
});

test("every reveal and Apply Fog call keeps the disabled, busy, permission and queued-context guards", async () => {
	const area = { shape: "rectangle", x: 0, y: 0, width: 10, height: 10 };
	const calls = {
		revealArea: () => api.revealArea(area),
		applyArea: () => api.applyArea(area),
		revealFromPoint: () => api.revealFromPoint({ x: 20, y: 20 }),
		applyFromPoint: () => api.applyFromPoint({ x: 20, y: 30 })
	};
	for (const [name, call] of Object.entries(calls)) {
		// Fog switched off is skipped, not switched on
		flags.set("visible", false);
		assert.equal((await call()).reason, "disabled", name);
		flags.set("visible", true);
		layer.lock = true;
		assert.equal((await call()).reason, "busy", name);
		layer.lock = false;
		const pending = call();
		canvas.scene = { id: "other" };
		assert.equal((await pending).reason, "context-changed", name);
		canvas.scene = scene;
		game.user.isGM = false;
		await assert.rejects(call(), { code: "NOT_GM" }, name);
		game.user.isGM = true;
	}
	await assert.rejects(api.applyArea({ ...area, width: -1 }), { code: "INVALID_INPUT" });
	assert.equal(writes.length, 0);
});

test("WallDocument and canvas Wall inputs both save two polygons as one undo step", async () => {
	const wall = door();
	await api.revealDoorSides({ wall });
	await api.revealDoorSides({ wall: { document: wall } });
	assert.equal(writes.length, 2);
	assert.deepEqual(batches().map((batch) => batch.ops.length), [2, 2]);
	await layer._onUndoKey();
	assert.equal(active(), 1);
	// Undo deletes the batch it takes back: nothing undone is kept
	assert.equal(Object.keys(flags.get("history").batches).length, 1);
});

test("door origins stay on opposite sides for horizontal, vertical, diagonal, and reversed walls", () => {
	for (const coords of [[20, 50, 80, 50], [50, 20, 50, 80], [20, 20, 80, 80], [80, 20, 20, 80]]) {
		const [x0, y0, x1, y1] = coords;
		const origins = getDoorOrigins(coords);
		const sides = origins.map((p) => ((x1 - x0) * (p.y - y0)) - ((y1 - y0) * (p.x - x0)));
		assert.ok(sides[0] * sides[1] < 0);
		assert.deepEqual(getDoorOrigins([x1, y1, x0, y0]), origins.toReversed());
	}
	assert.throws(() => getDoorOrigins([2, 2, 2, 2]), /non-zero/);
});

test("the scene-edge door omits the outside origin without moving it into a different room", async () => {
	const answer = await api.revealDoorSides({ wall: door([0, 20, 0, 80]) });
	assert.equal(answer.polygons, 1);
	assert.deepEqual(sweeps.map((s) => s.origin), [{ x: 2, y: 50 }]);
});

test("outside point and empty polygons produce no history writes", async () => {
	assert.equal((await api.revealFromPoint({ x: -10, y: 20 })).reason, "empty");
	makePolygon = () => [];
	assert.equal((await api.revealFromPoint({ x: 10, y: 20 })).reason, "empty");
	assert.equal(writes.length, 0);
});

test("open doors are boundaries by default and can be explicitly passed through", async () => {
	const sweep = new CWSPNoDoors();
	// An open door: core gives its edge no sense (0); its wall's document keeps the sense it has when closed (1)
	const edge = {
		type: "wall", object: { isOpen: true, sight: 1 }, sight: 0, priority: 1, orientPoint: () => 1, direction: 0
	};
	const edgeTypes = { wall: { mode: 1, priority: 0 } };
	sweep.config = { type: "sight", boundaryShapes: [], passThroughOpenDoors: false };
	assert.equal(sweep._testEdgeInclusion(edge, edgeTypes), true);
	assert.equal(edge.sight, 0, "the edge itself is left as it is");
	sweep.config.passThroughOpenDoors = true;
	assert.equal(sweep._testEdgeInclusion(edge, edgeTypes), false);
	sweep.config.passThroughOpenDoors = false;
	// The edge's object as the wall's placeable, its sense on its document
	const placeableEdge = { ...edge, object: { isOpen: true, document: { sight: 1 } } };
	assert.equal(sweep._testEdgeInclusion(placeableEdge, edgeTypes), true);
	// A door whose wall never blocks sight bounds nothing, open or closed
	const seeThrough = { ...edge, object: { isOpen: true, sight: 0 } };
	assert.equal(sweep._testEdgeInclusion(seeThrough, edgeTypes), false);
	edge.object.isOpen = false;
	assert.equal(sweep._testEdgeInclusion(edge, edgeTypes), false);
	edge.sight = 1;
	assert.equal(sweep._testEdgeInclusion(edge, edgeTypes), true);
	await api.revealFromPoint({ x: 20, y: 20, passThroughOpenDoors: true });
	assert.equal(sweeps[0].config.passThroughOpenDoors, true);
});

test("manual Room Tool keeps its drag origin, radius, and Shift behaviour", () => {
	layer.roomExpand = false;
	layer.polygonOrigin = { x: 10, y: 10 };
	layer._getRoomVertices({ x: 40, y: 30 }, { shiftKey: true });
	assert.deepEqual(sweeps[0].origin, { x: 10, y: 10 });
	assert.equal(sweeps[0].config.radius, 30);
	assert.equal(sweeps[0].config.passThroughOpenDoors, true);
	layer.roomExpand = true;
	canvas.mousePosition = { x: 25, y: 35 };
	layer._getRoomVertices(canvas.mousePosition, {});
	assert.deepEqual(sweeps[1].origin, canvas.mousePosition);
	assert.equal(sweeps[1].config.radius, null);
	assert.equal(sweeps[1].config.passThroughOpenDoors, false);
});

test("the Room Tool draws nothing, so saves no empty step, from a point outside the map", () => {
	const drawn = [];
	layer.renderBrush = ({ vertices }) => drawn.push(vertices);
	layer.roomExpand = true;
	layer._drawRoom({ x: 150, y: 50 });
	layer.roomExpand = false;
	layer.polygonOrigin = { x: 50, y: 50 };
	layer._drawRoom({ x: 150, y: 50 });
	assert.deepEqual(drawn, []);
	layer._drawRoom({ x: 60, y: 50 });
	assert.deepEqual(drawn, [[50, 50, 51, 50, 50, 51]]);
});

test("rooms are made of walls and the Scene's edge, not a darkness source's edges", () => {
	layer.roomExpand = true;
	layer._getRoomVertices({ x: 25, y: 35 }, {});
	assert.equal(sweeps[0].config.edgeTypes.source, false);
	assert.deepEqual(sweeps[0].config.edgeTypes.innerBounds, { mode: 2 });
});

test("Box and Ellipse save nothing for a click, and a polygon closes only with three corners", () => {
	const drawn = [];
	layer.renderBrush = (op) => drawn.push(op);
	canvas.grid = { isGridless: true };
	const shape = () => ({ visible: false });
	for (const name of ["boxPreview", "ellipsePreview", "genericPointer", "polygonHandle"]) layer[name] = shape();
	layer.polygonPreview = { clear() {}, visible: false };
	for (const tool of ["box", "ellipse"]) {
		layer.activeTool = tool;
		layer._onClickLeft(at(40, 40));
		layer._onDragLeftDrop(at(40, 40));
	}
	assert.deepEqual(drawn, []);
	layer.activeTool = "box";
	layer._onClickLeft(at(40, 40));
	layer._onDragLeftDrop(at(70, 60));
	assert.equal(drawn.length, 1);
	assert.deepEqual([drawn[0].width, drawn[0].height], [30, 20]);
	drawn.length = 0;
	layer.activeTool = "polygon";
	layer._pointerUpdatePolygon = (x, y) => layer.polygon.push({ x, y });
	layer._pointerDownPolygon({ x: 10, y: 10 });
	layer._pointerDownPolygon({ x: 60, y: 10 });
	layer._pointerDownPolygon({ x: 12, y: 12 });
	assert.deepEqual(drawn, []);
	assert.equal(layer.polygon.length, 2);
	layer._pointerDownPolygon({ x: 60, y: 60 });
	layer._pointerDownPolygon({ x: 12, y: 12 });
	assert.equal(drawn.length, 1);
	assert.equal(drawn[0].vertices.length >= 6, true);
});

test("manual operations, buffered drawing, and saves in progress stay separate", async () => {
	for (const [key, value] of [["op", "polygon"], ["lock", true], ["historyBuffer", [{}]]]) {
		const previous = layer[key];
		layer[key] = value;
		assert.equal((await api.revealFromPoint({ x: 20, y: 20 })).reason, "busy", key);
		layer[key] = previous;
	}
	assert.equal(writes.length, 0);
});

test("rapid API calls wait their turn and preserve both history entries", async () => {
	const hold = holdWrites();
	const first = api.revealFromPoint({ x: 10, y: 20 });
	const second = api.revealFromPoint({ x: 30, y: 40 });
	await hold.entered;
	assert.equal(sweeps.length, 1);
	assert.equal(layer.lock, true);
	hold.release();
	assert.equal((await first).status, "committed");
	assert.equal((await second).status, "committed");
	assert.equal(active(), 2);
	assert.equal(layer.lock, false);
});

test("a failed save preserves existing history and releases the queue for the next call", async () => {
	const existing = { events: [[{ existing: true }]], pointer: 1 };
	flags.set("history", existing);
	beforeWrite = () => {
		throw new Error("Connection lost");
	};
	await assert.rejects(api.revealFromPoint({ x: 20, y: 20 }), { code: "SAVE_FAILED" });
	assert.deepEqual(existing, { events: [[{ existing: true }]], pointer: 1 });
	assert.equal(flags.get("history"), existing);
	assert.equal(layer.lock, false);
	assert.equal(rendered.length, 0);
	beforeWrite = undefined;
	await api.revealFromPoint({ x: 30, y: 30 });
	assert.equal(active(), 2);
	// The older record's batch stays as it was; the new one is keyed after it
	assert.deepEqual(flags.get("history").events, [[{ existing: true }]]);
});

test("cancelled document writes reject instead of claiming a saved reveal", async () => {
	scene.update = async () => undefined;
	await assert.rejects(api.revealFromPoint({ x: 20, y: 20 }), { code: "SAVE_FAILED" });
	assert.equal(layer.lock, false);
});

test("a new reveal after Undo replaces only the abandoned future history", async () => {
	flags.set("history", { events: [[{ old: true }], [{ abandoned: true }]], pointer: 1 });
	await api.revealFromPoint({ x: 20, y: 20 });
	assert.equal(active(), 2);
	assert.deepEqual(batches()[0].ops, [{ old: true }]);
	assert.equal(batches()[1].ops[0].fill, 0);
});

test("queued calls are cancelled when the viewed scene changes", async () => {
	const pending = api.revealFromPoint({ x: 20, y: 20 });
	canvas.scene = { id: "other" };
	assert.equal((await pending).reason, "context-changed");
	assert.equal(writes.length, 0);
});

test("level changes, including switching away and back, cancel queued calls", async () => {
	const pending = api.revealFromPoint({ x: 20, y: 20 });
	canvas.level = { id: "upstairs" };
	await layer._onCanvasLevelChange("upstairs");
	canvas.level = null;
	await layer._onCanvasLevelChange(null);
	assert.equal((await pending).reason, "context-changed");
	assert.equal(writes.length, 0);
});

test("an in-flight save finishes on its captured scene without drawing onto the new scene", async () => {
	const hold = holdWrites();
	const pending = api.revealFromPoint({ x: 20, y: 20 });
	await hold.entered;
	canvas.scene = { id: "other" };
	hold.release();
	assert.equal((await pending).sceneId, "scene");
	assert.equal(writes.length, 1);
	assert.equal(rendered.length, 0);
});

test("a stroke still saving is drawn again on its own Scene and Level, never on the next one's mask", async () => {
	const renderHistory = FogBrushLayer.prototype.renderHistory;
	const drawn = [];
	canvas.app = { ticker: { remove() {} } };
	layer.setFill = () => {};
	layer.drawOps = (ops) => drawn.push(...ops);
	const stroke = { shape: 1, x: 10, y: 10 };
	layer._strokeContext = layer._getHistoryContext();
	layer.historyBuffer.push(stroke);
	const hold = holdWrites();
	const saving = layer.commitHistory();
	await hold.entered;
	renderHistory.call(layer, { record: {}, full: true });
	assert.deepEqual(drawn, [stroke], "the same Scene drawn again: the stroke stays on its mask");
	drawn.length = 0;
	canvas.scene = { id: "other" };
	renderHistory.call(layer, { record: {}, full: true });
	assert.deepEqual(drawn, [], "another Scene's mask");
	canvas.scene = scene;
	canvas.level = { id: "upstairs" };
	layer._activeLevelId = "upstairs";
	renderHistory.call(layer, { record: {}, full: true });
	assert.deepEqual(drawn, [], "another Level's mask");
	hold.release();
	await saving;
	assert.equal(writes.length, 1, "saved where it was drawn");
	assert.deepEqual(Object.keys(writes[0].changes), ["history"]);
});

test("native level history is used without modifying another level", async () => {
	canvas.level = { id: "upstairs" };
	layer._activeLevelId = "upstairs";
	flags.set("levelHistory.downstairs", { events: [], pointer: 0 });
	const answer = await api.revealDoorSides({ wall: door(undefined, { levels: new Set(["upstairs"]) }) });
	assert.equal(answer.levelId, "upstairs");
	assert.deepEqual(Object.keys(writes[0].changes), ["levelHistory.upstairs"]);
	assert.equal(flags.get("levelHistory.downstairs").pointer, 0);
	assert.equal(sweeps[0].config.level, canvas.level);
});

test("invalid options, non-doors, foreign walls, other levels, and zero-length doors reject", async () => {
	for (const options of [null, [], { x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: "10", y: 10 },
		{ x: 10, y: 10, passThroughOpenDoors: "false" }]) {
		await assert.rejects(api.revealFromPoint(options), { code: "INVALID_INPUT" });
	}
	const wall = door();
	for (const input of [{ ...wall }, "door", undefined, door(undefined, { isDoor: false }),
		door([0, 0, 0, 0]), door(undefined, { levels: new Set(["upstairs"]) })]) {
		await assert.rejects(api.revealDoorSides({ wall: input }), { code: "INVALID_WALL" });
	}
	assert.equal(writes.length, 0);
});

test("queued door requests revalidate after deletion", async () => {
	const wall = door();
	const pending = api.revealDoorSides({ wall });
	scene.walls.delete(wall.id);
	await assert.rejects(pending, { code: "INVALID_WALL" });
});

test("permission and readiness checks happen before writing and again after waiting", async () => {
	game.user.isGM = false;
	await assert.rejects(api.revealFromPoint({ x: 20, y: 20 }), { code: "NOT_GM" });
	game.user.isGM = true;
	canvas.ready = false;
	await assert.rejects(api.revealFromPoint({ x: 20, y: 20 }), { code: "NOT_READY" });
	canvas.ready = true;
	const pending = api.revealFromPoint({ x: 20, y: 20 });
	game.user.isGM = false;
	await assert.rejects(pending, { code: "NOT_GM" });
	assert.equal(writes.length, 0);
});

test("manual commits release their lock after failure and keep what was drawn", async () => {
	layer.historyBuffer.push({ manual: true });
	beforeWrite = () => {
		throw new Error("Connection lost");
	};
	await assert.rejects(layer.commitHistory());
	assert.equal(layer.lock, false);
	assert.equal(layer.historyBuffer.length, 1);
	beforeWrite = undefined;
	await layer.commitHistory();
	assert.equal(layer.historyBuffer.length, 0);
});

test("manual drawing, Undo, reset, and blank cannot interleave with an API save", async () => {
	const hold = holdWrites();
	const pending = api.revealDoorSides({ wall: door() });
	await hold.entered;
	Object.defineProperty(canvas, "mousePosition", { get() {
		throw new Error("Drawing should be blocked");
	} });
	layer._onClickLeft({});
	layer._onClickLeft2({});
	assert.equal(await layer._onUndoKey(), false);
	await layer.resetMask();
	await layer.blankMask();
	hold.release();
	await pending;
	assert.equal(writes.length, 1);
});

test("reset, blank, and Undo block API writes while saving, and unlock on failure", async () => {
	flags.set("history", { events: [[{ old: true }]], pointer: 1 });
	for (const operation of ["resetMask", "blankMask", "_onUndoKey"]) {
		const hold = holdWrites({ fail: true });
		const pending = layer[operation]();
		await hold.entered;
		assert.equal((await api.revealFromPoint({ x: 20, y: 20 })).reason, "busy");
		hold.release();
		await assert.rejects(pending);
		assert.equal(layer.lock, false);
	}
});

test("a failed reset preserves the local mask as well as the saved history", async () => {
	const history = { events: [[{ a: 1 }]], pointer: 1 };
	flags.set("history", structuredClone(history));
	beforeWrite = () => {
		throw new Error("Offline");
	};
	await assert.rejects(layer.resetMask());
	assert.equal(rendered.length, 0);
	assert.deepEqual(flags.get("history"), history);
	assert.equal(layer.lock, false);
});

test("late manual history completions cannot redraw on a new scene", async () => {
	for (const operation of ["resetMask", "blankMask", "_onUndoKey", "commitHistory"]) {
		canvas.scene = scene;
		flags.set("history", { events: [[{ a: 1 }], [{ b: 2 }]], pointer: 2 });
		if (operation === "commitHistory") layer.historyBuffer.push({ manual: true });
		const hold = holdWrites();
		const pending = layer[operation]();
		await hold.entered;
		canvas.scene = { id: "new-scene" };
		hold.release();
		await pending;
		assert.equal(rendered.length, 0, operation);
	}
});

test("explicit areas bypass sight geometry and share the existing single-step Undo history", async () => {
	assert.deepEqual(await api.revealArea({ shape: "rectangle", x: 10, y: 20, width: 30, height: 40 }), {
		status: "committed", sceneId: "scene", levelId: null, polygons: 1
	});
	assert.deepEqual(batches()[0].ops[0].vertices, [10, 20, 40, 20, 40, 60, 10, 60]);
	const vertices = [10, 10, 80, 10, 30, 30, 80, 80, 10, 80];
	const pending = api.revealArea({ shape: "polygon", vertices }); vertices[0] = 999;
	await pending;
	assert.equal(batches()[1].ops[0].vertices[0], 10);
	assert.equal(sweeps.length, 0); assert.equal(active(), 2);
	await layer._onUndoKey(); assert.equal(active(), 1);
});

test("area validation rejects degenerate, non-finite, intersecting and oversized shapes without writes", async () => {
	for (const area of [null, {}, { shape: "rectangle", x: 0, y: 0, width: -1, height: 2 },
		{ shape: "polygon", vertices: [0, 0, 10, 10, 0, 10, 10, 0] },
		{ shape: "polygon", vertices: [0, 0, 1, 1, 2, 2] },
		{ shape: "polygon", vertices: [0, 0, Infinity, 0, 0, 10] },
		{ shape: "polygon", vertices: Array(516).fill(1) }]) {
		await assert.rejects(api.revealArea(area), { code: "INVALID_INPUT" });
	}
	assert.equal(writes.length, 0);
	await api.revealArea({ shape: "polygon", vertices: [0, 0, 0, 10, 10, 10, 10, 0, 0, 0] });
	assert.equal(writes.length, 1);
});

test("a new batch is saved alone, under its own key, after the batches already saved", async () => {
	flags.set("history", { events: [[{ old: true }]], pointer: 1 });
	await api.revealFromPoint({ x: 20, y: 20 });
	await api.revealFromPoint({ x: 30, y: 30 });
	// Each write carries one batch and nothing of what was saved before
	for (const w of writes) {
		assert.deepEqual(Object.keys(w.changes.history), ["batches"]);
		assert.equal(Object.keys(w.changes.history.batches).length, 1);
	}
	assert.deepEqual(batches().map((b) => b.id.startsWith("e") ? b.id : "key"), ["e0", "key", "key"]);
	const keys = batches().slice(1).map((b) => b.id);
	assert.deepEqual(keys, keys.toSorted());
});

test("two clients saving from the same state both keep their batches", async () => {
	const { appendHistory } = await import("../src/module/history.js");
	// Both read the history before either write lands
	const stale = flags.get("history");
	scene.getFlag = (_scope, key) => (key === "history" ? stale : flags.get(key));
	await appendHistory(scene, "history", [{ first: true }]);
	await appendHistory(scene, "history", [{ second: true }]);
	scene.getFlag = (_scope, key) => flags.get(key);
	assert.equal(active(), 2);
	assert.deepEqual(batches().flatMap((b) => b.ops).map((op) => Object.keys(op)[0]).toSorted(), ["first", "second"]);
});

test("Undo steps an older record's pointer back once its keyed batches are gone", async () => {
	flags.set("history", { events: [[{ a: 1 }], [{ b: 2 }]], pointer: 2 });
	await api.revealFromPoint({ x: 20, y: 20 });
	await layer._onUndoKey();
	assert.deepEqual(flags.get("history").batches, {});
	assert.equal(active(), 2);
	await layer._onUndoKey();
	assert.equal(flags.get("history").pointer, 1);
	assert.deepEqual(batches().map((b) => b.ops), [[{ a: 1 }]]);
});

test("reset empties the history and Blank leaves one batch, in one write each", async () => {
	flags.set("history", { events: [[{ a: 1 }]], pointer: 1, batches: { b000000001x: [{ b: 2 }] } });
	await layer.resetMask();
	assert.equal(active(), 0);
	assert.equal(flags.get("history").batches, undefined);
	await layer.blankMask();
	assert.equal(writes.length, 2);
	assert.equal(active(), 1);
	assert.equal(batches()[0].ops[0].shape, layer.BRUSH_TYPES.BOX);
});

test("a level with no history of its own reads the pre-Levels record, and its first change moves it", async () => {
	scene.initialLevel = { id: "ground" };
	canvas.level = { id: "ground" };
	layer._activeLevelId = "ground";
	flags.set("history", { events: [[{ old: 1 }], [{ undone: 2 }]], pointer: 1 });
	assert.deepEqual(layer.activeHistory().map((b) => b.ops), [[{ old: 1 }]]);
	// Another level does not inherit it
	layer._activeLevelId = "upper";
	assert.equal(layer.activeHistory().length, 0);
	layer._activeLevelId = "ground";
	await api.revealFromPoint({ x: 20, y: 20 });
	assert.equal(flags.has("history"), false);
	assert.deepEqual(batches("levelHistory.ground").map((b) => b.ops[0]).slice(0, 1), [{ old: 1 }]);
	assert.equal(active("levelHistory.ground"), 2);
	assert.equal(writes.length, 1);
});

test("a change to another level's history, or only to history, does not draw the canvas again", () => {
	let draws = 0;
	canvas.draw = () => draws++;
	canvas.level = { id: "mine" };
	layer._activeLevelId = "mine";
	game.user.id = "me";
	const changed = (fog) => ({ flags: { "fog-brush": fog } });
	layer._updateScene(scene, changed({ levelHistory: { other: { batches: { k: [] } } } }), {}, "other-gm");
	assert.equal(draws, 0);
	assert.equal(rendered.length, 0);
	layer._updateScene(scene, changed({ levelHistory: { mine: { batches: { k: [] } } } }), {}, "other-gm");
	assert.equal(draws, 0);
	assert.equal(rendered.length, 1);
	layer._updateScene(scene, changed({ fogImageOverlayFilePath: "mist.webp" }), {}, "other-gm");
	assert.equal(draws, 1);
	// Your own change of a setting is drawn by whoever made it, not by the hook
	layer._updateScene(scene, changed({ fogImageOverlayFilePath: "rain.webp" }), {}, "me");
	assert.equal(draws, 1);
	assert.equal(onlyHistoryChanged({ history: _del, levelHistory: {} }), true);
	assert.equal(onlyHistoryChanged({ levelHistory: {}, gmColorAlpha: 50 }), false);
});

test("another GM switching the fog off or on, or changing only its colours and opacities, draws no canvas", () => {
	let draws = 0;
	canvas.draw = () => draws++;
	game.user.id = "me";
	const look = fogLook();
	const toolbars = [];
	globalThis.ui = { controls: { render: (options) => toolbars.push(options) } };
	const changed = (fog) => ({ flags: { "fog-brush": fog } });
	flags.set("visible", false);
	layer._updateScene(scene, changed({ visible: false }), {}, "other-gm");
	assert.equal(layer.visible, false);
	assert.equal(toolbars.length, 1, "the GM's toolbar loses its drawing tools");
	flags.set("visible", true);
	flags.set("gmColorAlpha", 25);
	flags.set("gmColorTint", "#336699");
	layer._updateScene(scene, changed({ visible: true, gmColorAlpha: 25, gmColorTint: "#336699" }), {}, "other-gm");
	assert.equal(layer.visible, true);
	assert.deepEqual(look(), { ...GM_LOOK, alpha: 0.25, tint: 0x336699, padding: [0.25, 0x336699] });
	flags.delete("gmColorAlpha");
	layer._updateScene(scene, changed({ "-=gmColorAlpha": null }), {}, "other-gm");
	assert.equal(look().alpha, 0.6);
	assert.equal(draws, 0);
	layer._updateScene(scene, changed({ blurredMap: true }), {}, "other-gm");
	assert.equal(draws, 1);
});

test("a colour the Scene holds that is not one gives way to the world's, so the fog still draws", () => {
	const look = fogLook();
	for (const bad of ["", "zzz", null]) {
		flags.set("gmColorTint", bad);
		layer.showFogAs();
		assert.equal(look().tint, GM_LOOK.tint, String(bad));
	}
	flags.set("gmColorTint", "#102030");
	layer.showFogAs();
	assert.equal(look().tint, 0x102030);
});

test("a history replaced by another GM (Reset, Blank) is drawn in full, not as new batches faded in", () => {
	const calls = [];
	layer.renderHistory = (options) => calls.push(options);
	game.user.id = "me";
	game.settings.get = (_scope, key) => ((key === "fadeDuration") ? 500 : {});
	const changed = (fog) => ({ flags: { "fog-brush": fog } });
	layer._updateScene(scene, changed({ history: { events: [[{}]], pointer: 1, batches: _del } }), {}, "other-gm");
	layer._updateScene(scene, changed({ history: { batches: { b1: [{}] } } }), {}, "other-gm");
	assert.deepEqual(calls, [{ fade: 0, full: true }, { fade: 500, full: false }]);
});

/** A pointer event at a canvas point, as the layer reads it. */
const at = (x, y, extras = {}) => ({ button: 0, getLocalPosition: () => ({ x, y }), ...extras });

function brushLayer() {
	layer.activeTool = "brush";
	layer.brushSize = 20;
	layer.ellipsePreview = {};
	layer.renderBrush = (data) => layer.historyBuffer.push(data);
}

test("a brush stroke saves a dab where it starts, one per step along the way and one where it ends", async () => {
	brushLayer();
	layer._onClickLeft(at(10, 10));
	assert.equal(layer.historyBuffer.length, 1);
	// Moves shorter than a step (half the brush size) wait
	layer._pointerMove(at(14, 10));
	layer._pointerMove(at(18, 10));
	assert.equal(layer.historyBuffer.length, 1);
	// 40 px is four steps of 10
	layer._pointerMove(at(50, 10));
	assert.deepEqual(layer.historyBuffer.map((op) => op.x), [10, 20, 30, 40, 50]);
	await layer._pointerUp(at(55, 10));
	assert.equal(active(), 1);
	assert.deepEqual(batches()[0].ops.map((op) => op.x), [10, 20, 30, 40, 50, 55]);
	assert.equal(layer.op, false);
});

test("a second click within core's double-click time is a click like any other for the brush", () => {
	brushLayer();
	assert.doesNotThrow(() => layer._onClickLeft2(at(30, 30)));
	assert.equal(layer.op, true);
	assert.equal(layer.historyBuffer.length, 1);
});

test("a stroke released off the map ends with the drop core reports, and only once", async () => {
	brushLayer();
	layer._onClickLeft(at(10, 10));
	layer._pointerMove(at(50, 10));
	// Released over the sidebar: no pointerup reaches the layer
	await layer._onDragLeftDrop(at(500, 10));
	assert.equal(layer.op, false);
	assert.equal(writes.length, 1);
	assert.equal(layer.historyBuffer.length, 0);
	await layer._onDragLeftDrop(at(500, 10));
	await layer._pointerUp(at(500, 10));
	assert.equal(writes.length, 1);
	// Moving over the map again paints nothing
	layer._pointerMove(at(60, 60));
	assert.equal(layer.historyBuffer.length, 0);
});

test("with the Scene's fog switched off, a press draws nothing and saves nothing", async () => {
	brushLayer();
	layer.visible = false;
	layer._onClickLeft(at(10, 10));
	assert.equal(layer.op, false);
	assert.equal(layer.historyBuffer.length, 0);
	await layer._pointerUp(at(10, 10));
	assert.equal(writes.length, 0);
});

test("a stroke that could not be saved is kept, the GM is told, and the next press saves it instead of drawing", async () => {
	const notices = [];
	globalThis.ui = { notifications: { error: (message) => notices.push(message) } };
	brushLayer();
	beforeWrite = async () => {
		throw new Error("Offline");
	};
	layer._onClickLeft(at(10, 10));
	await layer._pointerUp(at(10, 10));
	assert.deepEqual(notices, ["FOGBRUSH.saveFailed"]);
	const kept = layer.historyBuffer.length;
	assert.ok(kept > 0);
	assert.equal(layer.lock, false);
	beforeWrite = undefined;
	layer._onClickLeft(at(60, 60));
	assert.equal(layer.op, false);
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	assert.equal(layer.historyBuffer.length, 0);
	assert.equal(active(), 1);
	assert.equal(batches()[0].ops.length, kept);
	assert.ok(batches()[0].ops.every((op) => op.x === 10));
});

test("the layer takes the drawing tool the toolbar shows when core presses another in place of one it hid", () => {
	const changed = [];
	layer._changeTool = (name) => changed.push(name);
	layer.activeTool = "box";
	const fog = (tool) => ({ control: { name: "fogBrush" }, tool });
	layer.followToolbar(fog({ name: "brush" }));
	layer.followToolbar(fog({ name: "box" }));
	layer.followToolbar(fog({ name: "togglePalette2", toggle: true }));
	layer.followToolbar(fog({ name: "reset", button: true }));
	layer.followToolbar(fog(null));
	layer.followToolbar({ control: { name: "tokens" }, tool: { name: "select" } });
	assert.deepEqual(changed, ["brush"]);
});

test("the toolbar can change the tool before the layer is first activated and has made its previews", () => {
	globalThis.ui = { controls: { render() {} } };
	canvas.interface = { grid: { clearHighlightLayer() {} } };
	canvas.mousePosition = { x: 10, y: 10 };
	layer.activeTool = "box";
	layer.followToolbar({ control: { name: "fogBrush" }, tool: { name: "brush" } });
	assert.equal(layer.activeTool, "brush");
});

test("an operation is saved to the Scene it began on, whatever the canvas shows when it ends", async () => {
	brushLayer();
	layer._onClickLeft(at(10, 10));
	const other = { ...scene, id: "other", update: () => assert.fail("saved to the wrong Scene") };
	canvas.scene = other;
	await layer._pointerUp(at(10, 10));
	assert.equal(writes.length, 1);
	assert.equal(active(), 1);
});

test("the soft mask (Fog Picture, stone, earth, stars) is drawn before a frame only when the mask or the view changed, and follows a resize", () => {
	const saved = globalThis.PIXI;
	const renders = [];
	let tick;
	class Sprite {
		constructor(texture) {
			this.texture = texture;
			this.position = { set: (x, y) => Object.assign(this, { x, y }) };
		}

		destroy() {
			this.destroyed = true;
		}
	}
	class Container {
		children = [];

		transform = { setFromMatrix: (m) => (this.matrix = { ...m }) };

		addChild(child) {
			this.children.push(child);
			return child;
		}

		destroy() {
			this.destroyed = true;
		}
	}
	const Point = function () {
		this.x = 0;
		this.y = 0;
	};
	globalThis.PIXI = {
		...saved, Sprite, Container, Point, Texture: { WHITE: "white" },
		UPDATE_PRIORITY: { LOW: -25 },
		RenderTexture: { create: (o) => ({ ...o, destroy() {
			this.destroyed = true;
		} }) }
	};
	try {
		flags.set("blurEnable", true);
		const screen = { width: 800, height: 600 };
		canvas.app = {
			screen,
			ticker: { add: (fn, _context, priority) => (tick = { fn, priority }), remove() {} },
			renderer: { resolution: 1, render: (shape, options) => renders.push({ shape, options }) }
		};
		layer.worldTransform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
		layer.toGlobal = () => {};
		layer.maskSprite = { updateTransform() {} };
		layer.blur = "blur";
		const picture = { visible: true, texture: "picture", mask: layer.maskSprite };
		const stars = { visible: true, mask: layer.maskSprite };
		layer.fogImageOverlayLayer = picture;
		layer.stars = stars;
		layer._softenEdges();
		assert.ok((tick.priority > -25) && (tick.priority < -24), "drawn after core's pans (LOW + 1), before the frame (LOW)");
		assert.equal(picture.mask, layer.maskSprite, "until it is first drawn the picture keeps the fog's mask");

		tick.fn();
		const shape = renders[0]?.shape;
		const draws = () => renders.filter((r) => r.shape === shape).length;
		assert.equal(draws(), 1, "the first frame draws it");
		const first = picture.mask;
		assert.equal(first.texture, renders[0].options.renderTexture, "the picture is cut by the texture drawn");
		assert.deepEqual([first.texture.width, first.texture.height], [800, 600], "the size of the screen");
		assert.equal(shape.children[0].mask, layer.maskSprite, "drawn from the fog's shape, cut by its mask");
		assert.deepEqual(shape.children[0].filters, ["blur"], "and softened by the colour's own filter");
		assert.equal(picture.filters, undefined, "the picture itself is never filtered");
		assert.equal(stars.mask, first, "the stars are cut by the same soft mask");
		assert.equal(stars.filters, undefined, "and never filtered either");

		tick.fn();
		assert.equal(draws(), 1, "nothing changed: not drawn again");
		layer.composite({});
		tick.fn();
		assert.equal(draws(), 2, "the mask changed: drawn again");
		layer.worldTransform = { ...layer.worldTransform, tx: 50 };
		tick.fn();
		assert.equal(draws(), 3, "the view moved: drawn again");
		assert.equal(shape.matrix.tx, 50, "at the layer's place on the screen");

		screen.width = 1000;
		tick.fn();
		assert.equal(draws(), 4, "the window resized: drawn again");
		assert.equal(picture.mask.texture.width, 1000, "into a texture of the new size");
		assert.ok(first.destroyed && first.texture.destroyed, "the old sprite and texture are freed");
		assert.equal(stars.mask, picture.mask, "the stars follow to the new one");

		layer.visible = false;
		layer.composite({});
		tick.fn();
		assert.equal(draws(), 4, "fog switched off: not drawn");
		layer.visible = true;
		tick.fn();
		assert.equal(draws(), 5, "on again: drawn with the change made meanwhile");

		// No Fog Picture: the stars alone keep it drawn
		layer.fogImageOverlayLayer = { visible: false, texture: null };
		layer.composite({});
		tick.fn();
		assert.equal(draws(), 6, "drawn for the stars");
		layer.stars = null;
		layer.composite({});
		tick.fn();
		assert.equal(draws(), 6, "nothing sharp to cut: not drawn");
		// Clouds are softened by the colour's filter, so the soft mask leaves them be; stone and earth are sharp. (The
		// mask is handed out with each new texture, as a canvas draw or a resize makes one.)
		const clouds = { visible: true, mask: layer.maskSprite };
		layer.clouds = clouds;
		layer.texturePattern = "clouds";
		layer.composite({});
		tick.fn();
		assert.equal(draws(), 6, "clouds alone: not drawn for them");
		layer.fogImageOverlayLayer = picture;
		screen.width = 1100;
		tick.fn();
		assert.equal(clouds.mask, layer.maskSprite, "with the picture's made anew, the clouds keep the fog's own mask");
		for (const [pattern, width] of [["stone", 1200], ["earth", 1300]]) {
			layer.fogImageOverlayLayer = { visible: false, texture: null };
			layer.texturePattern = pattern;
			screen.width = width;
			tick.fn();
			assert.equal(clouds.mask?.texture, renders.at(-1).options.renderTexture, `${pattern} alone: cut by the soft mask`);
		}
		assert.equal(draws(), 9, "drawn for the picture, then for stone alone, then for earth alone");
	} finally {
		globalThis.PIXI = saved;
		layer.stars = layer.clouds = null;
		layer.texturePattern = "clouds";
	}
});

/**
 * The fog's look on this screen, after Player View or a token's control: opacity, tint, overlay opacity, and the
 * padding's opacity and tint.
 */
function fogLook() {
	layer.settings = {
		gmColorAlpha: 60, playerFogAlpha: 100, gmColorTint: 0x000000, playerColorTint: 0x111111,
		fogImageOverlayGMAlpha: 30, fogImageOverlayPlayerAlpha: 100, blurredMapDim: 40
	};
	layer.fogColorLayer = {};
	layer.fogImageOverlayLayer = {};
	layer.paddingFog = {};
	layer.visible = true;
	return () => ({
		alpha: layer.fogColorLayer.alpha, tint: layer.fogColorLayer.tint, overlay: layer.fogImageOverlayLayer.alpha,
		padding: [layer.paddingFog.alpha, layer.paddingFog.tint]
	});
}
const GM_LOOK = { alpha: 0.6, tint: 0x000000, overlay: 0.3, padding: [0.6, 0x000000] };
const PLAYER_LOOK = { alpha: 1, tint: 0x111111, overlay: 1, padding: [1, 0x111111] };

test("a GM's padding is fogged in the GM's look, a player's in theirs, and the Blurred Map leaves it undarkened", () => {
	const look = fogLook();
	layer.showFogAs();
	assert.deepEqual(look().padding, GM_LOOK.padding);
	game.user.isGM = false;
	layer.showFogAs();
	assert.deepEqual(look().padding, PLAYER_LOOK.padding);
	game.user.isGM = true;
	// With the Blurred Map the colour over the map is darkened to 40%; the padding has no map under it
	layer.blurredMap = {};
	layer.showFogAs();
	assert.equal(layer.blurredMap.alpha, 0.6);
	assert.ok(Math.abs(look().alpha - 0.24) < 1e-9, `colour ${look().alpha}`);
	assert.deepEqual(look().padding, [0.6, 0x000000]);
	// No padding (a Scene without any): nothing to set
	layer.paddingFog = null;
	assert.doesNotThrow(() => layer.showFogAs());
});

test("clouds take the fog's look for who is looking, a size from the grid, the canvas's origin, and drift if asked", () => {
	// The layer's sprites set up for showFogAs
	fogLook();
	Object.assign(layer.settings, { cloudsColor: 0x343a4a, cloudsStrength: 50, cloudsSize: 50, cloudsDrift: 0 });
	// A TilingSprite as far as the layer uses it: its tile scale and position are PIXI points
	const sprite = (x) => ({
		x,
		y: x,
		tileScale: {
			set(v) {
				this.x = this.y = v;
			}
		},
		tilePosition: {
			set(a, b) {
				this.at = [a, b];
			}
		}
	});
	// The map's clouds from the map's corner (0, 0 here); the padding's bands, one from the padded canvas's (-25, -25)
	layer.clouds = sprite(0);
	layer.paddingClouds = { children: [sprite(-25)] };
	const band = layer.paddingClouds.children[0];
	// Space: a nebula (the clouds' billows) in a second colour too, and its stars (laid once, when drawn); it drifts as
	// clouds do
	layer.texturePattern = "space";
	flags.set("cloudsColor2", "#00c000");
	layer.clouds2 = sprite(0);
	layer.paddingClouds2 = { children: [sprite(-25)] };
	const band2 = layer.paddingClouds2.children[0];
	layer.stars = {};
	layer.paddingStars = {};
	const added = [];
	canvas.dimensions.size = 100;
	const remove = (fn) => added.includes(fn) && added.splice(added.indexOf(fn), 1);
	canvas.app = { ticker: { deltaMS: 1000, add: (fn) => added.push(fn), remove } };
	const clouds = () => ({
		alpha: [layer.clouds.alpha, layer.paddingClouds.alpha], tint: [layer.clouds.tint, band.tint],
		scale: [layer.clouds.tileScale.x, band.tileScale.x], at: [layer.clouds.tilePosition.at, band.tilePosition.at]
	});
	layer.showFogAs();
	// Half strength at the GM's 60%; the largest billows three grid spaces (300 px) wide, eight to the 512 px texture
	assert.deepEqual(clouds(), {
		alpha: [0.3, 0.3], tint: [0x343a4a, 0x343a4a], scale: [4.6875, 4.6875], at: [[0, 0], [25, 25]]
	});
	assert.equal(added.length, 0, "still: nothing on the ticker");
	const second = () => ({
		alpha: [layer.clouds2.alpha, layer.paddingClouds2.alpha], tint: [layer.clouds2.tint, band2.tint],
		scale: [layer.clouds2.tileScale.x, band2.tileScale.x],
		at: [layer.clouds2.tilePosition.at, band2.tilePosition.at]
	});
	const stars = () => [layer.stars.alpha, layer.paddingStars.alpha];
	assert.deepEqual(second(), {
		alpha: [0.3, 0.3], tint: [0x00c000, 0x00c000], scale: [4.6875, 4.6875], at: [[0, 0], [25, 25]]
	}, "the second colour's clouds: their own colour, the first's strength, size and origin");
	assert.deepEqual(stars(), [0.6, 0.6], "the stars at the fog's opacity");
	layer.setPlayerView(true);
	assert.deepEqual(clouds().alpha, [0.5, 0.5]);
	assert.deepEqual(stars(), [1, 1]);
	layer.setPlayerView(false);
	// Drift 100: half a grid space a second, mostly east; both move together, once on the ticker
	flags.set("cloudsDrift", 100);
	layer.showFogAs();
	layer.showFogAs();
	assert.equal(added.length, 1);
	added[0]();
	const [[mx, my], [px, py]] = clouds().at;
	assert.ok(Math.abs(mx - 47) < 1e-9 && Math.abs(my - 17) < 1e-9, `drifted to ${mx}, ${my}`);
	assert.ok(Math.abs(px - mx - 25) < 1e-9 && Math.abs(py - my - 25) < 1e-9, "the padding's clouds move with the map's");
	assert.deepEqual(second().at, clouds().at, "the second colour's with the first's");
	flags.set("cloudsDrift", 0);
	layer.showFogAs();
	assert.equal(added.length, 0, "still again: off the ticker");
	// Their colour, strength, size and drift are shown without a canvas draw; switching them on or off is not
	assert.equal(layer.showSettingsChange(["cloudsColor", "cloudsStrength", "cloudsSize", "cloudsDrift"]), true);
	assert.equal(layer.showSettingsChange(["clouds"]), false);
	assert.equal(layer.showSettingsChange(["cloudsColor2"]), false, "a second colour on or off draws the canvas again");
	// No second colour: its clouds are left alone (the canvas draws none)
	flags.set("cloudsColor2", "");
	layer.clouds2 = layer.paddingClouds2 = layer.stars = layer.paddingStars = null;
	assert.doesNotThrow(() => layer.showFogAs());
	// Stone and earth: at Drift 100 still, laid from the canvas's origin, not where the clouds had drifted to; stone
	// at half the clouds' size; the pattern is drawn afresh, so a change to it is no change in place
	flags.set("cloudsDrift", 100);
	for (const [pattern, scale] of [["stone", 2.34375], ["earth", 4.6875]]) {
		layer.texturePattern = pattern;
		layer.showFogAs();
		assert.equal(added.length, 0, `${pattern}: nothing on the ticker`);
		assert.deepEqual(clouds(), {
			alpha: [0.3, 0.3], tint: [0x343a4a, 0x343a4a], scale: [scale, scale], at: [[0, 0], [25, 25]]
		}, pattern);
	}
	assert.equal(layer.showSettingsChange(["cloudsPattern"]), false);
	layer.texturePattern = "clouds";
	layer.showFogAs();
	assert.equal(added.length, 1, "clouds again: drifting");
	assert.deepEqual(clouds().at, [[mx, my], [px, py]], "from where they had drifted to");
	flags.set("cloudsDrift", 0);
	layer.showFogAs();
});

test("Player View shows a GM the fog as players see it, and switching it off brings the GM's look back", () => {
	const look = fogLook();
	layer.showFogAs();
	assert.deepEqual(look(), GM_LOOK);
	layer.setPlayerView(true);
	assert.deepEqual(look(), PLAYER_LOOK);
	// A canvas draw shows the fog as this user does: still the player's look
	layer.showFogAs();
	assert.deepEqual(look(), PLAYER_LOOK);
	layer.setPlayerView(false);
	assert.deepEqual(look(), GM_LOOK);
	// Before the layer's sprites exist it only remembers the choice
	layer.fogColorLayer = undefined;
	layer.setPlayerView(true);
	assert.equal(layer.playerView, true);
});

test("Preview Player Vision follows every token controlled, and letting go keeps the player's look in Player View", () => {
	const look = fogLook();
	let preview = true;
	game.settings.get = (_scope, key) => (key === "previewPlayerVision") && preview;
	const hero = { actor: { hasPlayerOwner: true } };
	const ally = { actor: { hasPlayerOwner: true } };
	const monster = { actor: { hasPlayerOwner: false } };
	// Core calls the hook for each token controlled or let go, with the controlled set already changed
	const control = (...tokens) => {
		canvas.tokens = { controlled: tokens };
		controlToken();
	};
	control(hero);
	assert.deepEqual(look(), PLAYER_LOOK);
	control(hero, ally);
	control(hero);
	assert.deepEqual(look(), PLAYER_LOOK, "one hero let go, another still controlled");
	control(hero, monster);
	assert.deepEqual(look(), PLAYER_LOOK, "a box-select ending on a monster");
	control(monster);
	assert.deepEqual(look(), GM_LOOK);
	control();
	assert.deepEqual(look(), GM_LOOK);
	// The setting switched off while a hero is controlled: letting it go brings the GM's look back
	control(hero);
	preview = false;
	control();
	assert.deepEqual(look(), GM_LOOK);
	preview = true;
	layer.setPlayerView(true);
	control(hero);
	control();
	assert.deepEqual(look(), PLAYER_LOOK);
	// A token no player owns, controlled in Player View, keeps the player's look too
	control(monster);
	assert.deepEqual(look(), PLAYER_LOOK);
});

/** A token as Player Tokens Over the Fog reads it: its owner, its image's visibility, its border's, its nameplate's. */
function overFogToken(name, { player = true, shown = true, border = false, plate = true } = {}) {
	return {
		actor: { hasPlayerOwner: player },
		mesh: { name: `${name} image`, visible: shown },
		border: { name: `${name} border`, visible: border },
		nameplate: { name: `${name} name`, visible: plate }
	};
}

test("Player Tokens Over the Fog cuts out each shown player token's image, border and name, and nothing else", () => {
	const shapes = playerTokenShapes([
		overFogToken("hero"),
		overFogToken("selected hero", { border: true }),
		overFogToken("monster", { player: false, border: true }),
		overFogToken("hidden hero", { shown: false, border: true }),
		overFogToken("quiet hero", { plate: false }),
		{ actor: null, mesh: { visible: true } }
	]);
	assert.deepEqual(shapes.map((x) => x.name), [
		"hero image", "hero name", "selected hero image", "selected hero border", "selected hero name", "quiet hero image"
	]);
	assert.deepEqual(playerTokenShapes(), []);
});

/** A token as the movement rulers' source reads it: its id, owner, whether a drag preview, its ruler shown or not. */
function rulerToken(id, { player = true, preview = false, shown = true, ruler = true } = {}) {
	return {
		document: { id }, actor: { hasPlayerOwner: player }, isPreview: preview,
		ruler: ruler ? { visible: shown } : null
	};
}

test("the players' movement rulers go over the fog: their grid highlights, and the paths only while every ruler shown is a player's", () => {
	const named = (name) => ({ name });
	const grid = {
		highlightLayers: {
			"TokenRuler.hero": named("hero highlight"),
			"TokenRuler.hero.preview": named("hero preview highlight"),
			"TokenRuler.ally": named("ally highlight"),
			"TokenRuler.quiet": named("quiet highlight")
		}
	};
	const layer = (placeables, previews = []) => ({
		placeables, preview: { children: previews }, _rulerPaths: { children: [named("path 1"), named("path 2")] }
	});
	const hero = rulerToken("hero");
	const heroPreview = rulerToken("hero", { preview: true });
	const quiet = rulerToken("quiet", { shown: false });
	const noRuler = rulerToken("plain", { ruler: false });
	const names = (shapes) => shapes.map((x) => x.name);
	assert.deepEqual(names(playerRulerShapes(layer([hero, quiet, noRuler], [heroPreview]), grid)),
		["hero highlight", "hero preview highlight", "path 1", "path 2"]);
	// A friendly token no player owns shows its ruler too: the paths, whose token core does not say, stay under
	const ally = rulerToken("ally", { player: false });
	assert.deepEqual(names(playerRulerShapes(layer([hero, ally], [heroPreview]), grid)),
		["hero highlight", "hero preview highlight"]);
	assert.deepEqual(names(playerRulerShapes(layer([ally]), grid)), []);
	// No ruler shown, a gridless Scene (no highlight layers), nothing to read
	assert.deepEqual(names(playerRulerShapes(layer([quiet, noRuler]), grid)), []);
	assert.deepEqual(names(playerRulerShapes(layer([hero]), {})), ["path 1", "path 2"]);
	assert.deepEqual(playerRulerShapes(), []);
});

test("a player's token being moved has its drag ghost drawn over the fog, under its ruler; no one else's", () => {
	const ghost = { ...overFogToken("hero ghost"), document: { id: "hero" }, isPreview: true, ruler: { visible: true } };
	const monsterGhost = { ...overFogToken("monster ghost", { player: false }), document: { id: "monster" },
		isPreview: true, ruler: { visible: false } };
	const tokens = { placeables: [], preview: { children: [ghost, monsterGhost] }, _rulerPaths: { children: [{ name: "path" }] } };
	const grid = { highlightLayers: { "TokenRuler.hero.preview": { name: "hero preview highlight" } } };
	assert.deepEqual(playerMovementShapes(tokens, grid).map((x) => x.name),
		["hero ghost image", "hero ghost name", "hero preview highlight", "path"]);
	assert.deepEqual(playerMovementShapes(), []);
});

test("what is drawn over the fog comes after the cuts, as it is, with no filters, and needs no cut of its own", () => {
	const seen = [];
	const shape = (name, blendMode = PIXI.BLEND_MODES.NORMAL) => ({
		name, visible: true, renderable: true, worldAlpha: 1, blendMode, filters: ["glow"],
		render() {
			seen.push(`${name} blend ${this.blendMode} filters ${this.filters}`);
		}
	});
	const path = shape("path");
	// A blend mode of its own (PIXI's ADD is 1), kept
	const ADD = 1;
	const highlight = shape("highlight", ADD);
	const rulers = { shapes: () => [path, highlight], over: true };
	let tokens = [];
	const cuts = new OverFog(rulers, () => tokens);
	assert.equal(cuts.collect(), false);
	cuts.render({});
	const { NORMAL, ERASE } = PIXI.BLEND_MODES;
	assert.deepEqual(seen, [`path blend ${NORMAL} filters null`, `highlight blend ${ADD} filters null`]);
	assert.deepEqual(path.filters, ["glow"]);
	seen.length = 0;
	tokens = [shape("hero")];
	assert.equal(cuts.collect(), true);
	cuts.render({});
	assert.deepEqual(seen, [`hero blend ${ERASE} filters null`, `path blend ${NORMAL} filters null`,
		`highlight blend ${ADD} filters null`]);
	assert.equal(highlight.blendMode, ADD);
});

test("the cut-outs draw each shape with ERASE blending and no filters, then put it back", () => {
	const seen = [];
	const shape = (name, more = {}) => ({
		name, visible: true, renderable: true, worldAlpha: 1, blendMode: 0, filters: ["glow"],
		render() {
			seen.push({ name, blendMode: this.blendMode, filters: this.filters });
		},
		...more
	});
	const shown = shape("shown");
	const shapes = [shown, shape("invisible", { visible: false }), shape("faded", { worldAlpha: 0 }),
		shape("culled", { renderable: false }), shape("gone", { destroyed: true })];
	const cuts = new OverFog(() => shapes);
	// Nothing is drawn until a frame has asked what to cut
	cuts.render({});
	assert.deepEqual(seen, []);
	assert.equal(cuts.collect(), true);
	cuts.render({});
	assert.deepEqual(seen, [{ name: "shown", blendMode: PIXI.BLEND_MODES.ERASE, filters: null }]);
	assert.equal(shown.blendMode, 0);
	assert.deepEqual(shown.filters, ["glow"]);
});

test("the cut-outs ask every source at each frame, and say when a frame has nothing to cut", () => {
	const shape = (name) => ({ name, visible: true, renderable: true, worldAlpha: 1 });
	const names = (cuts) => cuts.current.flatMap(({ shapes }) => shapes.map((x) => x.name));
	let tiles = [];
	const cuts = new OverFog(() => tiles, () => [shape("hero")]);
	assert.equal(cuts.collect(), true);
	assert.deepEqual(names(cuts), ["hero"]);
	tiles = [shape("bridge")];
	assert.equal(cuts.collect(), true);
	assert.deepEqual(names(cuts), ["bridge", "hero"]);
	assert.deepEqual(cuts.shapes().map((x) => x.name), ["bridge", "hero"]);
	const none = new OverFog(() => [], () => [{ ...shape("hidden"), visible: false }]);
	assert.equal(none.collect(), false);
	assert.deepEqual(names(none), []);
});

test("under token vision a source with a sight filter is drawn as it is through it, the filter erasing; else it erases", () => {
	const log = [];
	const renderer = {
		batch: { flush: () => log.push("flush") },
		filter: {
			push: (target, filters) => log.push(`push ${filters.map((f) => f.name).join()} blend ${filters[0].blendMode}`),
			pop: () => log.push("pop")
		}
	};
	const shape = (name, blendMode = PIXI.BLEND_MODES.NORMAL) => ({
		name, visible: true, renderable: true, worldAlpha: 1, blendMode, filters: null,
		render() {
			log.push(`${name} blend ${this.blendMode}`);
		}
	});
	const sight = { name: "sight", enabled: true, blendMode: PIXI.BLEND_MODES.NORMAL };
	const bridge = shape("bridge");
	const cuts = new OverFog({ shapes: () => [bridge], sight }, { shapes: () => [shape("hero")] });
	assert.equal(sight.blendMode, PIXI.BLEND_MODES.ERASE);
	cuts.collect();
	cuts.render(renderer);
	const { NORMAL, ERASE } = PIXI.BLEND_MODES;
	assert.deepEqual(log, ["flush", `push sight blend ${ERASE}`, `bridge blend ${NORMAL}`, "flush", "pop", `hero blend ${ERASE}`]);
	assert.equal(bridge.blendMode, NORMAL);
	// Core switches the filter off while it does not limit what the user sees: then the Tile erases as a token does
	log.length = 0;
	sight.enabled = false;
	cuts.render(renderer);
	assert.deepEqual(log, [`bridge blend ${ERASE}`, `hero blend ${ERASE}`]);
});

test("Show Over the Fog cuts out each Tile marked so, its sheet's preview included, and nothing else", () => {
	const mesh = (name, flags, more = {}) => ({ name, object: { document: { flags }, ...more } });
	const shapes = tileShapes([
		mesh("bridge", { "fog-brush": { overFog: true } }),
		mesh("floor", {}),
		mesh("unticked", { "fog-brush": { overFog: false } }),
		mesh("bridge preview", { "fog-brush": { overFog: true } }, { isPreview: true }),
		mesh("odd value", { "fog-brush": { overFog: "yes" } }),
		{ name: "no tile", object: null }
	]);
	assert.deepEqual(shapes.map((x) => x.name), ["bridge", "bridge preview"]);
	assert.deepEqual(tileShapes(), []);
	assert.equal(TILE_OVER_FOG, "flags.fog-brush.overFog");
});

test("a world on Z-Index Under Tokens moves to Above Tokens with Player Tokens Over the Fog on, once, by the active GM", async () => {
	const stored = { zIndex: 190, dataVersion: 1, config: { gmColorAlpha: 60 } };
	const sets = [];
	game.settings = {
		get: (_scope, key) => stored[key],
		set: async (_scope, key, value) => {
			sets.push(key);
			stored[key] = value;
		}
	};
	let designated = false;
	game.user.isDesignated = () => designated;
	await migrateSettings();
	assert.deepEqual(sets, [], "only the GM client designated for it migrates");
	designated = true;
	await migrateSettings();
	assert.equal(stored.zIndex, 220);
	assert.deepEqual(stored.config, { gmColorAlpha: 60, playerTokensOverFog: true });
	await migrateSettings();
	assert.deepEqual(sets, ["config", "zIndex"], "a second run changes nothing");
});

test("the settings are brought up to date by one active GM who may write world settings, never an Assistant kept from them", async () => {
	const stored = { zIndex: 190, dataVersion: 0, config: { gmColorAlpha: 60 } };
	const sets = [];
	game.settings = {
		get: (_scope, key) => stored[key],
		set: async (_scope, key, value) => {
			sets.push(key);
			stored[key] = value;
		}
	};
	game.scenes = { filter: () => [], documentClass: { updateDocuments: async () => [] } };
	const assistant = { active: true, isGM: true, can: (permission) => permission !== "SETTINGS_MODIFY" };
	const away = { active: false, isGM: true, can: () => true };
	const player = { active: true, isGM: false, can: () => true };
	let condition = null;
	game.user.isDesignated = (asked) => {
		condition = asked;
		return [assistant, away, player].some(asked);
	};
	await migrateSettings();
	assert.deepEqual(sets, [], "an Assistant kept from the settings, a GM not connected, a player: none writes");
	assert.equal(condition({ active: true, isGM: true, can: (permission) => permission === "SETTINGS_MODIFY" }), true,
		"a connected GM who may write world settings does");
});

test("a migration whose Player Tokens write fails leaves Z-Index to mark it, and is done again next time", async () => {
	const stored = { zIndex: 190, dataVersion: 1, config: { gmColorAlpha: 60 } };
	let offline = true;
	game.settings = {
		get: (_scope, key) => stored[key],
		set: async (_scope, key, value) => {
			if (offline) throw new Error("Offline");
			stored[key] = value;
		}
	};
	game.user.isDesignated = () => true;
	await assert.rejects(migrateSettings());
	assert.equal(stored.zIndex, 190);
	offline = false;
	await migrateSettings();
	assert.equal(stored.zIndex, 220);
	assert.equal(stored.config.playerTokensOverFog, true);
});

/** Settings and Scenes for the Fog Picture's migration: every write recorded, Scene writes failing while offline. */
function pictureWorld(config, sceneFlags) {
	const stored = { zIndex: 1120, dataVersion: 0, config };
	const writes = [];
	const world = { stored, writes, offline: false };
	game.settings = {
		get: (_scope, key) => stored[key],
		set: async (_scope, key, value) => {
			writes.push(key);
			stored[key] = value;
		}
	};
	const scenes = sceneFlags.map((flags, i) => ({ id: `scene${i}`, flags: flags ? { "fog-brush": flags } : {} }));
	game.scenes = {
		filter: (fn) => scenes.filter(fn),
		documentClass: {
			updateDocuments: async (updates) => {
				if (world.offline) throw new Error("Offline");
				writes.push(...updates.map((u) => JSON.stringify(u)));
			}
		}
	};
	game.user.isDesignated = () => true;
	return world;
}

test("Use a Fog Picture is ticked, once, on each Scene with a picture of its own and on the world's defaults with one", async () => {
	const log = console.log;
	console.log = () => {};
	try {
		const { stored, writes } = pictureWorld({ gmColorAlpha: 60, fogPicture: false, fogImageOverlayFilePath: "mist.webp" }, [
			{ fogImageOverlayFilePath: "rain.webp" },
			{ fogImageOverlayFilePath: "" },
			null,
			{ fogImageOverlayFilePath: "snow.webp", fogPicture: false },
			{ gmColorAlpha: 30 }
		]);
		await migrateSettings();
		assert.deepEqual(writes, [
			JSON.stringify({ _id: "scene0", "flags.fog-brush.fogPicture": true }), "config", "dataVersion"
		], "the Scene with a picture and no box of its own, in one batch; then the world's; the version last");
		assert.deepEqual(stored.config, { gmColorAlpha: 60, fogPicture: true, fogImageOverlayFilePath: "mist.webp" });
		assert.equal(stored.dataVersion, 1);
		await migrateSettings();
		assert.equal(writes.length, 3, "a second run changes nothing");
	} finally {
		console.log = log;
	}
});

test("a world without a picture only records its version; a failed Scene write leaves the version to be tried again", async () => {
	const log = console.log;
	console.log = () => {};
	try {
		const bare = pictureWorld({ gmColorAlpha: 60, fogPicture: false, fogImageOverlayFilePath: "" }, [null]);
		await migrateSettings();
		assert.deepEqual(bare.writes, ["dataVersion"]);
		const world = pictureWorld({ gmColorAlpha: 60, fogPicture: false, fogImageOverlayFilePath: "" }, [
			{ fogImageOverlayFilePath: "rain.webp" }
		]);
		world.offline = true;
		await assert.rejects(migrateSettings());
		assert.equal(world.stored.dataVersion, 0);
		world.offline = false;
		await migrateSettings();
		assert.equal(world.stored.dataVersion, 1);
		assert.equal(world.writes[0], JSON.stringify({ _id: "scene0", "flags.fog-brush.fogPicture": true }));
	} finally {
		console.log = log;
	}
});

/**
 * A page's canvas as far as clouds.js draws a texture on it, and PIXI's texture from it: enough for the layer to make
 * the Scene's textures and measure what they cover. Undone by the function returned.
 */
function textureStubs() {
	const saved = { PIXI: globalThis.PIXI, document: globalThis.document };
	globalThis.PIXI = {
		...saved.PIXI, WRAP_MODES: { REPEAT: 2 }, Texture: { from: () => ({ baseTexture: {}, destroy() {} }) }
	};
	globalThis.document = { createElement: () => ({ getContext: () => ({
		createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {}
	}) }) };
	return () => Object.assign(globalThis, saved);
}

/** The layer's settings for Match the Background: a GM at 60% in dark brown, players opaque in near black. */
function backgroundSettings(more = {}) {
	layer.settings = {
		matchBackground: true, gmColorAlpha: 60, playerFogAlpha: 100, gmColorTint: "#402010", playerColorTint: "#0c0e16",
		clouds: false, cloudsPattern: "clouds", cloudsColor: "#343a4a", cloudsColor2: null, cloudsStrength: 100, ...more
	};
}

/** Two colours mixed, k of the second. */
const mix = (a, b, k) => [16, 8, 0].reduce((out, shift) => {
	const [x, y] = [(a >> shift) & 0xff, (b >> shift) & 0xff];
	return out | (Math.round((x * (1 - k)) + (y * k)) << shift);
}, 0);

/** Core's colour beyond the canvas in these tests: Foundry's default Background Color, in daylight. */
const CORE = 0x999999;
const DAYLIGHT = 0xffffff;

test("Match the Background: the margin's colour as this user sees it, or core's with the box or the fog off", () => {
	backgroundSettings();
	// The fog over core's colour, as the margin shows it
	assert.equal(layer.backgroundColor(CORE), mix(CORE, 0x402010, 0.6), "a GM: the GM's fog at 60% over core's colour");
	game.user.isGM = false;
	assert.equal(layer.backgroundColor(CORE), 0x0c0e16, "a player: the players' opaque fog, its colour itself");
	game.user.isGM = true;
	layer.playerView = true;
	assert.equal(layer.backgroundColor(CORE), 0x0c0e16, "a GM in Player View: the players'");
	layer.playerView = false;
	layer.settings.gmColorAlpha = 0;
	assert.equal(layer.backgroundColor(CORE), CORE, "a GM who sees no fog: core's colour");
	layer.settings.gmColorAlpha = 60;
	// Off, or the fog off for the Scene: core's own
	layer.settings.matchBackground = false;
	assert.equal(layer.backgroundColor(CORE), null, "the box off");
	layer.settings.matchBackground = true;
	flags.set("visible", false);
	assert.equal(layer.backgroundColor(CORE), null, "the fog off for the Scene");
	flags.set("visible", true);
	// A Scene's own box wins over the world's
	flags.set("matchBackground", false);
	assert.equal(layer.backgroundColor(CORE), null, "the Scene's box off");
});

test("Match the Background: the margin's ground, the one colour the fog drawn over it leaves as it is", async () => {
	backgroundSettings();
	assert.equal(layer.marginColor(), 0x402010, "a GM: the GM's fog colour itself, though the fog is at 60%");
	game.user.isGM = false;
	assert.equal(layer.marginColor(), 0x0c0e16, "a player: the players' fog colour");
	game.user.isGM = true;
	layer.playerView = true;
	assert.equal(layer.marginColor(), 0x0c0e16, "a GM in Player View: the players'");
	layer.playerView = false;
	layer.settings.gmColorAlpha = 0;
	assert.equal(layer.marginColor(), null, "a GM who sees no fog: core's own ground");
	layer.settings.gmColorAlpha = 60;
	layer.settings.matchBackground = false;
	assert.equal(layer.marginColor(), null, "the box off: core's own ground");
	layer.settings.matchBackground = true;
	flags.set("visible", false);
	assert.equal(layer.marginColor(), null, "the fog off for the Scene");
	flags.set("visible", true);
	// A texture over see-through fog: drawn over the ground, the fog and its clouds give the ground again
	const restore = textureStubs();
	try {
		const { cloudSeed, patternTexture, textureCover } = await import("../src/module/clouds.js");
		const clouds = textureCover(patternTexture("clouds", cloudSeed("scene")));
		layer.settings.clouds = true;
		const ground = layer.marginColor();
		assert.notEqual(ground, 0x402010, "the clouds' colour mixed in");
		sameColour(mix(mix(ground, 0x402010, 0.6), 0x343a4a, 0.6 * clouds), ground,
			"the fog at 60% and its clouds over the ground give the ground");
		sameColour(layer.backgroundColor(ground), ground, "so beyond the canvas, the fog over the ground, is the ground");
	} finally {
		restore();
	}
	// The Blurred Map over a margin the tools reach: the copy (the Level's colour) and the fog at Darken over the ground
	const saved = { level: canvas.level, map: layer.blurredMap };
	canvas.level = { background: { color: 0x777777 } };
	try {
		Object.assign(layer.settings, { clouds: false, blurredMapDim: 40 });
		layer.blurredMap = {};
		flags.set("removableMargin", true);
		const ground = layer.marginColor();
		sameColour(mix(mix(ground, 0x777777, 0.6), 0x402010, 0.24), ground,
			"the copy at 60% and the fog at 60% times Darken over the ground give the ground");
	} finally {
		flags.delete("removableMargin");
		canvas.level = saved.level;
		layer.blurredMap = saved.map;
	}
});

test("Match the Background's ground, in core's primary group, is let go at a tear-down, even after core destroyed it", async () => {
	const base = foundry.canvas.layers.InteractionLayer.prototype;
	base._tearDown = async () => {};
	canvas.app = { ticker: { remove() {} } };
	layer.maskTexture = null;
	const tearDown = () => Object.getPrototypeOf(FogBrushLayer.prototype)._tearDown.call(layer, {});
	try {
		const removed = [];
		const ground = {
			destroyed: false, parent: { removeChild: (child) => removed.push(child) },
			destroy() {
				this.destroyed = true;
			}
		};
		layer.marginGround = ground;
		await tearDown();
		assert.deepEqual({ removed, destroyed: ground.destroyed, kept: layer.marginGround },
			{ removed: [ground], destroyed: true, kept: null }, "taken out of core's group and destroyed");
		// Core's group torn down first has destroyed it already: destroyed twice, PIXI would throw
		layer.marginGround = {
			destroyed: true, parent: null,
			destroy() {
				throw new Error("destroyed twice");
			}
		};
		await tearDown();
		assert.equal(layer.marginGround, null);
	} finally {
		delete base._tearDown;
		delete canvas.app;
	}
});

test("Match the Background: a texture's colour mixed in as much as the Scene's own texture covers", async () => {
	const restore = textureStubs();
	try {
		const { cloudSeed, patternTexture, starTexture, textureCover } = await import("../src/module/clouds.js");
		const cover = (pattern, seed) => textureCover(patternTexture(pattern, cloudSeed(seed)));
		game.user.isGM = false;
		backgroundSettings({ clouds: true });
		const clouds = cover("clouds", "scene");
		assert.ok((clouds > 0.2) && (clouds < 0.5), `the Scene's clouds cover ${clouds}`);
		// Opaque fog, the clouds over it at their cover: that much of the cloud colour
		assert.equal(layer.backgroundColor(CORE), mix(0x0c0e16, 0x343a4a, clouds));
		layer.settings.cloudsStrength = 50;
		assert.equal(layer.backgroundColor(CORE), mix(0x0c0e16, 0x343a4a, clouds / 2), "half strength, half as much");
		// Stone: its own texture; a second colour is Space's only
		Object.assign(layer.settings, { cloudsStrength: 100, cloudsPattern: "stone", cloudsColor2: "#ff0000" });
		assert.equal(layer.backgroundColor(CORE), mix(0x0c0e16, 0x343a4a, cover("stone", "scene")),
			"stone, no second colour");
		// Space: the second nebula over the first, then the stars in white
		layer.settings.cloudsPattern = "space";
		const second = cover("space", "scene:2");
		const stars = textureCover(starTexture(cloudSeed("scene:stars")));
		assert.ok((stars > 0) && (stars < 0.02), `the stars cover ${stars}`);
		const first = mix(0x0c0e16, 0x343a4a, clouds);
		assert.equal(layer.backgroundColor(CORE), mix(mix(first, 0xff0000, second), 0xffffff, stars), "Space");
		// A pattern the Scene's flags name that is none: clouds
		flags.set("cloudsPattern", "lava");
		assert.equal(layer.backgroundColor(CORE), mix(0x0c0e16, 0x343a4a, clouds));
		// A GM's see-through fog and its clouds over core's colour
		game.user.isGM = true;
		flags.delete("cloudsPattern");
		layer.settings.cloudsPattern = "clouds";
		assert.equal(layer.backgroundColor(CORE), mix(mix(CORE, 0x402010, 0.6), 0x343a4a, 0.6 * clouds));
	} finally {
		restore();
	}
});

test("Match the Background: the margin's ground and beyond the canvas, set after core's colours and each look change", async () => {
	// The fog's sprites, as showFogAs sets them, with Match the Background's settings
	fogLook();
	backgroundSettings({ fogImageOverlayGMAlpha: 30, fogImageOverlayPlayerAlpha: 100, blurredMapDim: 40 });
	const renderer = { background: { color: 0x123456 } };
	canvas.app = { renderer, ticker: { add() {}, remove() {} } };
	try {
		// Before core has worked the Scene's colours out: left alone
		canvas.environment = { colors: {} };
		layer.surround = { destroyed: false, visible: false, tint: 0xffffff };
		layer.marginGround = { destroyed: false, visible: false, tint: 0xffffff };
		layer.showBackground();
		assert.equal(renderer.background.color, 0x123456);
		// Core's colour beyond the canvas: the Scene's colour lit as the Scene is (daylight here)
		const colors = canvas.environment.colors;
		Object.assign(colors, {
			sceneBackground: { multiply: (light) => ((light === DAYLIGHT) ? CORE : 0) }, background: DAYLIGHT
		});
		// The GM's fog over a ground of its own colour: that colour, in the margin and beyond it
		const gmColour = 0x402010;
		const shown = (o) => ({ visible: o.visible, tint: o.tint });
		layer.showBackground();
		assert.deepEqual(shown(layer.marginGround), { visible: true, tint: gmColour },
			"core's colours worked out: the margin's ground the GM's fog colour, not that fog over core's");
		assert.equal(renderer.background.color, gmColour, "and beyond the canvas the same");
		assert.deepEqual(shown(layer.surround), { visible: true, tint: gmColour },
			"and the layer's own colour beyond the canvas, which core's snapshot during a draw takes in");
		// A dimmer light: beyond the canvas, the fog over the ground as core lights it there
		colors.background = 0x808080;
		layer.showBackground();
		const lit = mix(multiply(gmColour, 0x808080), gmColour, 0.6);
		assert.equal(layer.marginGround.tint, gmColour, "the ground's own colour, lit by core as the margin is");
		assert.equal(renderer.background.color, lit, "beyond the canvas, the fog over that ground lit");
		colors.background = DAYLIGHT;
		layer.showBackground();
		layer.setPlayerView(true);
		assert.equal(renderer.background.color, 0x0c0e16, "Player View: the players' colour");
		assert.equal(layer.marginGround.tint, 0x0c0e16, "the ground too");
		layer.setPlayerView(false);
		assert.equal(renderer.background.color, gmColour);
		flags.set("matchBackground", false);
		layer.showFogAs();
		assert.equal(renderer.background.color, CORE, "the box off: core's own colour");
		assert.equal(layer.surround.visible, false, "and the layer's own colour beyond the canvas hidden");
		assert.equal(layer.marginGround.visible, false, "and the margin's ground: the Scene's Background Color there");
		flags.delete("matchBackground");
		layer.showFogAs();
		// The GM who switches the fog off: no Scene update comes back to this client to show it, so the toggle sets it
		scene.setFlag = async (_scope, key, value) => flags.set(key, value);
		await Object.getPrototypeOf(FogBrushLayer.prototype).toggle.call(layer);
		assert.equal(renderer.background.color, CORE, "the fog switched off: core's colour");
		assert.equal(layer.marginGround.visible, false, "and the margin's ground hidden");
		await Object.getPrototypeOf(FogBrushLayer.prototype).toggle.call(layer);
		assert.equal(renderer.background.color, gmColour, "and on again: the margin's");
		assert.equal(layer.marginGround.visible, true);
	} finally {
		delete canvas.environment;
		delete canvas.app;
		delete layer.surround;
		delete layer.marginGround;
	}
});

/** Two colours equal within 1 in each channel: mix rounds at each step, the layer once. */
const sameColour = (a, b, message) => assert.ok([16, 8, 0].every((shift) => Math.abs(((a >> shift) & 0xff)
	- ((b >> shift) & 0xff)) <= 1), `${message}: ${a?.toString(16)} against ${b?.toString(16)}`);

test("Match the Background over a Blurred Map margin the tools reach: the Level's colour, the fog at Darken", () => {
	backgroundSettings({ blurredMapDim: 40 });
	const saved = { level: canvas.level, map: layer.blurredMap };
	canvas.level = { background: { color: 0x777777 } };
	try {
		layer.blurredMap = {};
		sameColour(layer.backgroundColor(CORE), mix(CORE, 0x402010, 0.6),
			"the margin not reached: its padding fog at the fog's opacity, as without the map");
		flags.set("removableMargin", true);
		sameColour(layer.backgroundColor(CORE), mix(mix(CORE, 0x777777, 0.6), 0x402010, 0.24),
			"a GM: the copy (the Level's colour) at 60%, the fog over it at 60% times Darken 40%");
		game.user.isGM = false;
		sameColour(layer.backgroundColor(CORE), mix(0x777777, 0x0c0e16, 0.4),
			"a player: the copy opaque, the fog over it at Darken");
		game.user.isGM = true;
		layer.blurredMap = null;
		sameColour(layer.backgroundColor(CORE), mix(CORE, 0x402010, 0.6),
			"no blurred map drawn (a Fog Texture, or no image): the fog alone");
	} finally {
		flags.delete("removableMargin");
		canvas.level = saved.level;
		layer.blurredMap = saved.map;
	}
});

test("the Fog Picture's file: with its box ticked; until a GM brings the world up to date, where the Scene has no box", () => {
	let version = 1;
	game.settings.get = (_scope, key) => ((key === "dataVersion") ? version : ({}));
	layer.settings = { fogPicture: false, fogImageOverlayFilePath: "mist.webp" };
	assert.equal(layer.fogPicturePath(), "", "unticked: none, though a file stays chosen");
	layer.settings.fogPicture = true;
	assert.equal(layer.fogPicturePath(), "mist.webp", "ticked");
	layer.settings.fogImageOverlayFilePath = "";
	assert.equal(layer.fogPicturePath(), "", "ticked with no file: none");
	// Data version 0: a file chosen before the box existed counts as ticked, unless the Scene has a box of its own
	version = 0;
	layer.settings = { fogPicture: false, fogImageOverlayFilePath: "mist.webp" };
	assert.equal(layer.fogPicturePath(), "mist.webp", "the world's file, the Scene with no box of its own");
	flags.set("fogImageOverlayFilePath", "rain.webp");
	assert.equal(layer.fogPicturePath(), "rain.webp", "the Scene's own file");
	flags.set("fogPicture", false);
	assert.equal(layer.fogPicturePath(), "", "the Scene's own box, unticked");
	flags.delete("fogPicture");
	flags.delete("fogImageOverlayFilePath");
	game.settings.get = () => ({});
});

/** A margin of 25 around the stub's 100 x 100 map: the whole canvas, as core's dimensions give it. */
function withMargin() {
	canvas.dimensions.rect = {
		x: -25, y: -25, width: 150, height: 150, left: -25, right: 125, top: -25, bottom: 125,
		contains: (x, y) => x >= -25 && x < 125 && y >= -25 && y < 125
	};
}

test("Tools Reach the Margin: the tools and Reveal All reach the whole canvas when ticked, the map alone when not", async () => {
	withMargin();
	assert.equal(layer.reach(), canvas.dimensions.sceneRect, "off by default: the map");
	brushLayer();
	layer._onClickLeft(at(-10, 50));
	assert.equal(layer.historyBuffer.length, 0, "a press in the margin takes nothing");
	layer.op = false;
	flags.set("removableMargin", true);
	assert.equal(layer.reach(), canvas.dimensions.rect, "ticked: the whole canvas");
	layer._onClickLeft(at(-10, 50));
	assert.deepEqual(layer.historyBuffer.map((op) => [op.x, op.y]), [[-10, 50]], "ticked, the brush starts there");
	await layer._pointerUp(at(-10, 50));
	// Reveal All: a box over what the tools reach
	await layer.blankMask();
	const [box] = batches()[0].ops;
	assert.deepEqual([box.x, box.y, box.width, box.height], [-25, -25, 150, 150]);
	flags.delete("removableMargin");
	await layer.blankMask();
	const [mapBox] = batches()[0].ops;
	assert.deepEqual([mapBox.x, mapBox.y, mapBox.width, mapBox.height], [0, 0, 100, 100], "off: the map alone");
});
