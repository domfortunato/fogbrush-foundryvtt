#!/usr/bin/env node
// dev:margin: Tools Reach the Margin, on a Scene with padding (the margin core adds around the map), token vision off
// and no map image, so where the fog is removed the map and the margin show the Scene's Background Color (Match the
// Background off for the Scene, which would colour the margin's ground); the players' fog black:
// - off by default: a brush stroke in the margin saves nothing, and the margin stays fogged on a player's screen;
// - ticked: a brush stroke in the margin is saved, and the player sees the margin bare there and fogged beside it;
// - a stroke across the map's edge: the fog's soft edge runs on across it, the same in the margin as on the map;
// - the Room Tool in the margin does nothing (rooms are the map's);
// - a player's see-through fog is as dense over the margin as over the map: one layer of fog there, not two;
// - with Match the Background on, fog removed from the margin shows the fog's colour (a blue players' fog here), the
//   margin's ground, where it was the Scene's Background Color;
// - Reveal All removes the margin's fog too, and Reset brings it back;
// - Fog Configuration: the box greyed out on a Scene with no padding, where it would do nothing; live on one with,
//   and in a window left open while padding is added.
import {
	CLEAR, clickAt, clickTool, dialogButton, dragThrough, fogControl, fogState, hidePause, maskAt, near, probe,
	probeScene, scaled, shownAndBare, until, untilEvents, untilMask, viewScene
} from "./lib.mjs";

const p = probe("dev:margin", { watchdogMs: 300000 });
const mean = (px) => (px[0] + px[1] + px[2]) / 3;

/**
 * Set Fog Brush flags on the probe Scene (null drops one). The GM's canvas shows them as the window's Save does: a
 * change to the fog's look in place, anything else by drawing again.
 */
const setFlags = (gm, flags) => gm.evaluate(async (flags) => {
	for (const [key, value] of Object.entries(flags)) if (value === null) flags[key] = _del;
	await canvas.scene.update({ flags: { "fog-brush": flags } });
	if (!canvas.fogBrush.showSettingsChange(Object.keys(flags))) await canvas.draw();
}, flags);

/** Brightness down a vertical line at x, from y0 to y1 every `step`, as a share of the same line with the layer hidden. */
async function shareOfBare(page, x, y0, y1, step) {
	const points = [];
	for (let y = y0; y <= y1; y += step) points.push({ x, y });
	const { shown, bare } = await shownAndBare(page, { x, y: (y0 + y1) / 2 }, points);
	return shown.map((px, i) => Math.round((mean(px) / Math.max(1, mean(bare[i]))) * 100) / 100);
}

/** Open the viewed Scene's Fog Configuration and read whether the Tools Reach the Margin box can be changed. */
async function marginBox(page) {
	await fogControl(page);
	await clickTool(page, "sceneConfig");
	const selector = await page.evaluate(() => `#fog-brush-scene-config-${canvas.scene.id}`);
	await page.waitForSelector(selector, { timeout: scaled(10000) });
	const box = await page.evaluate((sel) => {
		const input = document.querySelector(`${sel} [name$=".removableMargin"]`);
		return input ? { disabled: input.disabled, dimmed: input.closest(".form-group")?.classList.contains("fog-brush-off") } : null;
	}, selector);
	await page.evaluate(() => {
		for (const app of foundry.applications.instances.values()) if (app.id.startsWith("fog-brush-")) app.close({ animate: false });
	});
	await page.waitForTimeout(scaled(500));
	return box;
}

try {
	const { gm, pl } = await p.gmAndPlayer();
	const sceneId = await probeScene(p, gm, "margin", { padding: 0.25, flags: { "fog-brush": { matchBackground: false } } });
	await gm.evaluate(async () => {
		await canvas.scene.update({ tokenVision: false });
		await canvas.draw();
	});
	await until(gm, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	await viewScene(pl, sceneId);
	await hidePause(pl);
	const d = await gm.evaluate(() => {
		const s = canvas.dimensions.sceneRect;
		// The brush's radius: the layer sets it as the tools first come up, half a grid space until then
		return { x: s.x, y: s.y, w: s.width, h: s.height, brush: canvas.fogBrush.brushSize ?? (canvas.grid.size / 2) };
	});
	// In the left margin: a stroke across it a third of the way down, and a point lower down it never touches
	const strokeY = Math.round(d.y + (d.h * 0.3));
	const stroke = [0.25, 0.5, 0.75].map((f) => ({ x: Math.round(d.x * f), y: strokeY }));
	const struck = { x: Math.round(d.x * 0.5), y: strokeY };
	const untouched = { x: Math.round(d.x * 0.5), y: Math.round(d.y + (d.h * 0.85)) };

	// Off by default: nothing saved, the margin fogged
	await fogControl(gm, "brush");
	const before = (await fogState(gm)).events;
	await dragThrough(gm, stroke);
	await gm.waitForTimeout(scaled(800));
	const off = await fogState(gm);
	const offSeen = await shownAndBare(pl, struck, [struck]);
	p.check((off.events === before) && (off.buffer === 0) && (mean(offSeen.shown[0]) <= 4),
		"off by default: a brush stroke in the margin saves nothing, and the player's margin stays fogged",
		{ before, after: off.events, buffer: off.buffer, seen: offSeen });

	// Ticked: the stroke saved, the margin bare there and fogged beside it
	await setFlags(gm, { removableMargin: true });
	await until(pl, () => canvas.ready && canvas.fogBrush?.getSetting("removableMargin") === true, null, { timeout: 20000 });
	// Both canvases drawn again (a setting that is not a look): past the draw before drawing on it
	await gm.waitForTimeout(scaled(1500));
	await until(gm, () => canvas.ready, null, { timeout: 20000 });
	await until(pl, () => canvas.ready, null, { timeout: 20000 });
	await fogControl(gm, "brush");
	await dragThrough(gm, stroke);
	const on = await untilEvents(gm, before + 1);
	await untilMask(pl, struck, CLEAR);
	// Each point read on a view of its own: they are further apart than the screen is high
	const onSeen = await shownAndBare(pl, struck, [struck]);
	const besideSeen = await shownAndBare(pl, untouched, [untouched]);
	p.check((on.events === before + 1) && near(onSeen.shown[0], onSeen.bare[0], 6) && (mean(besideSeen.shown[0]) <= 4),
		"ticked: a brush stroke in the margin is saved, and the player sees the margin bare there, fogged beside it",
		{ events: on.events, seen: onSeen, beside: besideSeen });

	// Across the map's edge: the soft edge of the stroke the same either side of it
	const edgeY = Math.round(d.y + (d.h * 0.55));
	await dragThrough(gm, [{ x: d.x - 200, y: edgeY }, { x: d.x, y: edgeY }, { x: d.x + 200, y: edgeY }]);
	await untilEvents(gm, before + 2);
	await untilMask(pl, { x: d.x, y: edgeY }, CLEAR);
	const top = edgeY - d.brush - 40;
	const margin = await shareOfBare(pl, d.x - 80, top, edgeY, 8);
	const map = await shareOfBare(pl, d.x + 80, top, edgeY, 8);
	const worst = Math.max(...margin.map((v, i) => Math.abs(v - map[i])));
	p.check((worst <= 0.08) && (margin[0] <= 0.05) && (margin.at(-1) >= 0.9),
		"a stroke across the map's edge: its soft edge the same in the margin as on the map, fog to bare",
		{ margin, map, worst });

	// The Room Tool: rooms are the map's
	await fogControl(gm, "room");
	const beforeRoom = (await fogState(gm)).events;
	await clickAt(gm, untouched);
	await gm.waitForTimeout(scaled(800));
	const room = await fogState(gm);
	p.check((room.events === beforeRoom) && (room.buffer === 0), "the Room Tool in the margin does nothing",
		{ before: beforeRoom, events: room.events, buffer: room.buffer });

	// A player's see-through fog: one layer over the margin, as over the map
	await setFlags(gm, { playerFogAlpha: 60 });
	await until(pl, () => canvas.fogBrush?.getSetting("playerFogAlpha") === 60, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(400));
	const mapPoint = { x: Math.round(d.x + (d.w * 0.5)), y: untouched.y };
	const thin = await shownAndBare(pl, untouched, [untouched]);
	const thinMap = await shownAndBare(pl, mapPoint, [mapPoint]);
	const over = (bare) => bare.map((v) => Math.round(v * 0.4));
	p.check(near(thin.shown[0], over(thin.bare[0]), 4) && near(thinMap.shown[0], over(thinMap.bare[0]), 4),
		"a player's see-through fog (black at 60%) is as dense over the margin as over the map",
		{ margin: thin, map: thinMap });
	await setFlags(gm, { playerFogAlpha: null });

	// Match the Background on, the players' fog blue: where the fog is removed from the margin, the fog's colour, the
	// margin's ground, shows
	const BLUE = [0x33, 0x66, 0x99];
	await setFlags(gm, { matchBackground: null, playerColorTint: "#336699" });
	await until(pl, () => canvas.fogBrush?.getSetting("matchBackground") === true
		&& canvas.fogBrush.colorSetting("playerColorTint") === 0x336699, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(400));
	const matched = await shownAndBare(pl, struck, [struck]);
	const matchedFog = await shownAndBare(pl, untouched, [untouched]);
	p.check(near(matched.shown[0], BLUE, 4) && near(matchedFog.shown[0], BLUE, 4),
		"with Match the Background on, fog removed from the margin shows the fog's colour, the margin's ground, as the fog "
			+ "beside it does, not the Scene's Background Color", { removed: matched, fogged: matchedFog, want: BLUE });
	await setFlags(gm, { matchBackground: false, playerColorTint: null });
	await until(pl, () => canvas.fogBrush?.getSetting("matchBackground") === false, null, { timeout: 20000 });

	// Reveal All reaches the margin; Reset fogs it again
	const corner = { x: 60, y: 60 };
	await fogControl(gm);
	await clickTool(gm, "reset");
	await dialogButton(gm, "blank");
	await untilEvents(gm, 1);
	await untilMask(pl, corner, CLEAR);
	const blank = await shownAndBare(pl, corner, [corner]);
	await clickTool(gm, "reset");
	await dialogButton(gm, "reset");
	await untilEvents(gm, 0);
	await pl.waitForTimeout(scaled(800));
	const reset = await maskAt(pl, [corner]);
	const resetSeen = await shownAndBare(pl, corner, [corner]);
	p.check(near(blank.shown[0], blank.bare[0], 6) && (mean(resetSeen.shown[0]) <= 4),
		"Reveal All removes the margin's fog too, to the canvas's corner; Reset brings it back",
		{ blank, reset, resetSeen });

	// The window: greyed out where there is no margin
	const padded = await marginBox(gm);
	await probeScene(p, gm, "margin none", { padding: 0 });
	const bare = await marginBox(gm);
	p.check((padded?.disabled === false) && (bare?.disabled === true) && (bare?.dimmed === true),
		"Fog Configuration: Tools Reach the Margin greyed out on a Scene with no padding, live on one with",
		{ padded, bare });
	// Left open while the Scene gets padding, the window follows it
	await fogControl(gm);
	await clickTool(gm, "sceneConfig");
	const open = await gm.evaluate(() => `#fog-brush-scene-config-${canvas.scene.id}`);
	await gm.waitForSelector(open, { timeout: scaled(10000) });
	await gm.evaluate(() => canvas.scene.update({ padding: 0.25 }));
	await until(gm, () => canvas.ready && (canvas.scene.padding === 0.25)
		&& (canvas.dimensions.rect.width > canvas.dimensions.sceneRect.width), null, { timeout: 20000 });
	await gm.waitForTimeout(scaled(800));
	const followed = await gm.evaluate((sel) => {
		const input = document.querySelector(`${sel} [name$=".removableMargin"]`);
		return input ? { disabled: input.disabled, dimmed: input.closest(".form-group")?.classList.contains("fog-brush-off") } : null;
	}, open);
	p.check((followed?.disabled === false) && (followed?.dimmed === false),
		"left open while padding is added to its Scene, the window no longer greys out Tools Reach the Margin", followed);
	await gm.evaluate(() => {
		for (const app of foundry.applications.instances.values()) if (app.id.startsWith("fog-brush-")) app.close({ animate: false });
	});
} catch(err) {
	await p.threw(err);
}
await p.finish();
