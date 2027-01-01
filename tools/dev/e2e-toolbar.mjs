#!/usr/bin/env node
// dev:toolbar: the floating toolbar, instead of the tools column on Foundry's left bar. A client setting (Configure
// Settings, GMs only, off by default). While it is on and the Fog Brush control is active, a small draggable window
// holds the Fog Brush tools, toggles and buttons, and the left bar's tools column is hidden; the Fog Brush control
// button itself stays, as core switches layers through it.
// - Off: no window. On: the window shows the same tools as core's toolbar, and the tools column is hidden. A player's
//   Configure Settings does not list the setting.
// - A tool picked in the window is the layer's tool, marked there; the eraser toggled by its key shows pressed; the
//   window's eraser flips the brush opacity; its Reset opens Reset's dialog; its palette toggle opens the brush
//   palette under the window, clear of it.
// - The fog switched off from the window's eye (confirmed) leaves only the eye, as core's toolbar does; on again, all
//   the tools are back.
// - On another layer the window goes and the tools column is back; back on Fog Brush it returns.
// - Dragged by its header, it stays there after a reload. Escape closes the brush palette and leaves the window
//   open. Its close button turns the setting off and the tools column comes back.
import { dialogButton, fogControl, hidePause, probe, probeScene, reload, scaled, until, viewScene } from "./lib.mjs";

const p = probe("dev:toolbar", { watchdogMs: 300000 });

const TOOLBAR = "#fog-brush-toolbar";
const shown = (page) => page.evaluate((sel) => {
	const el = document.querySelector(sel);
	return !!el && (el.getClientRects().length > 0) && (getComputedStyle(el).display !== "none");
}, TOOLBAR);
const columnShown = (page) => page.evaluate(() => {
	const el = document.querySelector("#scene-controls-tools");
	return !!el && (getComputedStyle(el).display !== "none");
});
const setToolbar = (page, on) => page.evaluate((on) => game.settings.set("fog-brush", "floatingToolbar", on), on);
const untilShown = (page) => until(page, (sel) => !!document.querySelector(sel), TOOLBAR, { timeout: 10000 });
/** The window's buttons in order, and the names of core's Fog Brush tools that show. */
const tools = (page) => page.evaluate((sel) => ({
	window: [...document.querySelectorAll(`${sel} [data-tool]`)].map((b) => b.dataset.tool),
	core: Object.values(ui.controls.controls.fogBrush.tools).filter((t) => t.visible !== false).map((t) => t.name)
}), TOOLBAR);
const pressed = (page, name) => page.locator(`${TOOLBAR} [data-tool="${name}"]`).first().getAttribute("aria-pressed");
const click = async (page, name) => {
	await page.locator(`${TOOLBAR} [data-tool="${name}"]`).first().click({ timeout: scaled(10000) });
	await page.waitForTimeout(scaled(400));
};
const rect = (page, sel) => page.evaluate((sel) => {
	const r = document.querySelector(sel)?.getBoundingClientRect();
	if (!r) return null;
	const [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom].map(Math.round);
	return { left, top, right, bottom };
}, sel);
const sameSet = (a, b) => (a.length === b.length) && a.every((n) => b.includes(n));

try {
	const { gm, pl } = await p.gmAndPlayer();
	const found = await gm.evaluate(() => ({
		opacity: game.settings.get("fog-brush", "brushOpacity"),
		confirm: game.settings.get("fog-brush", "confirmFogDisable")
	}));
	p.cleanup(() => gm.evaluate(async (v) => {
		await game.settings.set("fog-brush", "floatingToolbar", false);
		await game.settings.set("fog-brush", "toolbarPosition", {});
		await game.settings.set("fog-brush", "brushOpacity", v.opacity);
		await game.settings.set("fog-brush", "confirmFogDisable", v.confirm);
	}, found));
	await gm.evaluate(() => game.settings.set("fog-brush", "confirmFogDisable", true));
	const sceneId = await probeScene(p, gm, "toolbar", { grid: { type: 1, size: 100 } });
	await hidePause(gm);
	await fogControl(gm, "brush");

	const registered = await gm.evaluate(() => {
		const setting = game.settings.settings.get("fog-brush.floatingToolbar");
		return { config: setting?.config, value: game.settings.get("fog-brush", "floatingToolbar") };
	});
	p.check(registered.config === true && registered.value === false && !(await shown(gm)) && await columnShown(gm),
		"off by default and listed in a GM's Configure Settings: no window, the tools column on the left bar", registered);
	const playerConfig = await pl.evaluate(() => game.settings.settings.get("fog-brush.floatingToolbar")?.config);
	p.check(playerConfig === false, "a player's Configure Settings does not list it", playerConfig);

	await setToolbar(gm, true);
	await untilShown(gm);
	await gm.waitForTimeout(scaled(400));
	let t = await tools(gm);
	await p.shot(gm, "toolbar");
	p.check(await shown(gm) && (t.window.length > 8) && sameSet(t.window, t.core),
		"on: the window shows every Fog Brush tool, toggle and button core's toolbar shows", t);
	p.check(!(await columnShown(gm)) && ((await gm.locator("#scene-controls [data-control=\"fogBrush\"]").count()) > 0),
		"the tools column is hidden; the Fog Brush control button stays");

	// A tool, a key's toggle, a toggle, a button.
	await click(gm, "box");
	const box = await gm.evaluate(() => ({ tool: ui.controls.tool?.name, layer: canvas.fogBrush.activeTool }));
	p.check(box.tool === "box" && box.layer === "box" && (await pressed(gm, "box")) === "true" && (await pressed(gm, "brush")) === "false",
		"a tool picked in the window is the layer's tool, and marked there", box);
	await click(gm, "brush");
	await gm.evaluate(() => canvas.fogBrush.setBrushOpacity(100));
	await gm.evaluate(() => document.activeElement?.blur?.());
	await gm.keyboard.press("t");
	await until(gm, () => canvas.fogBrush.brushOpacityPercent === 0);
	await gm.waitForTimeout(scaled(300));
	p.check((await pressed(gm, "eraser")) === "true", "the eraser switched on by its key (T) shows pressed in the window");
	await click(gm, "eraser");
	const eraserOff = await gm.evaluate(() => canvas.fogBrush.brushOpacityPercent);
	p.check(eraserOff === 100 && (await pressed(gm, "eraser")) === "false", "the window's eraser flips the brush opacity, and shows it", eraserOff);
	await click(gm, "reset");
	const resetDialog = await until(gm, () => !!document.querySelector(".application.dialog [data-action=\"blank\"]"), null,
		{ timeout: 8000 });
	p.check(Boolean(resetDialog), "the window's Reset opens Reset's dialog");
	if (resetDialog) await dialogButton(gm, "cancel");

	await click(gm, "togglePalette2");
	await gm.waitForSelector("#fog-brush-palette", { timeout: scaled(10000) });
	await gm.waitForTimeout(scaled(300));
	const bar = await rect(gm, TOOLBAR);
	const pal = await rect(gm, "#fog-brush-palette");
	p.check((await pressed(gm, "togglePalette2")) === "true" && pal && (pal.top >= bar.bottom) && (Math.abs(pal.left - bar.left) <= 2),
		"the window's palette toggle opens the brush palette under the window, clear of it", { bar, pal });

	// The eye: off (confirmed) leaves only the eye, as core's toolbar does; on, everything is back.
	await click(gm, "fogBrushToggle");
	await dialogButton(gm, "yes");
	await until(gm, () => canvas.fogBrush.visible === false);
	await gm.waitForTimeout(scaled(400));
	t = await tools(gm);
	p.check(sameSet(t.window, t.core) && (t.window.join() === "fogBrushToggle") && (await pressed(gm, "fogBrushToggle")) === "false",
		"the fog switched off from the window's eye leaves only the eye, as core's toolbar does", t);
	await click(gm, "fogBrushToggle");
	await until(gm, () => canvas.fogBrush.visible === true);
	await gm.waitForTimeout(scaled(400));
	t = await tools(gm);
	p.check(sameSet(t.window, t.core) && (t.window.length > 8), "switched on again from the window, every tool is back", t);

	// Another layer, and back.
	await gm.evaluate(() => ui.controls.activate({ control: "tokens" }));
	await gm.waitForTimeout(scaled(600));
	const away = { window: await shown(gm), column: await columnShown(gm) };
	await fogControl(gm);
	await untilShown(gm);
	await gm.waitForTimeout(scaled(400));
	p.check(!away.window && away.column && await shown(gm) && !(await columnShown(gm)),
		"on another layer the window goes and the tools column is back; on Fog Brush it returns", away);

	// Dragged by its header; kept after a reload.
	const header = gm.locator(`${TOOLBAR} .window-header`).first();
	const hb = await header.boundingBox();
	await gm.mouse.move(hb.x + 30, hb.y + (hb.height / 2));
	await gm.mouse.down();
	await gm.mouse.move(hb.x + 330, hb.y + (hb.height / 2) + 200, { steps: 12 });
	await gm.mouse.up();
	await gm.waitForTimeout(scaled(800));
	const moved = await rect(gm, TOOLBAR);
	await reload(gm);
	await viewScene(gm, sceneId);
	await hidePause(gm);
	await fogControl(gm, "brush");
	await untilShown(gm);
	await gm.waitForTimeout(scaled(600));
	const kept = await rect(gm, TOOLBAR);
	const stayed = (Math.abs(kept.left - moved.left) <= 4) && (Math.abs(kept.top - moved.top) <= 4);
	p.check((Math.abs(moved.left - hb.x - 300) < 40) && stayed,
		"dragged by its header, the window stays where it was put after a reload", { header: { x: Math.round(hb.x), y: Math.round(hb.y) }, moved, kept });

	// Escape closes the brush palette (its toggle lifts) and leaves the window open.
	if (!(await gm.evaluate(() => !!canvas.fogBrush.palette?.rendered))) await click(gm, "togglePalette2");
	await gm.waitForSelector("#fog-brush-palette", { timeout: scaled(10000) });
	await gm.mouse.move(800, 500);
	await gm.keyboard.press("Escape");
	await gm.waitForTimeout(scaled(600));
	const esc = {
		palette: await gm.evaluate(() => !!canvas.fogBrush.palette?.rendered),
		window: await shown(gm),
		setting: await gm.evaluate(() => game.settings.get("fog-brush", "floatingToolbar")),
		menu: await gm.evaluate(() => !!ui.menu?.rendered)
	};
	if (esc.menu) await gm.keyboard.press("Escape");
	p.check(!esc.palette && esc.window && (esc.setting === true) && !esc.menu && (await pressed(gm, "togglePalette2")) === "false",
		"Escape closes the brush palette and leaves the window open", esc);
	if (!esc.window || (esc.setting !== true)) {
		await setToolbar(gm, true);
		await untilShown(gm);
	}

	// Closing it turns it off.
	await gm.locator(`${TOOLBAR} [data-action="close"]`).first().click();
	await gm.waitForTimeout(scaled(600));
	const off = await gm.evaluate(() => game.settings.get("fog-brush", "floatingToolbar"));
	p.check(off === false && !(await shown(gm)) && await columnShown(gm), "its close button turns the setting off and brings the tools column back", off);
} catch(err) {
	await p.threw(err);
}
await p.finish();
