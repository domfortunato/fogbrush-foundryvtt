#!/usr/bin/env node
// dev:lifecycle: the layer through canvas draws, layer switches and the edges of its tools, on Scenes of the
// probe's own, with a player connected.
// - The control sits after core's (order 100) and its keybindings' names are localized keys;
// - the drawing previews are made once, however often the layer comes and goes;
// - the layer's zIndex is the setting's on the Gamemaster and on a player, and follows a change to it;
// - a canvas draw destroys the old mask texture;
// - a player redraws for a Scene setting, but not when another level's fog history is written;
// - a brush stroke released over the scene controls ends there and saves once; a double-click paints no more;
// - the eye's confirmation answered No leaves the fog on, and its button pressed;
// - Enter in the Reset dialog cancels;
// - switching the fog off and on writes no autoFog flag and keeps the history;
// - the palette closes with the fog and opens again with it, comes back after a canvas draw, and the
//   opacity key flips it; the opacity setting is the browser's own (client scope);
// - a change to the world's fog colour redraws the fog in that colour;
// - on a GPU with a small texture limit the mask fits within it and still fogs and reveals;
// - a Scene's fog saved before Levels is shown, and moved into the level's record by the next change;
// - a Scene made with the fog off stays off;
// - Force Snap puts a box's corners on grid vertices.
// Every setting the probe changes is put back as it was found.
import { CLEAR, FOG, PROBE_TAG, at, clickAt, clickTool, dialogButton, dragThrough, fogControl, fogState, maskAt, onProbeScene, probe, probeScene, scaled, screenAt, until, untilEvents, viewScene } from "./lib.mjs";

const PALETTE = "#fog-brush-palette";
const p = probe("dev:lifecycle", { watchdogMs: 480000 });

/** Wait for the canvas to draw again after `fn` runs in the page: its canvasReady count goes up by one. */
const redrawn = async (page, fn, arg) => {
	await page.evaluate(() => {
		if (window.__fbReady === undefined) {
			window.__fbReady = 0;
			Hooks.on("canvasReady", () => window.__fbReady++);
		}
	});
	const before = await page.evaluate(() => window.__fbReady);
	await page.evaluate(fn, arg);
	const ok = await until(page, (n) => window.__fbReady > n && canvas.ready, before, { timeout: 30000 });
	await page.waitForTimeout(scaled(500));
	return Boolean(ok);
};

const dialogCount = (page) => page.evaluate(() => document.querySelectorAll(".application.dialog").length);

try {
	const { gm, pl } = await p.gmAndPlayer({ name: `${PROBE_TAG} Lifecycle Player` });

	const found = await gm.evaluate(() => ({
		zIndex: game.settings.get("fog-brush", "zIndex"),
		confirm: game.settings.get("fog-brush", "confirmFogDisable"),
		// The colour fields come back as Color objects, which do not survive the trip out of the page
		config: Object.fromEntries(Object.entries(game.settings.get("fog-brush", "config"))
			.map(([k, v]) => [k, v instanceof foundry.utils.Color ? v.css : v])),
		snap: canvas.forceSnapVertices
	}));
	p.cleanup(() => gm.evaluate(async (v) => {
		canvas.forceSnapVertices = v.snap;
		await game.settings.set("fog-brush", "zIndex", v.zIndex);
		await game.settings.set("fog-brush", "confirmFogDisable", v.confirm);
		await game.settings.set("fog-brush", "config", v.config);
	}, found));

	const sceneId = await probeScene(p, gm, "lifecycle");
	const P = async (fx, fy) => at(gm, fx, fy);

	// The control and its keybindings.
	const ctl = await gm.evaluate(() => {
		const actions = [...game.keybindings.actions.entries()].filter(([k]) => k.startsWith("fog-brush."));
		return {
			order: ui.controls.controls?.fogBrush?.order ?? null,
			bindings: actions.length,
			unlocalized: actions.filter(([, a]) => !game.i18n.has(a.name)).map(([k, a]) => `${k}: ${a.name}`)
		};
	});
	p.check(ctl.order === 100, "the Fog Brush control comes after core's (order 100)", ctl);
	p.check(ctl.bindings > 0 && ctl.unlocalized.length === 0, "every Fog Brush keybinding's name is a localized key", ctl);

	// The previews are made once.
	await fogControl(gm, "brush");
	const children = () => gm.evaluate(() => canvas.fogBrush.children.length);
	const first = await children();
	for (let i = 0; i < 3; i++) {
		await gm.evaluate(() => ui.controls.activate({ control: "tokens" }));
		await gm.waitForTimeout(scaled(300));
		await fogControl(gm, "brush");
	}
	const after = await children();
	p.check(after === first, "switching to the Tokens layer and back three times adds no children to the layer (the previews are made once)", { first, after });

	// zIndex.
	const z = () => gm.evaluate(() => ({ layer: canvas.fogBrush.zIndex, setting: game.settings.get("fog-brush", "zIndex") }));
	let zi = await z();
	p.check(zi.layer === zi.setting, "the Gamemaster's layer has the zIndex setting's value", zi);
	const choices = await gm.evaluate(() => {
		const type = game.settings.settings.get("fog-brush.zIndex").type;
		return Object.keys(type.choices ?? {});
	});
	p.check(choices.length > 0 && !choices.includes("190"),
		"the zIndex setting offers no Under Tokens (190): every token showed through the fog", choices);
	await gm.evaluate(() => ui.controls.activate({ control: "tokens" }));
	await gm.waitForTimeout(scaled(300));
	zi = await z();
	p.check(zi.layer === zi.setting, "the layer keeps the setting's zIndex when another layer is active", zi);
	await fogControl(gm, "brush");
	await gm.evaluate(() => game.settings.set("fog-brush", "zIndex", 220));
	zi = await until(gm, () => canvas.fogBrush.zIndex === 220 && { layer: canvas.fogBrush.zIndex }, null,
		{ timeout: 5000 });
	p.check(zi?.layer === 220, "a change to the zIndex setting moves the layer at once", zi);
	await viewScene(pl, sceneId);
	const plz = await until(pl, () => canvas.fogBrush.zIndex === 220 && { layer: canvas.fogBrush.zIndex, setting: game.settings.get("fog-brush", "zIndex") }, null, { timeout: 10000 });
	p.check(plz?.layer === 220, "a player's layer has the zIndex setting's value", plz ?? await pl.evaluate(() => ({ layer: canvas.fogBrush.zIndex, setting: game.settings.get("fog-brush", "zIndex") })));

	// A canvas draw destroys the old mask texture.
	await gm.evaluate(() => {
		window.__fbOldBase = canvas.fogBrush.maskTexture.baseTexture;
	});
	p.check(await redrawn(gm, () => canvas.draw()), "the canvas draws again");
	const tex = await gm.evaluate(() => ({
		oldDestroyed: window.__fbOldBase?.destroyed === true,
		replaced: canvas.fogBrush.maskTexture?.baseTexture !== window.__fbOldBase
	}));
	p.check(tex.oldDestroyed && tex.replaced, "a canvas draw destroys the old mask texture and makes a new one", tex);

	// A player redraws for a Scene setting, not for another level's history nor for the fog's look.
	await pl.evaluate(() => {
		window.__fbDraws = 0;
		Hooks.on("canvasReady", () => window.__fbDraws++);
	});
	await gm.evaluate(async (id) => {
		await game.scenes.get(id).update({ flags: { "fog-brush": { levelHistory: { zzzzzzzzzzzzzzzz: { events: [], pointer: 0 } } } } });
	}, sceneId);
	await pl.waitForTimeout(scaled(2500));
	let draws = await pl.evaluate(() => window.__fbDraws);
	p.check(draws === 0, "a player's canvas does not redraw when another level's fog history is written", draws);
	const setFlag = (key, value) => gm.evaluate(async ({ id, key, value }) => {
		await game.scenes.get(id).setFlag("fog-brush", key, value);
	}, { id: sceneId, key, value });
	await setFlag("playerFogAlpha", 70);
	const looked = await until(pl, () => (Math.abs(canvas.fogBrush.fogColorLayer.alpha - 0.7) < 0.01)
		&& { draws: window.__fbDraws });
	p.check(looked?.draws === 0, "a player sees a change to the fog's look (Player Fog Opacity 70) without a canvas draw",
		looked || await pl.evaluate(() => ({ draws: window.__fbDraws, alpha: canvas.fogBrush.fogColorLayer.alpha })));
	await setFlag("blurEnable", false);
	draws = await until(pl, () => window.__fbDraws);
	p.check(draws === 1, "a player's canvas redraws once for another change to the Scene's fog settings (Soft Fog Edges)", draws);

	// A brush stroke released over the scene controls.
	await fogControl(gm, "brush");
	let s = await fogState(gm);
	const events = s.events;
	await onProbeScene(gm);
	const a = await P(0.45, 0.5);
	const b = await P(0.55, 0.5);
	await screenAt(gm, { x: (a.x + b.x) / 2, y: a.y });
	const [sa, sb] = await gm.evaluate((pts) => pts.map((pt) => canvas.clientCoordinatesFromCanvas(pt)), [a, b]);
	const controls = await gm.locator("#scene-controls").first().boundingBox();
	await gm.mouse.move(sa.x, sa.y, { steps: 3 });
	await gm.waitForTimeout(120);
	await gm.mouse.down();
	await gm.mouse.move(sb.x, sb.y, { steps: 12 });
	await gm.waitForTimeout(140);
	await gm.mouse.move(controls.x + (controls.width / 2), controls.y + (controls.height / 2), { steps: 20 });
	await gm.waitForTimeout(140);
	await gm.mouse.up();
	s = await untilEvents(gm, events + 1);
	const op = await gm.evaluate(() => canvas.fogBrush.op);
	p.check(s.events === events + 1 && op === false, "a brush stroke released over the scene controls ends there and is saved as one event", { s, op });
	await gm.mouse.move(sb.x, sb.y + 80, { steps: 12 });
	await gm.mouse.move(sa.x, sa.y + 80, { steps: 12 });
	await gm.waitForTimeout(scaled(800));
	s = await fogState(gm);
	p.check(s.events === events + 1 && s.buffer === 0, "moving back over the canvas after that paints nothing", s);

	// A double-click with the brush.
	await clickAt(gm, await P(0.3, 0.7), { clicks: 2 });
	await gm.waitForTimeout(scaled(800));
	const dbl = await gm.evaluate(() => ({ op: canvas.fogBrush.op, buffer: canvas.fogBrush.historyBuffer.length }));
	p.check(dbl.op === false && dbl.buffer === 0, "a double-click with the brush leaves no operation going", dbl);

	// The eye, answered No.
	await gm.evaluate(() => game.settings.set("fog-brush", "confirmFogDisable", true));
	await clickTool(gm, "fogBrushToggle");
	await dialogButton(gm, "no");
	const pressed = await until(gm, () => document.querySelector("#scene-controls [data-tool=\"fogBrushToggle\"]")?.getAttribute("aria-pressed") === "true", null, { timeout: 5000 });
	s = await fogState(gm);
	p.check(s.flagVisible === true && s.layerVisible === true, "the eye's confirmation answered No leaves the fog on", s);
	p.check(Boolean(pressed), "and the eye's button shows pressed again", await gm.evaluate(() => document.querySelector("#scene-controls [data-tool=\"fogBrushToggle\"]")?.getAttribute("aria-pressed")));

	// Enter in the Reset dialog.
	const before = (await fogState(gm)).events;
	await clickTool(gm, "reset");
	await gm.locator(".application.dialog button[data-action=\"cancel\"]").last().waitFor({ state: "visible", timeout: scaled(10000) });
	await gm.keyboard.press("Enter");
	await until(gm, () => document.querySelectorAll(".application.dialog").length === 0, null, { timeout: 5000 });
	await gm.waitForTimeout(scaled(800));
	s = await fogState(gm);
	p.check(s.events === before && await dialogCount(gm) === 0, "Enter in the Reset dialog cancels it and keeps the history", { s, before });

	// Off and on writes no autoFog.
	await gm.evaluate(() => canvas.fogBrush.toggle());
	await gm.evaluate(() => canvas.fogBrush.toggle());
	s = await fogState(gm);
	const autoFog = await gm.evaluate(() => canvas.scene.flags["fog-brush"]?.autoFog ?? null);
	p.check(autoFog === null && s.flagVisible === true && s.events === before, "switching the fog off and on writes no autoFog flag and keeps the history", { autoFog, s });

	// The palette.
	await fogControl(gm, "brush");
	if (!await gm.evaluate(() => Boolean(canvas.fogBrush.palette?.rendered))) await clickTool(gm, "togglePalette2");
	await gm.waitForSelector(PALETTE, { timeout: scaled(10000) });
	await gm.evaluate(() => canvas.fogBrush.toggle());
	await gm.waitForTimeout(scaled(600));
	let pal = await gm.evaluate(() => ({
		palette: Boolean(canvas.fogBrush.palette?.rendered),
		button: Boolean(document.querySelector("#scene-controls [data-tool=\"togglePalette2\"]"))
	}));
	p.check(!pal.palette && !pal.button, "switching the fog off closes the palette and hides its button", pal);
	await gm.evaluate(() => canvas.fogBrush.toggle());
	pal = await until(gm, () => canvas.fogBrush.palette?.rendered && { palette: true }, null, { timeout: 5000 });
	p.check(Boolean(pal), "switching the fog on again opens the palette again", pal);
	p.check(await redrawn(gm, () => canvas.draw()), "the canvas draws again with the palette open");
	await fogControl(gm, "brush");
	pal = await until(gm, () => canvas.fogBrush.palette?.rendered && { palette: true }, null, { timeout: 5000 });
	p.check(Boolean(pal), "the palette is open again after a canvas draw", pal);

	const scope = await gm.evaluate(() => game.settings.settings.get("fog-brush.brushOpacity")?.scope ?? null);
	p.check(scope === "client", "the brush opacity setting is the browser's own (client scope)", scope);
	const opacity = () => gm.evaluate((sel) => ({
		setting: game.settings.get("fog-brush", "brushOpacity"),
		slider: Number(document.querySelector(`${sel} input[name="brushOpacity"]`)?.value ?? NaN)
	}), PALETTE);
	const o1 = await opacity();
	await gm.evaluate(() => document.activeElement?.blur?.());
	await gm.keyboard.press("t");
	const want = o1.setting === 100 ? 0 : 100;
	await until(gm, (want) => game.settings.get("fog-brush", "brushOpacity") === want, want, { timeout: 5000 });
	await gm.waitForTimeout(scaled(400));
	const o2 = await opacity();
	p.check(o2.setting === want && o2.slider === want, "the opacity key flips the opacity, and the palette's slider shows it", { o1, o2 });
	await gm.keyboard.press("t");
	await until(gm, (v) => game.settings.get("fog-brush", "brushOpacity") === v, o1.setting, { timeout: 5000 });

	// The world's fog colour.
	const drew = await redrawn(gm, (config) => game.settings.set("fog-brush", "config", { ...config, gmColorTint: "#123456" }), found.config);
	const tint = await gm.evaluate(() => new PIXI.Color(canvas.fogBrush.fogColorLayer.tint).toHex());
	p.check(drew && tint === "#123456", "a change to the world's fog colour redraws the Gamemaster's fog in it", { drew, tint });

	// A small texture limit.
	p.cleanup(() => gm.evaluate(() => {
		const Mask = Object.getPrototypeOf(canvas.fogBrush.constructor);
		if (window.__fbMaxTexture) Mask.maxTextureSize = window.__fbMaxTexture;
	}));
	await redrawn(gm, () => {
		const Mask = Object.getPrototypeOf(canvas.fogBrush.constructor);
		window.__fbMaxTexture ??= Mask.maxTextureSize;
		Mask.maxTextureSize = () => 1024;
		return canvas.draw();
	});
	const size = await gm.evaluate(() => {
		const base = canvas.fogBrush.maskTexture.baseTexture;
		return { w: base.realWidth, h: base.realHeight };
	});
	p.check(size.w <= 1024 && size.h <= 1024 && size.w > 0, "with a 1024 texture limit the mask fits within it", size);
	const n = (await fogState(gm)).events;
	await gm.evaluate(() => game.modules.get("fog-brush").api.revealArea({ shape: "rectangle", x: 1500, y: 200, width: 300, height: 300 }));
	await untilEvents(gm, n + 1);
	let m = await maskAt(gm, [{ x: 1650, y: 350 }, { x: 1650, y: 1300 }]);
	p.check(m?.[0] === CLEAR && m?.[1] === FOG, "and still reveals where asked and fogs elsewhere", m);
	await redrawn(gm, () => {
		Object.getPrototypeOf(canvas.fogBrush.constructor).maxTextureSize = window.__fbMaxTexture;
		return canvas.draw();
	});

	// Fog saved before Levels.
	const box = { shape: 1, x: 200, y: 200, width: 500, height: 400, fill: "0x000000" };
	await probeScene(p, gm, "pre-levels", { flags: { "fog-brush": { history: { events: [[box]], pointer: 1 } } } });
	m = await maskAt(gm, [{ x: 450, y: 400 }, { x: 1500, y: 1200 }]);
	s = await fogState(gm);
	p.check(m?.[0] === CLEAR && m?.[1] === FOG && s.events === 1, "a Scene's fog saved before Levels is shown on its level", { m, s });
	await gm.evaluate(() => game.modules.get("fog-brush").api.revealArea({ shape: "rectangle", x: 1200, y: 900, width: 400, height: 300 }));
	s = await untilEvents(gm, 2);
	const moved = await gm.evaluate(() => {
		const record = canvas.scene.getFlag("fog-brush", canvas.fogBrush.getHistoryKey());
		return {
			legacy: canvas.scene.flags["fog-brush"]?.history ?? null,
			events: record?.events?.length ?? 0,
			batches: Object.keys(record?.batches ?? {}).length
		};
	});
	p.check(moved.legacy === null && moved.events === 1 && moved.batches === 1 && s.events === 2,
		"the next change moves it into the level's record (the old key deleted, its event kept, the new one beside it)", moved);
	m = await maskAt(gm, [{ x: 450, y: 400 }, { x: 1400, y: 1050 }]);
	p.check(m?.every((v) => v === CLEAR), "and both reveals still show", m);

	// A Scene made with the fog off.
	await probeScene(p, gm, "off", { flags: { "fog-brush": { visible: false } } });
	s = await fogState(gm);
	p.check(s.flagVisible === false && s.layerVisible === false, "a Scene made with the fog off stays off", s);

	// Force Snap on a square grid.
	await probeScene(p, gm, "snap", { grid: { type: 1, size: 100 } });
	await fogControl(gm, "box");
	await gm.evaluate(() => {
		canvas.forceSnapVertices = true;
	});
	const k = (await fogState(gm)).events;
	await dragThrough(gm, [{ x: 330, y: 240 }, { x: 760, y: 670 }]);
	await untilEvents(gm, k + 1);
	const snapped = await gm.evaluate(() => canvas.fogBrush.activeHistory().at(-1)?.ops?.[0] ?? null);
	const onGrid = (v) => Number.isFinite(v) && Math.abs(v % 100) < 1e-6;
	const corners = snapped && [snapped.x, snapped.y, snapped.x + snapped.width, snapped.y + snapped.height];
	p.check(corners && corners.every(onGrid),
		"with Force Snap a box's corners are grid vertices", snapped);
} catch(err) {
	await p.threw(err);
}
await p.finish();
