#!/usr/bin/env node
// dev:map: the Blurred Map fog, on a Scene whose Level shows core's setup illustration as its background,
// part of it revealed, token vision off so a player sees the map:
// - off (the default), the fog is flat colour: no blurred map, the colour at the player's fog opacity;
// - on, each client lays a small blurred copy of the background under the fog colour, its edge from the same soft
//   mask as the colour's (Soft Fog Edges on: no filter of its own), at
//   the fog opacity (a player's 1, the GM's 0.6), with the colour over it at that opacity times Darken (40%);
// - on a player's screen, under fog, the map shows with its detail gone (neighbouring pixels differ far less
//   than on the map itself) and its colours kept; where revealed, exactly what shows with the layer hidden; at
//   Darken 100, the fog colour alone;
// - each redraw frees the last blurred copy's texture;
// - Preview Player Vision: a GM controlling a player's token sees the fog at a player's opacities, and at
//   their own again on releasing it;
// - with no Fog Picture its sprite is not drawn at all; with one (core's parchment) it is drawn over the fog colour
//   and the blurred map, cut by the fog's mask,
//   sharp (Soft Fog Edges' filter is not on it), also on a Scene saved with the retired Mask Sorting Order set to
//   the colour over it;
//   on a player's screen, under fog, the picture at 100% hides the blurred map and at 50% shows half of each; with
//   Use a Fog Picture unticked it is not drawn, though its file stays chosen;
// - a Level with no background image falls back to the flat colour;
// - Soft Fog Edges on the picture: with it on, the picture is cut by a soft mask the size of the screen and is never
//   filtered itself; on the player's screen its edge at a reveal fades, at scale 1 and 0.5 (no step between
//   neighbouring pixels more than half the hard edge's), and away from the edge it is exactly as without;
// - before a GM has brought the world up to date (data version 0), a picture chosen with no Use a Fog Picture box of
//   its own is drawn, as before the box existed, on a player's canvas and on a GM's (drawn before its own load ticks
//   the box, which draws nothing again there); a GM's load ticks the box and the picture stays;
// - Match the Background with the Blurred Map and Tools Reach the Margin: beyond the canvas a player's screen shows
//   what the margin shows (the blurred copy, the Level's colour there, under the fog colour at Darken).
import {
	CLEAR, FOG, PROBE_TAG, at, hidePause, maskAt, near, pixels, probe, probeScene, reload, revealFrac, scaled, screenAt,
	screenPixel, shownAndBare, until, viewScene
} from "./lib.mjs";

const IMAGE = "ui/backgrounds/setup.webp";
const PICTURE = "ui/parchment.jpg";
const p = probe("dev:map", { watchdogMs: 600000 });

/** How much neighbouring pixels along a strip differ, per channel on average: the detail in it. */
const roughness = (px) => {
	let sum = 0;
	let n = 0;
	for (let i = 1; i < px.length; i++) {
		for (let c = 0; c < 3; c++) {
			sum += Math.abs(px[i][c] - px[i - 1][c]);
			n++;
		}
	}
	return n ? sum / n : 0;
};
const mean = (px) => [0, 1, 2].map((c) => px.reduce((s, x) => s + x[c], 0) / px.length);
const round = (xs) => xs.map((x) => Math.round(x * 100) / 100);

/** What a page's layer shows: the blurred map, if any, and the fog colour's opacity. */
const look = (page) => page.evaluate(async () => {
	// After what the canvas's ticker does before a frame (the soft mask)
	await new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(resolve));
	});
	const L = canvas.fogBrush;
	const m = L.blurredMap;
	return {
		map: m ? {
			alpha: m.alpha, inLayer: m.parent === L,
			// Its edge from the colour's soft mask (the size of the screen), with no filter of its own
			softCut: Boolean(m.mask) && (m.mask !== L.maskSprite) && (m.mask === L.fogColorLayer.mask)
				&& (m.mask.texture?.width === canvas.app.screen.width) && !m.filters?.length,
			under: m.zIndex < L.fogColorLayer.zIndex, side: Math.max(m.texture.width, m.texture.height)
		} : null,
		color: L.fogColorLayer.alpha
	};
});

/**
 * Set Fog Brush flags on the probe Scene (null drops one). The GM's canvas shows them as the window's Save does: a
 * change to the fog's look in place, anything else by drawing again.
 */
const setFlags = (gm, flags) => gm.evaluate(async (flags) => {
	for (const [key, value] of Object.entries(flags)) if (value === null) flags[key] = _del;
	await canvas.scene.update({ flags: { "fog-brush": flags } });
	if (!canvas.fogBrush.showSettingsChange(Object.keys(flags))) await canvas.draw();
}, flags);

/** Wait for a page's canvas to show a blurred map or none, and the colour at an opacity. */
const untilLook = (page, map, color) => until(page, ({ map, color }) => {
	const L = canvas.fogBrush;
	return canvas.ready && L?.fogColorLayer && (Boolean(L.blurredMap) === map)
		&& (Math.abs(L.fogColorLayer.alpha - color) < 0.01);
}, { map, color }, { timeout: 20000 });

try {
	const { gm, pl, playerId } = await p.gmAndPlayer();

	const sceneId = await probeScene(p, gm, "map");
	await gm.evaluate(() => canvas.scene.update({ tokenVision: false }));
	await until(gm, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	await gm.evaluate((src) => canvas.level.update({ "background.src": src }), IMAGE);
	// The background texture's URL is on its resource: PIXI loads an image as an ImageBitmap, which carries none.
	const shows = async (page) => {
		const ok = await until(page, () => canvas.ready
			&& Boolean(canvas.primary.background?.texture?.baseTexture?.resource?.src?.includes("setup.webp")), null, { timeout: 30000 });
		const seen = await page.evaluate(() => canvas.primary.background?.texture?.baseTexture?.resource?.src ?? null);
		return { ok: Boolean(ok), seen };
	};
	const gmShows = await shows(gm);
	p.check(gmShows.ok, `the Scene's Level shows core's setup illustration (${IMAGE})`, gmShows.seen);

	// Revealed: x 10%-50%, y 20%-80% of the Scene. R is inside it; the strips run through fog right of it.
	const reveal = await revealFrac(gm, 0.1, 0.2, 0.4, 0.6);
	p.check(reveal?.status === "committed", "a part of the Scene is revealed (through the module's API)", reveal);
	const C = await at(gm, 0.6, 0.5);
	const R = await at(gm, 0.4, 0.5);
	const F = await at(gm, 0.65, 0.5);
	const strips = [];
	for (const fy of [0.4, 0.5, 0.6]) {
		const y = (await at(gm, 0.65, fy)).y;
		strips.push(Array.from({ length: 12 }, (_, i) => ({ x: F.x + (i * 9), y })));
	}

	await viewScene(pl, sceneId);
	const plShows = await shows(pl);
	p.check(plShows.ok, "the player's canvas shows it too", plShows.seen);
	const masks = { gm: await maskAt(gm, [R, F]), player: await maskAt(pl, [R, F]) };
	p.check(masks.gm?.join() === `${CLEAR},${FOG}` && masks.player?.join() === `${CLEAR},${FOG}`, "both masks: R revealed, F fogged", masks);

	// Off, the default
	const off = { gm: await look(gm), player: await look(pl) };
	p.check(!off.gm.map && !off.player.map && near(off.player.color, 1) && near(off.gm.color, 0.6),
		"off (the default): no blurred map; the colour at the fog opacity (a player's 1, the GM's 0.6)", off);

	// On, at the defaults: Blur 50, Darken 40
	await setFlags(gm, { blurredMap: true });
	p.check(Boolean(await untilLook(pl, true, 0.4)), "switched on for the Scene, the player's canvas draws a blurred map");
	const on = { gm: await look(gm), player: await look(pl) };
	const placed = (m) => m && m.softCut && m.inLayer && m.under;
	p.check(placed(on.gm.map) && placed(on.player.map),
		"the blurred map sits in Fog Brush's layer, under the colour, its edge from the colour's soft mask", on);
	const opacities = near(on.player.map?.alpha, 1) && near(on.player.color, 0.4)
		&& near(on.gm.map?.alpha, 0.6) && near(on.gm.color, 0.24);
	p.check(opacities,
		"drawn at the fog opacity, the colour over it at that opacity times Darken 40%", on);
	p.check(on.player.map?.side <= 400 && on.gm.map?.side === on.player.map?.side,
		"blurred into a small texture (at most 400px on its longer side at Blur 50)", { gm: on.gm.map?.side, player: on.player.map?.side });
	// Opaque to its edges: the blur repeats the map's edge outward rather than fading it to nothing
	const copyEdges = await pl.evaluate(() => {
		const texture = canvas.fogBrush.blurredMap.texture;
		const { width: w, height: h } = texture;
		const alpha = ([x, y]) => canvas.app.renderer.extract.pixels(texture, new PIXI.Rectangle(x, y, 1, 1))[3];
		return [[w - 1, h >> 1], [w >> 1, h - 1], [w - 1, h - 1], [0, h >> 1], [w >> 1, 0]].map(alpha);
	});
	p.check(copyEdges.every((a) => a === 255), "the blurred copy is opaque to its edges, the map's edge repeated outward",
		copyEdges);

	// Darken 0: under fog the player sees the blurred map as it is. Only the look changes: the canvas does not draw
	// again, and the blurred copy is kept.
	await pl.evaluate(() => {
		globalThis.__fbOldMap = canvas.fogBrush.blurredMap.texture;
		globalThis.__fbDraws = 0;
		Hooks.on("canvasReady", () => globalThis.__fbDraws++);
	});
	await setFlags(gm, { blurredMapDim: 0 });
	p.check(Boolean(await untilLook(pl, true, 0)), "at Darken 0 the player's fog colour is drawn at 0");
	const sameCopy = await pl.evaluate(() => ({
		draws: globalThis.__fbDraws, same: canvas.fogBrush.blurredMap.texture === globalThis.__fbOldMap,
		valid: Boolean(globalThis.__fbOldMap?.valid)
	}));
	p.check(sameCopy.draws === 0 && sameCopy.same && sameCopy.valid, "without drawing the canvas again: the same blurred copy",
		sameCopy);

	const fog = [];
	const map = [];
	for (const strip of strips) {
		const s = await shownAndBare(pl, C, strip, { hidePause: true });
		fog.push(...s.shown);
		map.push(...s.bare);
	}
	const detail = { fog: roughness(fog), map: roughness(map) };
	const colours = { fog: round(mean(fog)), map: round(mean(map)) };
	console.log(`  note  player, under fog: detail ${detail.fog.toFixed(2)} (map ${detail.map.toFixed(2)}), mean colour ${colours.fog.join()} (map ${colours.map.join()})`);
	p.check(detail.map >= 3, "the illustration has detail where the strips run (neighbouring pixels differ)", detail);
	p.check(detail.fog <= detail.map * 0.35, "under fog the player sees the map with its detail gone", detail);
	const lit = fog.some((px) => px.some((c) => c > 12));
	const kept = near(colours.fog, colours.map, 60);
	p.check(lit && kept, "and its colours kept, not the fog colour", { lit, colours });
	const r = await shownAndBare(pl, C, [R], { hidePause: true });
	p.check(near(r.shown[0], r.bare[0], 3), "where revealed, the player sees the map itself", r);

	// Darken 100: the colour hides the blurred map
	await setFlags(gm, { blurredMapDim: 100 });
	p.check(Boolean(await untilLook(pl, true, 1)), "at Darken 100 the player's fog colour is drawn at the fog opacity");
	const dark = await pixels(pl, C, [F], { hidePause: true });
	p.check(dark[0].every((c) => c <= 3), "and under fog the player sees the fog colour alone (black)", dark);

	// Preview Player Vision, back at Darken 40
	await setFlags(gm, { blurredMapDim: null });
	await untilLook(gm, true, 0.24);
	const [tokenId] = await p.actorTokens(gm, [{ name: `${PROBE_TAG} Hero`, owner: playerId, fx: 0.3, fy: 0.5 }]);
	await until(gm, (id) => Boolean(canvas.tokens.get(id)), tokenId, { timeout: 10000 });
	// Core controls a token only on the active token layer
	await gm.evaluate((id) => {
		canvas.tokens.activate();
		canvas.tokens.get(id).control({ releaseOthers: true });
	}, tokenId);
	const preview = await look(gm);
	await gm.evaluate((id) => canvas.tokens.get(id).release(), tokenId);
	const own = await look(gm);
	p.check(near(preview.map?.alpha, 1) && near(preview.color, 0.4),
		"Preview Player Vision: controlling a player's token, the GM sees the fog at a player's opacities", preview);
	p.check(near(own.map?.alpha, 0.6) && near(own.color, 0.24), "and at their own again on releasing it", own);

	// The Fog Picture over the blurred map at Darken 40: at 100% for players, then 50%. The retired Mask Sorting
	// Order, set to the colour over the picture, as a Scene saved while it existed carries it, changes nothing.
	const strip = strips[1];
	const base = await pixels(pl, C, strip, { hidePause: true });
	const none = await pl.evaluate(() => ({ path: canvas.fogBrush.getSetting("fogImageOverlayFilePath") || null,
		visible: canvas.fogBrush.fogImageOverlayLayer.visible }));
	p.check(!none.path && (none.visible === false), "with no Fog Picture, its sprite is not drawn at all", none);
	await setFlags(gm, {
		fogPicture: true, fogImageOverlayFilePath: PICTURE, fogImageOverlayPlayerAlpha: 100, fogImageOverlayZIndex: 4000
	});
	const pictured = (page, alpha) => until(page, ({ alpha }) => {
		const s = canvas.fogBrush?.fogImageOverlayLayer;
		return canvas.ready && Boolean(s?.visible) && Boolean(s.texture?.valid)
			&& Boolean(s.texture.baseTexture?.resource?.src?.includes("parchment"))
			&& (Math.abs(s.alpha - alpha) < 0.01);
	}, { alpha }, { timeout: 30000 });
	const drawn = { player: Boolean(await pictured(pl, 1)), gm: Boolean(await pictured(gm, 0.6)) };
	p.check(drawn.player && drawn.gm, `the Fog Picture (${PICTURE}) is drawn, at a player's 100% and the GM's 60%`, drawn);
	// A new picture draws the canvas again, and the blurred copy drawn before is freed
	const freed = await pl.evaluate(() => {
		const old = globalThis.__fbOldMap;
		return { draws: globalThis.__fbDraws, valid: old?.valid, freed: !old?.baseTexture };
	});
	p.check(freed.draws >= 1 && freed.valid === false && freed.freed, "the canvas drawing again freed the last blurred copy's texture", freed);
	const picture = (page) => page.evaluate(() => {
		const L = canvas.fogBrush;
		const s = L.fogImageOverlayLayer;
		return {
			over: (s.zIndex > L.fogColorLayer.zIndex) && (s.zIndex > (L.blurredMap?.zIndex ?? -Infinity)),
			// The fog's mask, or with Soft Fog Edges on, the soft one drawn from it
			masked: (s.mask === L.maskSprite) || (s.mask?.texture instanceof PIXI.RenderTexture),
			blurred: Boolean(s.filters?.includes(L.blur)), blurEnable: L.getSetting("blurEnable")
		};
	});
	const pic = { gm: await picture(gm), player: await picture(pl) };
	p.check(pic.gm.over && pic.player.over && pic.gm.masked && pic.player.masked,
		"it sits over the fog colour and the blurred map, cut by the fog's mask, whatever the retired order says", pic);
	p.check(pic.player.blurEnable && !pic.player.blurred && !pic.gm.blurred,
		"it is drawn sharp: Soft Fog Edges (on) softens the colour, not the picture", pic);
	const full = await pixels(pl, C, strip, { hidePause: true });
	await setFlags(gm, { fogImageOverlayPlayerAlpha: 50 });
	p.check(Boolean(await pictured(pl, 0.5)), "at 50% for players, the player's picture is drawn at 0.5");
	const mix = await pixels(pl, C, strip, { hidePause: true });
	const differs = full.some((px, i) => px.some((c, k) => Math.abs(c - base[i][k]) > 20));
	const halfway = mix.every((px, i) => px.every((c, k) => Math.abs(c - ((full[i][k] + base[i][k]) / 2)) <= 6));
	console.log(`  note  player, under fog: no picture ${base[0].join()}, picture at 100% ${full[0].join()}, at 50% ${mix[0].join()}`);
	p.check(differs, "under fog, the player sees the picture at 100% instead of the blurred map", { base: base.slice(0, 3), full: full.slice(0, 3) });
	p.check(halfway, "and at 50%, half the picture and half the blurred map under it", { base: base.slice(0, 3), full: full.slice(0, 3), mix: mix.slice(0, 3) });
	// Use a Fog Picture unticked: no picture, its file still chosen
	await setFlags(gm, { fogPicture: false });
	const unticked = await until(pl, (path) => canvas.ready && (canvas.fogBrush?.getSetting("fogImageOverlayFilePath") === path)
		&& (canvas.fogBrush.fogImageOverlayLayer?.visible === false), PICTURE, { timeout: 20000 });
	p.check(Boolean(unticked), "with Use a Fog Picture unticked, the picture is not drawn, though its file stays chosen",
		await pl.evaluate(() => ({ path: canvas.fogBrush?.getSetting("fogImageOverlayFilePath"),
			visible: canvas.fogBrush?.fogImageOverlayLayer?.visible })));
	// A world brought up to this build whose GM has not loaded it yet (data version 0): a picture chosen with no box of
	// its own is drawn, as before the box existed, on a player's canvas and on a GM's (setFlags draws the GM's again,
	// as a GM's canvas is first drawn when the GM loads, before the box is ticked: the GM's own write of the box draws
	// nothing again there). A GM's load then ticks the box. (A reload comes back on the world's active Scene, never
	// the probe's: probes never activate a Scene.)
	await gm.evaluate(() => game.settings.set("fog-brush", "dataVersion", 0));
	await setFlags(gm, { fogPicture: null });
	// The player's picture opacity is still the 50% set above
	const beforeGm = Boolean(await pictured(pl, 0.5));
	const gmFirst = Boolean(await pictured(gm, 0.6));
	p.check(beforeGm && gmFirst, "before a GM has brought the world up to date, a picture chosen with no box of its own "
		+ "is drawn, as before the box existed, on a player's canvas and on the GM's", await pl.evaluate(() => ({
		version: game.settings.get("fog-brush", "dataVersion"), flag: canvas.scene.flags["fog-brush"]?.fogPicture ?? null,
		visible: canvas.fogBrush?.fogImageOverlayLayer?.visible
	})).then((player) => ({ beforeGm, player, gmFirst })));
	await reload(gm);
	await viewScene(gm, sceneId);
	const migrated = await until(gm, (id) => (game.settings.get("fog-brush", "dataVersion") === 1)
		&& (game.scenes.get(id)?.flags["fog-brush"]?.fogPicture === true), sceneId, { timeout: 30000 });
	const gmPictured = Boolean(await pictured(gm, 0.6));
	p.check(Boolean(migrated) && gmPictured, "a GM's load ticks the box (data version 1), and the picture stays drawn",
		{ migrated: Boolean(migrated), gmPictured });
	await setFlags(gm, {
		fogPicture: null, fogImageOverlayFilePath: null, fogImageOverlayPlayerAlpha: null, fogImageOverlayZIndex: null
	});

	// No background image: the flat colour
	await gm.evaluate(() => canvas.level.update({ "background.src": null }));
	p.check(Boolean(await untilLook(pl, false, 1)), "a Level with no background image falls back to the flat colour", await look(pl));

	// Soft Fog Edges on the Fog Picture, over the flat colour: the picture at 100% for players, read on the player's
	// screen along a line across the revealed box's right edge (x 50%), and along the strip in fog, with Soft Fog
	// Edges on (the default) and then off.
	await setFlags(gm, { fogPicture: true, fogImageOverlayFilePath: PICTURE, fogImageOverlayPlayerAlpha: 100 });
	await pictured(pl, 1);
	const E = await at(gm, 0.5, 0.5);
	/** Colours every 2 screen pixels across the edge, the view centred on it at `scale`. */
	const across = async (scale) => {
		await pl.evaluate(({ x, y, scale }) => canvas.pan({ x, y, scale }), { ...E, scale });
		await pl.waitForTimeout(scaled(400));
		const out = [];
		for (let i = -15; i <= 15; i++) out.push(await screenPixel(pl, { x: E.x + ((i * 2) / scale), y: E.y }));
		return out;
	};
	/** The largest change in brightness between neighbouring samples. */
	const step = (line) => Math.max(...line.slice(1).map((px, i) => Math.abs(
		(px[0] + px[1] + px[2]) - (line[i][0] + line[i][1] + line[i][2])) / 3));
	const softMask = await pl.evaluate(() => {
		const L = canvas.fogBrush;
		const s = L.fogImageOverlayLayer;
		const m = s.mask;
		return {
			soft: Boolean(m) && (m !== L.maskSprite) && (m.texture instanceof PIXI.RenderTexture)
				&& (m.texture.width === canvas.app.screen.width) && (m.texture.height === canvas.app.screen.height),
			filtered: Boolean(s.filters?.length), blurEnable: L.getSetting("blurEnable")
		};
	});
	const soft = { one: await across(1), half: await across(0.5) };
	const fogSoft = await pixels(pl, C, strip, { hidePause: true });
	await setFlags(gm, { blurEnable: false });
	await until(pl, () => canvas.ready && (canvas.fogBrush?.getSetting("blurEnable") === false)
		&& Boolean(canvas.fogBrush.fogImageOverlayLayer?.visible), null, { timeout: 30000 });
	await pictured(pl, 1);
	const hard = { one: await across(1), half: await across(0.5) };
	const fogHard = await pixels(pl, C, strip, { hidePause: true });
	const steps = {
		soft: { one: step(soft.one), half: step(soft.half) }, hard: { one: step(hard.one), half: step(hard.half) }
	};
	console.log(`  note  player, the picture's edge: largest step soft ${steps.soft.one.toFixed(1)}/${steps.soft.half.toFixed(1)}, hard ${steps.hard.one.toFixed(1)}/${steps.hard.half.toFixed(1)} (scale 1/0.5)`);
	p.check(softMask.blurEnable && softMask.soft && !softMask.filtered,
		"with Soft Fog Edges on, the picture is cut by a soft mask the size of the screen and is never filtered itself", softMask);
	p.check((steps.hard.one >= 40) && (steps.hard.half >= 40)
		&& (steps.soft.one <= steps.hard.one / 2) && (steps.soft.half <= steps.hard.half / 2),
	"its edge at a reveal fades on the player's screen, at scale 1 and 0.5 (no step more than half the hard edge's)",
	{ steps, soft: soft.one, hard: hard.one });
	p.check(near(fogSoft.flat(), fogHard.flat(), 3), "away from the edge, the picture is exactly as without Soft Fog Edges",
		{ soft: fogSoft.slice(0, 3), hard: fogHard.slice(0, 3) });
	await setFlags(gm, {
		blurEnable: null, fogPicture: null, fogImageOverlayFilePath: null, fogImageOverlayPlayerAlpha: null
	});

	// Match the Background over a Blurred Map margin: with Tools Reach the Margin ticked, the margin shows the blurred
	// copy (the Level's colour there) under the fog colour at Darken; beyond the canvas shows the same
	await gm.evaluate((src) => canvas.level.update({ "background.src": src }), IMAGE);
	await gm.evaluate(() => canvas.scene.update({ padding: 0.25 }));
	await setFlags(gm, { removableMargin: true });
	const reached = await until(pl, () => canvas.ready && (canvas.fogBrush?.getSetting("removableMargin") === true)
		&& Boolean(canvas.fogBrush.blurredMap) && (canvas.dimensions.rect.width > canvas.dimensions.sceneRect.width),
	null, { timeout: 30000 });
	await hidePause(pl);
	const edge = await pl.evaluate(() => {
		const { rect, sceneRect } = canvas.dimensions;
		return { x: rect.x, y: sceneRect.y + (sceneRect.height / 2) };
	});
	await screenAt(pl, { x: edge.x + 150, y: edge.y });
	await pl.waitForTimeout(scaled(600));
	const marginPx = await screenPixel(pl, { x: edge.x + 60, y: edge.y });
	const beyondPx = await screenPixel(pl, { x: edge.x - 150, y: edge.y });
	p.check(Boolean(reached) && near(marginPx, beyondPx, 6), "with the Blurred Map and Tools Reach the Margin, beyond "
		+ "the canvas the player's screen shows what its margin shows (Match the Background)", { marginPx, beyondPx });
	await setFlags(gm, { removableMargin: null });
} catch(err) {
	await p.threw(err);
}
await p.finish();
