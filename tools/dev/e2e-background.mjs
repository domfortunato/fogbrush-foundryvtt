#!/usr/bin/env node
// dev:background: Match the Background, on a Scene with padding, no map image and token vision off, the players' fog
// #0c0e16 (opaque) and the GM's #402010 at 60%:
// - on by default: the ground under the margin's fog is the fog's own colour, so the GM's see-through margin shows the
//   GM's fog colour itself, not 60% of it over the Scene's Background Color; beyond the canvas each screen shows what
//   its margin shows, the renderer's clear colour and the screen alike: the players' fog colour on the player's
//   screen, the GM's on the GM's;
// - a Drawing placed in the margin still shows through the GM's fog: the ground lies under what is placed there;
// - where the fog is removed from the map (see-through here: no image), the Scene's own Background Color, not the
//   fog's;
// - the GM in Player View gets the players' colour, and the GM's own again after, without a canvas draw;
// - at darkness, the GM's margin and the colour beyond the canvas still match;
// - Match the Background off for the Scene: Foundry's own background colour (the Level's), the GM's margin the GM's
//   fog at 60% over it again, without a canvas draw; on again, the fog's;
// - with a Fog Texture, the colour the clouds and the fog make on the whole: the fog colour with the cloud colour over
//   it as much as the Scene's cloud texture covers, and at half strength half as much, without a canvas draw;
// - the fog switched off for the Scene: Foundry's own colour;
// - the Level's saved background colour never changes;
// - while the canvas draws again (Foundry showing a snapshot of the last frame meanwhile), beyond the canvas still
//   shows the fog's colour, not the Level's;
// - Foundry's dark line around the canvas does not stand between the GM's see-through margin and the colour beyond.
import {
	CLEAR, at, clickTool, fogControl, hidePause, near, pngFirstPixel, probe, probeScene, revealFrac, scaled, screenAt,
	screenPixel, until, untilMask, viewScene
} from "./lib.mjs";

const p = probe("dev:background", { watchdogMs: 300000 });
/** A 1x1 PNG: the texture a canvas draw is made to wait for. */
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const PLAYER_FOG = 0x0c0e16;
const GM_FOG = 0x402010;
const CLOUDS = 0x343a4a;
const rgb = (n) => [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const hex = (n) => `#${n.toString(16).padStart(6, "0")}`;
/** A colour drawn over another at an opacity. */
const over = (under, colour, alpha) => {
	const [r, g, b] = rgb(under).map((v, i) => Math.round((v * (1 - alpha)) + (rgb(colour)[i] * alpha)));
	return (r << 16) | (g << 8) | b;
};

/**
 * Set Fog Brush flags on the probe Scene (null drops one). The GM's canvas shows them as the window's Save does: a
 * change to the fog's look in place, anything else by drawing again.
 */
const setFlags = (gm, flags) => gm.evaluate(async (flags) => {
	for (const [key, value] of Object.entries(flags)) if (value === null) flags[key] = _del;
	await canvas.scene.update({ flags: { "fog-brush": flags } });
	if (!canvas.fogBrush.showSettingsChange(Object.keys(flags))) await canvas.draw();
}, flags);

/** Count this page's canvas draws from now on. */
const countDraws = (page) => page.evaluate(() => {
	globalThis.__fbDraws = 0;
	globalThis.__fbDrawHook ??= Hooks.on("canvasReady", () => globalThis.__fbDraws++);
});
const draws = (page) => page.evaluate(() => globalThis.__fbDraws ?? null);

/**
 * What a page shows beyond the canvas: the renderer's clear colour, a pixel of the screen left of the canvas, one of the
 * margin (the padding) beside it, and the Level's own colour, as Foundry has it and as saved.
 */
const beyond = async (page) => {
	await hidePause(page);
	const d = await page.evaluate(() => {
		const { rect, sceneRect } = canvas.dimensions;
		return { x: rect.x, y: sceneRect.y + (sceneRect.height / 2), margin: sceneRect.x };
	});
	// At scale 1 with the canvas's left edge left of the screen's middle, what lies left of it is beyond the canvas
	await screenAt(page, { x: d.x + 150, y: d.y });
	await page.waitForTimeout(scaled(400));
	const screen = await screenPixel(page, { x: d.x - 150, y: d.y });
	const margin = await screenPixel(page, { x: d.x + ((d.margin - d.x) / 2), y: d.y });
	return page.evaluate(({ screen, margin }) => ({
		renderer: new PIXI.Color(canvas.app.renderer.background.color).toNumber(),
		level: Number(canvas.level.background.color), saved: canvas.level._source.background.color, screen, margin
	}), { screen, margin });
};

/** Whether what a page shows beyond the canvas is a colour: the renderer's within 2, the screen's within 3. */
const shows = (seen, colour) => near(rgb(seen.renderer), rgb(colour), 2) && near(seen.screen, rgb(colour), 3);

try {
	const { gm, pl } = await p.gmAndPlayer();
	const sceneId = await probeScene(p, gm, "background", {
		padding: 0.25,
		flags: { "fog-brush": { playerColorTint: hex(PLAYER_FOG), gmColorTint: hex(GM_FOG), gmColorAlpha: 60 } }
	});
	// Drawn again: core works the Scene's colours out (token vision's daylight among them) only as it draws
	await gm.evaluate(async () => {
		await canvas.scene.update({ tokenVision: false });
		await canvas.draw();
	});
	await until(gm, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	await viewScene(pl, sceneId);
	const savedBefore = await gm.evaluate(() => canvas.level._source.background.color);
	const level = await gm.evaluate(() => Number(canvas.level.background.color));
	// The GM's fog drawn over a ground of its own colour: that colour, at any opacity
	const gmWant = GM_FOG;

	// On by default: each screen the fog's colour as its user sees it
	const player = await beyond(pl);
	p.check(shows(player, PLAYER_FOG),
		"on by default: beyond the canvas the player's screen shows the players' fog colour, renderer and screen alike",
		{ ...player, renderer: hex(player.renderer), want: hex(PLAYER_FOG) });
	const gmSees = await beyond(gm);
	p.check(near(gmSees.margin, rgb(GM_FOG), 4),
		"the GM's see-through margin shows the GM's fog colour itself, not 60% of it over the Scene's Background Color: "
			+ "the ground under the margin's fog is the fog's colour",
		{ margin: gmSees.margin, want: hex(GM_FOG), over: hex(over(level, GM_FOG, 0.6)) });
	p.check(shows(gmSees, gmWant) && near(gmSees.margin, gmSees.screen, 4),
		"and beyond the canvas the GM's screen shows that colour too, renderer and screen alike",
		{ ...gmSees, renderer: hex(gmSees.renderer), want: hex(gmWant) });
	// Foundry's line around the canvas (4 pixels of 75% black just outside it) stays under the colour beyond
	const border = await gm.evaluate(() => {
		const { rect, sceneRect } = canvas.dimensions;
		return { x: rect.x, y: sceneRect.y + (sceneRect.height / 2) };
	});
	const line = [];
	for (const dx of [1, 2, 3]) line.push(await screenPixel(gm, { x: border.x - dx, y: border.y }));
	p.check(line.every((px) => near(px, gmSees.screen, 6)),
		"no dark line at the canvas's edge between the GM's see-through margin and the matching colour beyond it",
		{ line, beyond: gmSees.screen });

	// A canvas draw, held up by a texture it waits for: Foundry shows a snapshot of the last frame meanwhile, taken
	// over the Level's colour; beyond the canvas it shows the fog's colour all the same
	const slow = "**/fog-brush-probe-slow.png";
	await pl.route(slow, async (route) => {
		await new Promise((resolve) => {
			setTimeout(resolve, scaled(5000));
		});
		await route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(PNG_1PX, "base64") });
	});
	await beyond(pl);
	const spot = await pl.evaluate(() => {
		const { rect, sceneRect } = canvas.dimensions;
		return canvas.clientCoordinatesFromCanvas({ x: rect.x - 150, y: sceneRect.y + (sceneRect.height / 2) });
	});
	await pl.evaluate(() => {
		Hooks.once("canvasInit", () => canvas.loadTexturesOptions.additionalSources.push("fog-brush-probe-slow.png"));
		canvas.draw();
	});
	await pl.waitForTimeout(scaled(2000));
	const drawing = await pl.evaluate(() => !canvas.ready);
	const during = pngFirstPixel(await pl.screenshot({
		clip: { x: Math.round(spot.x), y: Math.round(spot.y), width: 1, height: 1 }
	}));
	await until(pl, () => canvas.ready, null, { timeout: 30000 });
	await pl.unroute(slow);
	await pl.waitForTimeout(scaled(500));
	p.check(drawing && near(during, rgb(PLAYER_FOG), 3),
		"while the canvas draws again, beyond the canvas still shows the players' fog colour, not the Level's",
		{ drawing, during, want: hex(PLAYER_FOG), level: hex(level) });

	// Fog removed from the map, see-through here: the Scene's own colour shows there, not the fog's
	await revealFrac(gm, 0.4, 0.4, 0.2, 0.2);
	await untilMask(pl, await at(pl, 0.5, 0.5), CLEAR);
	await hidePause(pl);
	const middle = await at(pl, 0.5, 0.5);
	await screenAt(pl, middle);
	// Past the fade a GM's change may make on a player's screen (Fade Fog Changes)
	await pl.waitForTimeout(scaled(2500));
	const removed = await screenPixel(pl, middle);
	p.check(near(removed, rgb(level), 4),
		"where the fog is removed from a see-through map, the Scene's own Background Color shows, not the fog's",
		{ removed, level: hex(level), fog: hex(PLAYER_FOG) });

	// Player View: the players' colour, then the GM's again, in place
	await fogControl(gm);
	await countDraws(gm);
	await clickTool(gm, "playerView");
	await until(gm, () => canvas.fogBrush.playerView === true);
	await gm.waitForTimeout(scaled(300));
	const asPlayer = await beyond(gm);
	await clickTool(gm, "playerView");
	await until(gm, () => canvas.fogBrush.playerView === false);
	await gm.waitForTimeout(scaled(300));
	const asGm = await beyond(gm);
	const viewDraws = await draws(gm);
	p.check(shows(asPlayer, PLAYER_FOG) && shows(asGm, gmWant) && (viewDraws === 0),
		"the GM in Player View gets the players' colour, and the GM's own after, without a canvas draw",
		{ asPlayer: hex(asPlayer.renderer), asGm: hex(asGm.renderer), viewDraws });

	// A Drawing in the margin, solid white: it shows through the GM's 60% fog, the ground under it
	const drawingId = await gm.evaluate(async ({ x, y }) => {
		const [drawing] = await canvas.scene.createEmbeddedDocuments("Drawing", [{
			x: x + 300, y: y - 50, shape: { type: "r", width: 100, height: 100 },
			fillType: CONST.DRAWING_FILL_TYPES.SOLID, fillColor: "#ffffff", fillAlpha: 1, strokeWidth: 0
		}]);
		return drawing.id;
	}, border);
	await until(gm, (id) => Boolean(canvas.drawings.get(id)?.shape), drawingId, { timeout: 20000 });
	await gm.waitForTimeout(scaled(500));
	const drawn = await screenPixel(gm, { x: border.x + 350, y: border.y });
	const drawnWant = over(0xffffff, GM_FOG, 0.6);
	p.check(near(drawn, rgb(drawnWant), 4),
		"a white Drawing in the margin still shows through the GM's 60% fog: the margin's ground lies under what is placed "
			+ "there", { drawn, want: hex(drawnWant) });
	await gm.evaluate((id) => canvas.scene.deleteEmbeddedDocuments("Drawing", [id]), drawingId);

	// At darkness: the GM's margin and the colour beyond it still match (no animation: the Scene's colours at once)
	await gm.evaluate(() => canvas.scene.update({ "environment.darknessLevel": 1 }));
	await until(gm, () => canvas.environment.darknessLevel === 1, null, { timeout: 20000 });
	await gm.waitForTimeout(scaled(800));
	const dark = await beyond(gm);
	await gm.evaluate(() => canvas.scene.update({ "environment.darknessLevel": 0 }));
	await until(gm, () => canvas.environment.darknessLevel === 0, null, { timeout: 20000 });
	await gm.waitForTimeout(scaled(800));
	p.check(near(dark.margin, dark.screen, 4), "at darkness, the GM's margin and the colour beyond the canvas still match",
		{ margin: dark.margin, beyond: dark.screen, renderer: hex(dark.renderer), daylight: gmSees.margin });

	// Match the Background off: Foundry's own colour; on again, the fog's
	await countDraws(pl);
	await setFlags(gm, { matchBackground: false });
	await until(pl, () => canvas.fogBrush.getSetting("matchBackground") === false, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(300));
	const off = await beyond(pl);
	const offGm = await beyond(gm);
	await setFlags(gm, { matchBackground: null });
	await until(pl, () => canvas.fogBrush.getSetting("matchBackground") === true, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(300));
	const onAgain = await beyond(pl);
	const offDraws = await draws(pl);
	p.check(shows(off, off.level) && shows(onAgain, PLAYER_FOG) && (offDraws === 0),
		"Match the Background off for the Scene: Foundry's own background colour; on again, the fog's; no canvas draw",
		{ off: hex(off.renderer), level: hex(off.level), onAgain: hex(onAgain.renderer), offDraws });
	const offMargin = over(level, GM_FOG, 0.6);
	p.check(near(offGm.margin, rgb(offMargin), 4) && shows(offGm, offGm.level),
		"and off, the GM's margin is the GM's fog at 60% over the Scene's Background Color again, beyond it Foundry's colour",
		{ margin: offGm.margin, want: hex(offMargin), renderer: hex(offGm.renderer), level: hex(offGm.level) });

	// A Fog Texture: the fog colour with the cloud colour over it as much as the Scene's texture covers
	await setFlags(gm, { clouds: true });
	await until(pl, () => canvas.ready && canvas.fogBrush?.clouds, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(300));
	const cover = await pl.evaluate(() => {
		const source = canvas.fogBrush.clouds.texture.baseTexture.resource.source;
		const data = source.getContext("2d").getImageData(0, 0, source.width, source.height).data;
		let sum = 0;
		for (let i = 3; i < data.length; i += 4) sum += data[i];
		return sum / (data.length / 4) / 255;
	});
	const blend = (k) => {
		const [a, b] = [rgb(PLAYER_FOG), rgb(CLOUDS)];
		const [r, g, bl] = a.map((v, i) => Math.round((v * (1 - k)) + (b[i] * k)));
		return (r << 16) | (g << 8) | bl;
	};
	const clouded = await beyond(pl);
	p.check(shows(clouded, blend(cover)),
		"with a Fog Texture, the colour the fog and its clouds make on the whole: the cloud colour over the fog colour as "
			+ "much as the Scene's texture covers", { cover, seen: hex(clouded.renderer), want: hex(blend(cover)) });
	await countDraws(pl);
	await setFlags(gm, { cloudsStrength: 50 });
	await until(pl, () => canvas.fogBrush.clouds?.alpha === 0.5, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(300));
	const half = await beyond(pl);
	const halfDraws = await draws(pl);
	p.check(shows(half, blend(cover / 2)) && (halfDraws === 0),
		"at half strength, half as much, without a canvas draw",
		{ seen: hex(half.renderer), want: hex(blend(cover / 2)), halfDraws });

	// The fog off for the Scene: Foundry's own colour
	await setFlags(gm, { visible: false });
	await until(pl, () => canvas.fogBrush.visible === false, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(300));
	const fogOff = await beyond(pl);
	p.check(shows(fogOff, fogOff.level), "the fog switched off for the Scene: Foundry's own background colour",
		{ seen: hex(fogOff.renderer), level: hex(fogOff.level) });
	const savedAfter = await gm.evaluate(() => canvas.level._source.background.color);
	p.check(savedAfter === savedBefore, "the Level's saved background colour never changed", { savedBefore, savedAfter });
} catch(err) {
	await p.threw(err);
}
await p.finish();
