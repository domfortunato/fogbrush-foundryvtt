#!/usr/bin/env node
// dev:clouds: the Cloud Fog, on a Scene with padding, part of it revealed, token vision off, and the fog the
// banner's: #0c0e16, opaque for the GM as for the player (so both screens can be compared pixel for pixel):
// - off (the default), no clouds on either canvas, and the fog is flat;
// - on, each canvas lays the clouds in Fog Brush's layer, over the fog colour and under the Fog Picture, cut by the
//   fog's mask, its edge from the soft mask Soft Fog Edges draws (no filter of its own), and over the padding one per
//   band of the padding fog; the same
//   clouds on both screens (the texture's pixels, its size and where it starts: the canvas's origin);
// - under fog, the clouds vary the fog and stay between the fog colour and the cloud colour, the same on the GM's
//   screen as the player's; the padding is clouded too; the revealed map is untouched;
// - their colour and strength change in place, without a canvas draw;
// - Drift moves them, mostly east, about half a grid space a second at 100, map and padding together; at 0 they
//   stay still;
// - off again: no clouds, and the Scene's texture is kept for its next draw, which uses it again;
// - the Space pattern: the clouds' texture as its nebula, its edge softened as the clouds' is, and stars: points of light over
//   it, sharp (no filter: cut by the soft mask Soft Fog Edges draws), over the padding too, from a texture of their own
//   laid from the canvas's origin; brighter than the nebula on the player's screen, and none where the map is revealed;
// - Space's second colour lays a second nebula texture over the first (map and padding), at the same strength, size
//   and origin, in its own colour; with nothing moving, the player's canvas runs no blur a frame for any of them;
// - with the Blurred Map ticked too, Cloud Fog wins: no blurred map, the colour at the fog's opacity, the clouds and
//   stars at their strength, the player's fog as it was; Cloud Fog off, the Blurred Map comes back;
// - the Clouds pattern with a second colour set: one layer of clouds and no stars;
// - the Stone pattern: a texture of its own (the same on both screens), drawn as the clouds are but sharp (no filter:
//   cut by the soft mask), at half their scale, laid from the canvas's origin and still at Drift 100, in one colour
//   though a second is set; under fog the player sees it between the fog colour and its colour, the GM the same at the
//   same points, and where revealed the map itself;
// - the Earth pattern: a texture of its own again, sharp, at the clouds' scale, still, between the two colours.
import {
	at, blurPasses, hidePause, near, pixels, probe, probeScene, revealFrac, scaled, screenAt, screenBlock, shownAndBare,
	until, viewScene
} from "./lib.mjs";

const p = probe("dev:clouds", { watchdogMs: 300000 });
const FOG_COLOUR = [12, 14, 22];
const CLOUD_COLOUR = [52, 58, 74];

/**
 * Set Fog Brush flags on the probe Scene (null drops one). The GM's canvas shows them as the window's Save does: a
 * change to the fog's look in place, anything else by drawing again.
 */
const setFlags = (gm, flags) => gm.evaluate(async (flags) => {
	for (const [key, value] of Object.entries(flags)) if (value === null) flags[key] = _del;
	await canvas.scene.update({ flags: { "fog-brush": flags } });
	if (!canvas.fogBrush.showSettingsChange(Object.keys(flags))) await canvas.draw();
}, flags);

/** What a page's layer holds of the clouds. `origin` is where the texture starts, in canvas coordinates. */
const look = (page) => page.evaluate(async () => {
	await new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(resolve));
	});
	const L = canvas.fogBrush;
	// Its edge from the soft mask Soft Fog Edges draws (the size of the screen, the colour's own), no filter of its own
	const softCut = (s) => Boolean(s?.mask) && (s.mask !== L.maskSprite) && (s.mask === L.fogColorLayer.mask)
		&& (s.mask.texture?.width === canvas.app.screen.width) && !s.filters?.length;
	const one = (s) => (s ? {
		alpha: s.alpha, tint: new PIXI.Color(s.tint).toNumber(), scale: s.tileScale.x,
		origin: [s.tilePosition.x + s.x, s.tilePosition.y + s.y], tiling: s instanceof PIXI.TilingSprite,
		inLayer: s.parent === L
	} : null);
	const c = L.clouds;
	const pc = L.paddingClouds;
	const bands = pc?.children ?? [];
	// The padding fog's rectangles, which the padding's clouds should cover band for band
	const rects = L.paddingFog?.geometry.graphicsData.map((d) => d.shape) ?? [];
	const same = (a, b) => ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 1e-6);
	const origins = bands.map((b) => one(b).origin);
	return {
		clouds: c ? {
			...one(c), softCut: softCut(c),
			over: c.zIndex > L.fogColorLayer.zIndex, under: c.zIndex < L.fogImageOverlayLayer.zIndex
		} : null,
		padding: pc ? {
			alpha: pc.alpha, tint: bands.length ? new PIXI.Color(bands[0].tint).toNumber() : null,
			tints: new Set(bands.map((b) => new PIXI.Color(b.tint).toNumber())).size,
			scale: bands[0]?.tileScale.x,
			// One origin for every band, or none
			origin: origins.every((o) => o.every((v, i) => Math.abs(v - origins[0][i]) < 1e-6)) ? origins[0] : null,
			tiling: (bands.length > 0) && bands.every((b) => b instanceof PIXI.TilingSprite), inLayer: pc.parent === L,
			shaped: (rects.length > 0) && (bands.length === rects.length) && bands.every((b, i) => same(b, rects[i])),
			sameTexture: bands.every((b) => b.texture === c?.texture), overPaddingFog: pc.zIndex > L.paddingFog.zIndex
		} : null
	};
});

/** The clouds' alpha in their texture at a few texture pixels: the same clouds on every client. */
const textureAlpha = (page) => page.evaluate(() => {
	const source = canvas.fogBrush.clouds?.texture?.baseTexture?.resource?.source;
	if (!source?.getContext) return null;
	const context = source.getContext("2d");
	return [[3, 7], [100, 40], [200, 300], [311, 111], [400, 480], [64, 256], [500, 5], [256, 256]]
		.map(([x, y]) => context.getImageData(x, y, 1, 1).data[3]);
});

const brightness = (px) => Math.round((px[0] + px[1] + px[2]) / 3);
const spread = (px) => Math.max(...px.map(brightness)) - Math.min(...px.map(brightness));
const between = (px, lo, hi, tol = 3) => px.every((c) => c.every((v, i) => (v >= lo[i] - tol) && (v <= hi[i] + tol)));

try {
	const { gm, pl } = await p.gmAndPlayer();

	const sceneId = await probeScene(p, gm, "clouds", {
		padding: 0.25,
		flags: { "fog-brush": { playerColorTint: "#0c0e16", gmColorTint: "#0c0e16", gmColorAlpha: 100 } }
	});
	await gm.evaluate(() => canvas.scene.update({ tokenVision: false }));
	await until(gm, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	const geometry = await gm.evaluate(() => {
		const { rect, sceneRect: s, size } = canvas.dimensions;
		return { padded: (rect.width > s.width) && (s.y - rect.y > 200), x: s.x, y: s.y, size };
	});
	p.check(geometry.padded && (geometry.size === 100), "the Scene has padding around the map, and 100 px grid spaces", geometry);
	// Revealed: x 5%-30%, y 10%-40% of the Scene. Three strips run through fog well away from it; one through the
	// padding above the map.
	const reveal = await revealFrac(gm, 0.05, 0.1, 0.25, 0.3);
	p.check(reveal?.status === "committed", "a part of the Scene is revealed", reveal);
	const R = await at(gm, 0.15, 0.25);
	const centre = await at(gm, 0.55, 0.6);
	const strips = [];
	for (const fy of [0.45, 0.6, 0.75]) {
		const { x, y } = await at(gm, 0.45, fy);
		strips.push(...Array.from({ length: 40 }, (_, i) => ({ x: x + (i * 10), y })));
	}
	// The padding read over 700 px on three rows: the clouds' shape comes from the Scene's id, new each run, and one
	// 400 px strip lay in a patch of clear sky about one time in forty (a patch this size, one in two thousand)
	const padCentre = { x: geometry.x + 800, y: geometry.y - 125 };
	const padStrip = [-190, -150, -60].flatMap((dy) => Array.from({ length: 36 }, (_, i) => ({
		x: geometry.x + 450 + (i * 20), y: geometry.y + dy
	})));
	await viewScene(pl, sceneId);
	const read = async (page) => ({
		fog: await pixels(page, centre, strips, { hidePause: true }),
		padding: await pixels(page, padCentre, padStrip, { hidePause: true })
	});

	// Off, the default
	const off = { gm: await look(gm), player: await look(pl), fog: await read(pl) };
	p.check(!off.gm.clouds && !off.player.clouds && !off.gm.padding && !off.player.padding,
		"off (the default): no clouds on either canvas", { gm: off.gm, player: off.player });
	p.check((spread(off.fog.fog) <= 2) && near(off.fog.fog[0], FOG_COLOUR, 3),
		"and the player's fog is flat: the fog colour", { spread: spread(off.fog.fog), first: off.fog.fog[0] });

	// On, at the defaults: the cloud colour #343a4a, Strength 100, Size 50, Drift 0 (switching them on draws the
	// canvas; what follows is counted from here)
	await setFlags(gm, { clouds: true });
	p.check(Boolean(await until(pl, () => canvas.ready && canvas.fogBrush?.clouds, null, { timeout: 20000 })),
		"switched on for the Scene, the player's canvas draws clouds");
	await until(gm, () => canvas.ready && canvas.fogBrush?.clouds, null, { timeout: 20000 });
	const on = { gm: await look(gm), player: await look(pl) };
	const placed = (l) => l.clouds?.tiling && l.clouds.inLayer && l.clouds.softCut && l.clouds.over
		&& l.clouds.under && l.padding?.tiling && l.padding.inLayer && l.padding.shaped && l.padding.sameTexture
		&& l.padding.overPaddingFog;
	p.check(placed(on.gm) && placed(on.player),
		"in Fog Brush's layer, over the colour and under the Fog Picture, its edge from the colour's soft mask; and over "
		+ "the padding, band for band on the padding fog's rectangles, from the same texture", on);
	// The largest billows three grid spaces (300 px) wide, eight of them to the 512 px texture
	const size = (l) => near(l.clouds?.scale, 4.6875, 1e-6) && near(l.padding?.scale, 4.6875, 1e-6);
	const origin = (l) => near(l.clouds?.origin, [0, 0], 1e-6) && near(l.padding?.origin, [0, 0], 1e-6);
	const tone = (l) => (l.clouds?.tint === 0x343a4a) && (l.padding?.tint === 0x343a4a) && (l.padding.tints === 1)
		&& near(l.clouds.alpha, 1) && near(l.padding.alpha, 1);
	p.check([on.gm, on.player].every((l) => size(l) && origin(l) && tone(l)),
		"both canvases: the cloud colour at full strength, billows three grid spaces wide, laid from the canvas's "
		+ "origin, map and padding alike", on);
	const textures = { gm: await textureAlpha(gm), player: await textureAlpha(pl) };
	p.check(Array.isArray(textures.gm) && (textures.gm.join() === textures.player?.join())
		&& (new Set(textures.gm).size > 2), "the GM's and the player's clouds are the same texture", textures);

	const onPl = await read(pl);
	const onGm = await read(gm);
	console.log(`  note  player, under fog: spread ${spread(onPl.fog)}, brightest ${Math.max(...onPl.fog.map(brightness))}; `
		+ `padding spread ${spread(onPl.padding)}`);
	p.check((spread(onPl.fog) >= 10) && between(onPl.fog, FOG_COLOUR, CLOUD_COLOUR),
		"under fog the player sees clouds: the fog varies, between the fog colour and the cloud colour",
		{ spread: spread(onPl.fog), sample: onPl.fog.slice(0, 6) });
	p.check((spread(onPl.padding) >= 6) && between(onPl.padding, FOG_COLOUR, CLOUD_COLOUR),
		"and the padding is clouded too", { spread: spread(onPl.padding), sample: onPl.padding.slice(0, 6) });
	const same = [...onGm.fog, ...onGm.padding].every((px, i) => near(px, [...onPl.fog, ...onPl.padding][i], 3));
	p.check(same, "the GM's screen shows the same clouds at the same points, map and padding",
		{ gm: onGm.fog.slice(0, 4), player: onPl.fog.slice(0, 4) });
	const r = await shownAndBare(pl, R, [R], { hidePause: true });
	p.check(near(r.shown[0], r.bare[0], 3), "where revealed, the player sees the map itself, no clouds", r);

	// Colour and strength, in place: no canvas draws from here until the clouds are switched off
	await pl.evaluate(() => {
		globalThis.__fbTexture = canvas.fogBrush.clouds.texture;
		globalThis.__fbDraws = 0;
		Hooks.on("canvasReady", () => globalThis.__fbDraws++);
	});
	await setFlags(gm, { cloudsColor: "#ff0000", cloudsStrength: 50 });
	await until(pl, () => canvas.fogBrush.clouds?.alpha === 0.5, null, { timeout: 20000 });
	const changed = { look: await look(pl), draws: await pl.evaluate(() => globalThis.__fbDraws) };
	const red = await pixels(pl, centre, strips, { hidePause: true });
	const redder = red.filter((px, i) => px[0] - onPl.fog[i][0] >= 6).length;
	p.check((changed.look.clouds?.tint === 0xff0000) && near(changed.look.clouds?.alpha, 0.5)
		&& near(changed.look.padding?.alpha, 0.5) && (changed.draws === 0) && (redder >= 5),
	"red at half strength: shown in place, without drawing the canvas again", { ...changed, redder });
	await setFlags(gm, { cloudsColor: null, cloudsStrength: null });

	// Drift
	const origins = async () => {
		const l = await look(pl);
		return { map: l.clouds?.origin, padding: l.padding?.origin };
	};
	await setFlags(gm, { cloudsDrift: 100 });
	await until(pl, () => canvas.fogBrush.paddingClouds && (canvas.fogBrush.clouds?.tilePosition.x > 0), null,
		{ timeout: 20000 });
	const d0 = await origins();
	await pl.waitForTimeout(1000);
	const d1 = await origins();
	const dx = d1.map[0] - d0.map[0];
	const dy = d1.map[1] - d0.map[1];
	console.log(`  note  drift over 1 s: ${dx.toFixed(1)}, ${dy.toFixed(1)} px`);
	p.check((dx > 20) && (dx < 150) && (dy > 0) && (dy < dx) && near(d1.map, d1.padding, 1e-6),
		"Drift 100 moves the clouds mostly east, about half a grid space a second, map and padding together",
		{ d0, d1 });
	await setFlags(gm, { cloudsDrift: null });
	await pl.waitForTimeout(scaled(300));
	const s0 = await origins();
	await pl.waitForTimeout(1000);
	const s1 = await origins();
	const draws = await pl.evaluate(() => globalThis.__fbDraws);
	p.check(near(s0.map, s1.map, 1e-9) && near(s0.padding, s1.padding, 1e-9) && (draws === 0),
		"at Drift 0 they stay still, and no change so far drew the canvas again", { s0, s1, draws });

	// Off again, then on: the texture is kept and used again
	await setFlags(gm, { clouds: false });
	await until(pl, () => canvas.ready && canvas.fogBrush?.fogColorLayer && !canvas.fogBrush.clouds, null,
		{ timeout: 20000 });
	const kept = await pl.evaluate(() => ({
		clouds: Boolean(canvas.fogBrush.clouds), padding: Boolean(canvas.fogBrush.paddingClouds),
		valid: Boolean(globalThis.__fbTexture?.baseTexture && !globalThis.__fbTexture.baseTexture.destroyed)
	}));
	const flat = await pixels(pl, centre, strips, { hidePause: true });
	p.check(!kept.clouds && !kept.padding && kept.valid && (spread(flat) <= 2),
		"switched off: no clouds and flat fog again, the Scene's texture kept", { kept, spread: spread(flat) });
	await setFlags(gm, { clouds: true });
	await until(pl, () => canvas.ready && canvas.fogBrush?.clouds, null, { timeout: 20000 });
	const reused = await pl.evaluate(() => canvas.fogBrush.clouds.texture === globalThis.__fbTexture);
	p.check(reused, "switched on again, the canvas uses the same texture");

	// Stars: a square of the player's screen under fog, and one over the padding, before and after
	const block = async (page, point) => {
		await hidePause(page);
		await screenAt(page, point);
		await page.waitForTimeout(scaled(400));
		return screenBlock(page, point, 100);
	};
	const dark = { map: await block(pl, centre), padding: await block(pl, padCentre) };
	await setFlags(gm, { cloudsPattern: "space" });
	await until(pl, () => canvas.ready && canvas.fogBrush?.stars, null, { timeout: 20000 });
	await until(gm, () => canvas.ready && canvas.fogBrush?.stars, null, { timeout: 20000 });
	// The soft mask is drawn on the canvas's ticker
	await pl.waitForTimeout(scaled(600));
	// Whether a container's sprites lie band for band on the padding fog's rectangles, on both pages
	for (const page of [gm, pl]) {
		await page.evaluate(() => {
			globalThis.__fbBandsOn = (L, box) => {
				const rects = L.paddingFog?.geometry.graphicsData.map((d) => d.shape) ?? [];
				const bands = box?.children ?? [];
				const same = (b, r) => ["x", "y", "width", "height"].every((k) => Math.abs(b[k] - r[k]) < 1e-6);
				return (rects.length > 0) && (bands.length === rects.length)
					&& bands.every((b, i) => same(b, rects[i]));
			};
		});
	}
	const starry = (page) => page.evaluate(async () => {
		await new Promise((resolve) => {
			requestAnimationFrame(() => requestAnimationFrame(resolve));
		});
		const bandsOn = globalThis.__fbBandsOn;
		const L = canvas.fogBrush;
		// Its edge from the soft mask Soft Fog Edges draws (the screen's size, the colour's own), no filter of its own
		const softCut = (s) => Boolean(s?.mask) && (s.mask !== L.maskSprite) && (s.mask === L.fogColorLayer.mask)
			&& (s.mask.texture?.width === canvas.app.screen.width) && !s.filters?.length;
		const s = L.stars;
		const box = L.paddingStars;
		const top = Math.max(L.clouds.zIndex, L.clouds2?.zIndex ?? 0);
		return s ? {
			// The nebula: the clouds' own texture (the player's page has it), its edge softened as theirs is
			nebula: (globalThis.__fbTexture ? L.clouds.texture === globalThis.__fbTexture : true) && softCut(L.clouds),
			tiling: s instanceof PIXI.TilingSprite, inLayer: s.parent === L, sharp: !s.filters?.length,
			softCut: softCut(s), overClouds: s.zIndex > top,
			under: s.zIndex < L.fogImageOverlayLayer.zIndex, alpha: s.alpha, own: s.texture !== L.clouds.texture,
			origin: [s.tilePosition.x + s.x, s.tilePosition.y + s.y],
			padding: box ? {
				shaped: bandsOn(L, box), alpha: box.alpha,
				sameTexture: box.children.every((b) => b.texture === s.texture),
				over: box.zIndex > Math.max(L.paddingClouds.zIndex, L.paddingClouds2?.zIndex ?? 0)
			} : null
		} : null;
	});
	const st = { gm: await starry(gm), player: await starry(pl) };
	const placedStars = (l) => Boolean(l?.nebula && l.tiling && l.inLayer && l.sharp && l.softCut && l.overClouds
		&& l.under && l.own && near(l.origin, [0, 0], 1e-6) && l.padding?.shaped && l.padding.over
		&& l.padding.sameTexture);
	const starsOk = placedStars(st.gm) && placedStars(st.player) && near(st.player.alpha, 1)
		&& near(st.player.padding.alpha, 1);
	p.check(starsOk,
		"Space: the clouds' texture as its nebula, softened; stars in the layer over it and under the Fog Picture, sharp, "
		+ "cut by the soft mask, from the canvas's origin; over the padding band for band; at the fog's opacity", st);
	const brightest = (rows) => Math.max(...rows.flat().map(brightness));
	const lit = (rows, above) => rows.flat().filter((px) => brightness(px) > above).length;
	const starsNow = { map: await block(pl, centre), padding: await block(pl, padCentre) };
	const seen = {
		before: { map: brightest(dark.map), padding: brightest(dark.padding) },
		lit: {
			map: lit(starsNow.map, brightest(dark.map) + 20),
			padding: lit(starsNow.padding, brightest(dark.padding) + 20)
		}
	};
	p.check((seen.lit.map >= 3) && (seen.lit.padding >= 3),
		"and the player sees them: points of light brighter than any cloud, on the map and over the padding", seen);
	const rs = await shownAndBare(pl, R, [R], { hidePause: true });
	p.check(near(rs.shown[0], rs.bare[0], 3), "where revealed, no stars", rs);

	// A second cloud colour (green, to be told apart): a second texture over the first, map and padding
	await setFlags(gm, { cloudsColor2: "#00c000" });
	await until(pl, () => canvas.ready && canvas.fogBrush?.clouds2, null, { timeout: 20000 });
	await until(gm, () => canvas.ready && canvas.fogBrush?.clouds2, null, { timeout: 20000 });
	const secondLook = (page) => page.evaluate(async () => {
		await new Promise((resolve) => {
			requestAnimationFrame(() => requestAnimationFrame(resolve));
		});
		const bandsOn = globalThis.__fbBandsOn;
		const L = canvas.fogBrush;
		// Its edge from the soft mask Soft Fog Edges draws (the screen's size, the colour's own), no filter of its own
		const softCut = (s) => Boolean(s?.mask) && (s.mask !== L.maskSprite) && (s.mask === L.fogColorLayer.mask)
			&& (s.mask.texture?.width === canvas.app.screen.width) && !s.filters?.length;
		const c = L.clouds2;
		const box = L.paddingClouds2;
		const tint = (o) => (o ? new PIXI.Color(o.tint).toNumber() : null);
		return c ? {
			tiling: c instanceof PIXI.TilingSprite, inLayer: c.parent === L, softCut: softCut(c),
			over: c.zIndex > L.clouds.zIndex,
			own: (c.texture !== L.clouds.texture) && (c.texture !== L.stars?.texture), tint: tint(c), alpha: c.alpha,
			sameSize: c.tileScale.x === L.clouds.tileScale.x,
			// Where each texture's corner lies: the first clouds' drift so far is kept through canvas draws
			origin: [c.tilePosition.x + c.x, c.tilePosition.y + c.y],
			first: [L.clouds.tilePosition.x + L.clouds.x, L.clouds.tilePosition.y + L.clouds.y],
			padding: box ? {
				shaped: bandsOn(L, box), tint: tint(box.children[0]), alpha: box.alpha,
				over: box.zIndex > L.paddingClouds.zIndex,
				sameTexture: box.children.every((b) => b.texture === c.texture)
			} : null
		} : null;
	});
	const two = { gm: await secondLook(gm), player: await secondLook(pl) };
	const placedSecond = (l) => Boolean(l?.tiling && l.inLayer && l.softCut && l.over && l.own && l.sameSize
		&& (l.tint === 0x00c000) && near(l.alpha, 1) && near(l.origin, l.first, 1e-6) && l.padding?.shaped
		&& (l.padding.tint === 0x00c000) && near(l.padding.alpha, 1) && l.padding.over && l.padding.sameTexture);
	p.check(placedSecond(two.gm) && placedSecond(two.player),
		"Space's second colour: a texture of its own over the first nebula, in that colour, at the same strength, size "
		+ "and origin, its edge from the same soft mask; over the padding band for band", two);
	const green = await pixels(pl, centre, strips, { hidePause: true });
	const greener = green.filter((px, i) => ((px[1] - px[0]) >= 12) && ((px[1] - onPl.fog[i][1]) >= 8)).length;
	p.check(greener >= 10, "and the player's fog shows the second colour among the first",
		{ greener, of: green.length });
	const passes = await blurPasses(pl);
	p.check((passes.still.frames >= 20) && (passes.still.blurs === 0) && (passes.moving.blurs >= 1),
		"Space with both colours, nothing moving: the player's canvas runs no blur a frame (the colour, both nebulae and "
		+ "the stars take their edge from one soft mask, drawn again only while the view pans)", passes);

	// The Blurred Map ticked too (core's setup illustration as the Level's background, Darken 33): Cloud Fog wins, as
	// Fog Configuration keeps them one or the other. No blurred map, the colour at the player's opacity, the clouds
	// (both colours) and the stars at their strength, and the player's fog as it was before.
	await gm.evaluate((src) => canvas.level.update({ "background.src": src }), "ui/backgrounds/setup.webp");
	await until(pl, () => canvas.ready
		&& Boolean(canvas.primary.background?.texture?.baseTexture?.resource?.src?.includes("setup.webp")), null,
	{ timeout: 30000 });
	await pl.waitForTimeout(scaled(600));
	const cloudsAlone = await pixels(pl, centre, strips, { hidePause: true });
	// A canvas draw makes the colour's sprite again: the sign the change has been drawn
	await pl.evaluate(() => {
		globalThis.__fbDrawn = canvas.fogBrush.fogColorLayer;
	});
	await setFlags(gm, { blurredMap: true, blurredMapDim: 33 });
	await until(pl, () => canvas.ready && canvas.fogBrush?.clouds
		&& canvas.fogBrush.fogColorLayer && (canvas.fogBrush.fogColorLayer !== globalThis.__fbDrawn), null,
	{ timeout: 30000 });
	await pl.waitForTimeout(scaled(600));
	const both = await pl.evaluate(() => {
		const L = canvas.fogBrush;
		return {
			blurredMap: Boolean(L.blurredMap), colour: L.fogColorLayer.alpha, clouds: L.clouds?.alpha,
			paddingClouds: L.paddingClouds?.alpha, clouds2: L.clouds2?.alpha, paddingClouds2: L.paddingClouds2?.alpha,
			stars: L.stars?.alpha, paddingStars: L.paddingStars?.alpha
		};
	});
	const { blurredMap: mapDrawn, ...alphas } = both;
	p.check(!mapDrawn && Object.values(alphas).every((a) => near(a, 1)),
		"with the Blurred Map ticked too, Cloud Fog wins: no blurred map, the colour at the player's opacity, the clouds "
		+ "(both colours) and the stars at their strength", both);
	const withMapTicked = await pixels(pl, centre, strips, { hidePause: true });
	const unlike = withMapTicked.filter((px, i) => px.some((v, k) => Math.abs(v - cloudsAlone[i][k]) > 3)).length;
	p.check(unlike === 0, "and the player's fog looks as it did with Cloud Fog alone",
		{ unlike, of: withMapTicked.length, sample: withMapTicked.slice(0, 4), before: cloudsAlone.slice(0, 4) });
	// Cloud Fog off: the Blurred Map the Scene still asks for shows, the colour over it at a third (Darken 33)
	await setFlags(gm, { clouds: false });
	await until(pl, () => canvas.ready && canvas.fogBrush?.blurredMap && !canvas.fogBrush.clouds, null,
		{ timeout: 30000 });
	const mapBack = await pl.evaluate(() => canvas.fogBrush.fogColorLayer.alpha);
	p.check(near(mapBack, 0.33), "Cloud Fog off, the Blurred Map shows, the colour over it at a third",
		{ colour: mapBack });

	// Switching the pattern draws the canvas again
	const patternLook = (page) => page.evaluate(async () => {
		await new Promise((resolve) => {
			requestAnimationFrame(() => requestAnimationFrame(resolve));
		});
		const L = canvas.fogBrush;
		// Its edge from the soft mask Soft Fog Edges draws (the screen's size, the colour's own), no filter of its own
		const softCut = (s) => Boolean(s?.mask) && (s.mask !== L.maskSprite) && (s.mask === L.fogColorLayer.mask)
			&& (s.mask.texture?.width === canvas.app.screen.width) && !s.filters?.length;
		const c = L.clouds;
		const bands = L.paddingClouds?.children ?? [];
		const origin = (s) => [s.tilePosition.x + s.x, s.tilePosition.y + s.y];
		return c ? {
			notClouds: globalThis.__fbTexture ? (c.texture !== globalThis.__fbTexture) : null,
			notStone: globalThis.__fbStone ? (c.texture !== globalThis.__fbStone) : null,
			sharp: !c.filters?.length, softCut: softCut(c),
			scale: c.tileScale.x, paddingScale: bands[0]?.tileScale.x ?? null, origin: origin(c),
			paddingOrigin: bands[0] ? origin(bands[0]) : null,
			sameTexture: (bands.length > 0) && bands.every((b) => b.texture === c.texture),
			second: Boolean(L.clouds2 || L.paddingClouds2), tint: new PIXI.Color(c.tint).toNumber(), alpha: c.alpha
		} : null;
	});
	const redrawn = async (flags) => {
		await pl.evaluate(() => {
			globalThis.__fbDrawn = canvas.fogBrush.fogColorLayer;
		});
		await setFlags(gm, flags);
		await until(pl, () => canvas.ready && canvas.fogBrush?.clouds && canvas.fogBrush.fogColorLayer
			&& (canvas.fogBrush.fogColorLayer !== globalThis.__fbDrawn), null, { timeout: 30000 });
		await until(gm, () => canvas.ready && canvas.fogBrush?.clouds, null, { timeout: 30000 });
		// The soft mask is drawn on the canvas's ticker
		await pl.waitForTimeout(scaled(800));
	};
	// Clouds, with Space's second colour still set: one layer, no stars
	await redrawn({ clouds: true, cloudsPattern: "clouds", blurredMap: null, blurredMapDim: null });
	const plain = await pl.evaluate(() => {
		const L = canvas.fogBrush;
		return {
			clouds: Boolean(L.clouds), second: Boolean(L.clouds2 || L.paddingClouds2),
			stars: Boolean(L.stars || L.paddingStars), colour2: canvas.scene.getFlag("fog-brush", "cloudsColor2")
		};
	});
	p.check(plain.clouds && !plain.second && !plain.stars && (plain.colour2 === "#00c000"),
		"the Clouds pattern, though the Scene has a second colour: one layer of clouds, and no stars", plain);

	// Stone, at Drift 100 and with the second colour still set
	await redrawn({ cloudsPattern: "stone", cloudsDrift: 100 });
	const stone = { gm: await patternLook(gm), player: await patternLook(pl) };
	const stoneTex = { gm: await textureAlpha(gm), player: await textureAlpha(pl) };
	p.check(Boolean(stone.player?.notClouds) && Array.isArray(stoneTex.player)
		&& (stoneTex.player.join() !== textures.player?.join()) && (stoneTex.gm?.join() === stoneTex.player.join())
		&& stone.player.sameTexture && stone.gm?.sameTexture,
	"Stone: a texture of its own, not the clouds', the same on the GM's canvas, over the map and the padding alike",
	{ stone, stoneTex, clouds: textures.player });
	const still0 = await patternLook(pl);
	await pl.waitForTimeout(1000);
	const still1 = await patternLook(pl);
	const stoneSet = (l) => Boolean(l?.sharp && l.softCut && near(l.scale, 2.34375, 1e-6)
		&& near(l.paddingScale, 2.34375, 1e-6) && near(l.origin, [0, 0], 1e-6) && near(l.paddingOrigin, [0, 0], 1e-6));
	p.check(stoneSet(stone.gm) && stoneSet(still0) && stoneSet(still1),
		"sharp (no filter, cut by the soft mask), at half the clouds' scale, laid from the canvas's origin, and still at "
		+ "Drift 100", { gm: stone.gm, still0, still1 });
	p.check((stone.player?.second === false) && (stone.gm?.second === false)
		&& (stone.player.tint === 0x343a4a) && near(stone.player.alpha, 1),
	"in its one colour at full strength: no second layer, though the Scene has a second colour", stone);
	const stonePl = await read(pl);
	const stoneGm = await read(gm);
	console.log(`  note  stone, under fog: spread ${spread(stonePl.fog)}, darkest ${Math.min(...stonePl.fog.map(brightness))}, `
		+ `brightest ${Math.max(...stonePl.fog.map(brightness))}`);
	const plStone = [...stonePl.fog, ...stonePl.padding];
	const stoneSame = [...stoneGm.fog, ...stoneGm.padding].every((px, i) => near(px, plStone[i], 3));
	p.check((spread(stonePl.fog) >= 12) && between(stonePl.fog, FOG_COLOUR, CLOUD_COLOUR)
		&& between(stonePl.padding, FOG_COLOUR, CLOUD_COLOUR) && stoneSame,
	"under fog the player sees stone between the fog colour and its colour, map and padding, and the GM the same "
		+ "at the same points", { spread: spread(stonePl.fog), sample: stonePl.fog.slice(0, 6), stoneSame });
	const rStone = await shownAndBare(pl, R, [R], { hidePause: true });
	p.check(near(rStone.shown[0], rStone.bare[0], 3), "where revealed, the player sees the map itself, no stone", rStone);

	// Earth
	await pl.evaluate(() => {
		globalThis.__fbStone = canvas.fogBrush.clouds.texture;
	});
	await redrawn({ cloudsPattern: "earth" });
	const earth = await patternLook(pl);
	const earthTex = await textureAlpha(pl);
	const e1 = await patternLook(pl);
	await pl.waitForTimeout(1000);
	const e2 = await patternLook(pl);
	p.check(Boolean(earth?.notClouds && earth.notStone && earth.sharp && earth.softCut && earth.sameTexture)
		&& !earth.second && (earthTex?.join() !== stoneTex.player?.join()) && near(earth.scale, 4.6875, 1e-6)
		&& near(e1.origin, [0, 0], 1e-6) && near(e2.origin, [0, 0], 1e-6),
	"Earth: a texture of its own again, sharp, at the clouds' scale, laid from the canvas's origin and still",
	{ earth, e1: e1.origin, e2: e2.origin, earthTex });
	const earthPl = await read(pl);
	p.check((spread(earthPl.fog) >= 10) && between(earthPl.fog, FOG_COLOUR, CLOUD_COLOUR),
		"under fog the player sees earth between the fog colour and its colour",
		{ spread: spread(earthPl.fog), sample: earthPl.fog.slice(0, 6) });
} catch(err) {
	await p.threw(err);
}
await p.finish();
