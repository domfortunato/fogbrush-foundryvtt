#!/usr/bin/env node
// dev:palette: the brush palette (the control's palette toggle), on a Scene of the probe's own.
// - The toggle opens the palette, with the brush size and opacity;
// - its size slider sets the brush's size, and its Hide and Reveal buttons set the opacity setting and
//   the brush's opacity together;
// - after a reload the brush uses the opacity the setting saved (the palette shows the setting);
// - the palette's own close button closes it and turns the toggle off, and so does Esc;
// - its sliders are named by their labels, and Hide and Reveal are buttons a keyboard reaches.
// The opacity is a client setting (each GM's own, kept in the browser): it is put back as it was found.
import { clickTool, fogControl, probe, probeScene, reload, scaled, sweep, until, viewScene } from "./lib.mjs";

const p = probe("dev:palette", { watchdogMs: 240000 });
const PALETTE = "#fog-brush-palette";

/** The brush's state and the saved opacity setting. */
const brush = (page) => page.evaluate(() => ({
	size: Number(canvas.fogBrush.brushSize),
	opacity: canvas.fogBrush.brushOpacity,
	setting: game.settings.get("fog-brush", "brushOpacity"),
	palette: Boolean(canvas.fogBrush.palette?.rendered),
	toggle: ui.controls.tools?.togglePalette2?.active ?? null
}));

/** Open the palette from the control's toggle. */
const openPalette = async (page) => {
	await clickTool(page, "togglePalette2");
	await page.waitForSelector(PALETTE, { timeout: scaled(10000) });
};

/** Click the palette's Hide (100) or Reveal (0) button and wait for the opacity setting to take it. */
const setOpacity = async (page, value) => {
	await page.locator(`${PALETTE} [data-action="brushOpacityToggle"][data-value="${value}"]`).first().click();
	await until(page, (v) => game.settings.get("fog-brush", "brushOpacity") === v, value, { timeout: 10000 });
};

try {
	const page = await p.gmPage();
	await sweep(page);
	const initial = await page.evaluate(() => game.settings.get("fog-brush", "brushOpacity"));
	p.cleanup(() => page.evaluate((v) => game.settings.set("fog-brush", "brushOpacity", v), initial));
	const sceneId = await probeScene(p, page, "palette");
	await fogControl(page, "brush");

	await openPalette(page);
	let b = await brush(page);
	p.check(b.palette && b.toggle === true, "the palette toggle opens the palette and shows on", b);
	const inputs = await page.evaluate((sel) => ({
		size: document.querySelector(`${sel} input[name="brushSize"]`)?.value ?? null,
		opacity: document.querySelector(`${sel} input[name="brushOpacity"]`)?.value ?? null
	}), PALETTE);
	p.check(Number(inputs.size) === b.size && Number(inputs.opacity) === b.setting, "the palette shows the brush's size and the saved opacity", { inputs, b });
	const reach = await page.evaluate((sel) => {
		const el = document.querySelector(sel);
		const labelled = [...el.querySelectorAll("input[type=range]")].filter((i) => i.labels?.length === 1).length;
		const buttons = [...el.querySelectorAll("[data-action=brushOpacityToggle]")].filter((b) => b.tabIndex >= 0).length;
		return { labelled, buttons };
	}, PALETTE);
	p.check(reach.labelled === 2 && reach.buttons === 2,
		"the palette's sliders are named by their labels, and Hide and Reveal are reached by keyboard", reach);

	// Size.
	await page.evaluate((sel) => {
		const el = document.querySelector(`${sel} input[name="brushSize"]`);
		el.value = 120;
		el.dispatchEvent(new Event("change", { bubbles: true }));
	}, PALETTE);
	b = await until(page, () => Number(canvas.fogBrush.brushSize) === 120 && canvas.fogBrush.brushSize, null,
		{ timeout: 5000 });
	p.check(Number(b) === 120, "the size slider sets the brush's size", b);

	// Hide, then Reveal.
	await setOpacity(page, 100);
	b = await brush(page);
	p.check(b.setting === 100 && b.opacity === "0xffffff", "Hide sets the opacity setting to 100 and the brush to hiding (0xffffff)", b);
	await setOpacity(page, 0);
	b = await brush(page);
	p.check(b.setting === 0 && b.opacity === "0x000000", "Reveal sets the opacity setting to 0 and the brush to revealing (0x000000)", b);

	// The saved opacity survives a reload.
	await setOpacity(page, 100);
	await reload(page);
	await viewScene(page, sceneId);
	await fogControl(page, "brush");
	b = await brush(page);
	p.check(b.setting === 100 && b.opacity === "0xffffff", "after a reload the brush hides, as the saved opacity (100) says", b);

	// The palette's own close button.
	if (!b.palette) await openPalette(page);
	await page.locator(`${PALETTE} [data-action="closePalette"]`).first().click();
	await page.waitForTimeout(scaled(800));
	b = await brush(page);
	p.check(!b.palette, "the palette's close button closes it", b);
	p.check(b.toggle === false, "closing the palette turns its toggle off", b);

	// Esc closes every window without asking its control: the toggle goes off too
	await openPalette(page);
	await page.locator("#board").hover({ position: { x: 10, y: 10 } }).catch(() => {});
	await page.keyboard.press("Escape");
	await page.waitForTimeout(scaled(800));
	b = await brush(page);
	p.check(!b.palette && (b.toggle === false), "Esc closes the palette and turns its toggle off", b);
} catch(err) {
	await p.threw(err);
}
await p.finish();
