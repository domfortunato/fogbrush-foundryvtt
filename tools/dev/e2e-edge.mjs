#!/usr/bin/env node
// dev:edge: the edge of revealed fog, read from a player's screen. With a white fog over a white map (as a Scene
// drawn on paper is set up), the edge between them should not show: wherever the fog is partly see-through (its
// blurred edge), the colour on screen lies between the map's and the fog's, never darker than both. Read along a
// line across the left edge of a revealed box, with the fog's blur on, then off.
// And on a Scene with padding (the margin core adds around the map, which core shades 2.5% black and outlines with
// a 25%-black line at the map's edge): a reveal that runs past the map's edge leaves a player's padding fogged, so
// a player sees neither the shade nor the line. The Gamemaster's padding is fogged too, in the GM's own colour and
// opacity, and Player View shows it as players see it. A player's see-through fog is as dense over the padding as
// over the map.
// And the fog's own edges, with the blur on: the Gamemaster's fog (black at 60% over the white map) stays solid to
// the map's bottom edge, at scale 1 and at a fractional scale, and to the window's right edge, with no pale rim where
// the blur reaches past either; and on the screen pixels at the map's bottom and right edges it is one layer deep,
// wherever within a pixel the edge falls (no darker line where the fog over the map meets the padding's).
// With Soft Fog Edges on the fog colour has no blur of its own: it takes its edge from a soft mask the size of the
// screen, drawn again only when the fog or the view changes, so with nothing moving no blur runs a frame.
import {
	CLEAR, blurPasses, clickTool, fogControl, hidePause, maskAt, near, pngFirstPixel, pngPixels, probe, probeScene,
	scaled, screenAt, screenPixel, shownAndBare, twoFrames, until, untilMask, viewScene
} from "./lib.mjs";

/** Whether the fog colour takes its edge from the soft mask (the size of the screen) and has no filter of its own. */
const softCut = (page) => page.evaluate(() => {
	const L = canvas.fogBrush;
	const c = L.fogColorLayer;
	const m = c.mask;
	return Boolean(m) && (m !== L.maskSprite) && (m.texture?.width === canvas.app.screen.width)
		&& (m.texture?.height === canvas.app.screen.height) && !c.filters?.length;
});

const p = probe("dev:edge", { watchdogMs: 300000 });

/** Brightness (mean of r, g, b) along a horizontal line through `y`, from x0 to x1, every `step` px. The line is
 * centred on screen, where core's Game Paused banner (`#pause`, a spinning emblem over a dark band) would sit across
 * it: the banner is hidden on this page first, so the readings are the canvas's own. */
async function profile(page, y, x0, x1, step) {
	await hidePause(page);
	await screenAt(page, { x: (x0 + x1) / 2, y });
	await page.waitForTimeout(scaled(500));
	const out = [];
	for (let x = x0; x <= x1; x += step) {
		const px = await screenPixel(page, { x, y });
		out.push([x, Math.round((px[0] + px[1] + px[2]) / 3)]);
	}
	return out;
}

/** The darkest point of the band against the darker of the two sides it joins. */
function band(prof, edge, reach) {
	const inside = prof.filter(([x]) => x >= edge + reach).map(([, v]) => v);
	const outside = prof.filter(([x]) => x <= edge - reach).map(([, v]) => v);
	const sides = Math.min(Math.min(...inside), Math.min(...outside));
	const darkest = prof.reduce((m, s) => (s[1] < m[1] ? s : m), prof[0]);
	return { map: Math.min(...inside), fog: Math.min(...outside), darkest, dip: sides - darkest[1] };
}

/** Make the viewed Scene paper: a white map, white fog for players, no token vision (a player sees the map). */
async function paper(page) {
	await page.evaluate(async () => {
		await canvas.scene.firstLevel.update({ "background.color": "#ffffff" });
		await canvas.scene.update({ tokenVision: false, "flags.fog-brush.playerColorTint": "#ffffff" });
	});
	await until(page, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	await page.waitForTimeout(scaled(1500));
}

try {
	const { gm, pl } = await p.gmAndPlayer();

	const sceneId = await probeScene(p, gm, "edge");
	await paper(gm);
	// Revealed: x 800-1400, y 500-1000 of the 2000 x 1500 Scene. The line runs at y 750 across the edge at x 800.
	const reveal = await gm.evaluate(() => game.modules.get("fog-brush").api.revealArea({ shape: "rectangle", x: 800, y: 500, width: 600, height: 500 }));
	p.check(reveal?.status === "committed", "a box is revealed", reveal);

	await viewScene(pl, sceneId);
	await twoFrames(pl);
	const setup = await pl.evaluate(() => ({
		tint: new PIXI.Color(canvas.fogBrush.fogColorLayer.tint).toNumber(), alpha: canvas.fogBrush.fogColorLayer.alpha,
		blur: canvas.fogBrush.getSetting("blurEnable")
	}));
	setup.softCut = await softCut(pl);
	p.check(setup.tint === 0xffffff && setup.alpha === 1 && setup.blur === true && setup.softCut,
		"the player's fog is opaque white; with Soft Fog Edges on it takes its edge from the soft mask, with no blur of "
		+ "its own", setup);

	const lineOn = await profile(pl, 750, 740, 860, 2);
	const on = band(lineOn, 800, 40);
	console.log(`  note  blur on:  ${lineOn.filter((_, i) => i % 3 === 0).map(([x, v]) => `${x}:${v}`).join(" ")}`);
	console.log(`  note  the player's mask at x 760, 840 (y 750): ${await maskAt(pl, [{ x: 760, y: 750 }, { x: 840, y: 750 }])}`);
	await p.shot(pl, "blur-on");
	p.check(on.dip <= 3, "with the blur on, the edge is never darker than the map or the fog beside it", on);
	const passes = await blurPasses(pl);
	p.check((passes.still.frames >= 20) && (passes.still.blurs === 0) && (passes.moving.blurs >= 1),
		"with nothing moving the player's canvas runs no blur a frame; while the view pans the soft edge is drawn again",
		passes);

	await gm.evaluate(() => canvas.scene.setFlag("fog-brush", "blurEnable", false));
	await until(pl, () => canvas.ready && canvas.fogBrush?.getSetting("blurEnable") === false && canvas.fogBrush.fogColorLayer, null, { timeout: 20000 });
	await pl.waitForTimeout(scaled(1500));
	const off = band(await profile(pl, 750, 740, 860, 2), 800, 40);
	console.log(`  note  blur off: map ${off.map}, fog ${off.fog}, darkest ${off.darkest[1]} at x ${off.darkest[0]}`);
	p.check(off.dip <= 3, "with the blur off, the edge is never darker than the map or the fog beside it", off);

	// Padding: a box revealed from 200px outside the map's left edge to 400px inside it.
	// Match the Background off: the fog over the margin is read against the Scene's Background Color under it
	const padId = await probeScene(p, gm, "edge padding", { padding: 0.25, flags: { "fog-brush": { matchBackground: false } } });
	await paper(gm);
	const r = await gm.evaluate(() => {
		const { sceneRect: s, rect } = canvas.dimensions;
		return { x: s.x, y: s.y, padded: rect.width > s.width };
	});
	p.check(r.padded && r.x >= 300, "the Scene has padding around the map", r);
	const past = await gm.evaluate((r) => game.modules.get("fog-brush").api.revealArea({
		shape: "rectangle", x: r.x - 200, y: r.y + 300, width: 600, height: 500
	}), r);
	p.check(past?.status === "committed", "a box is revealed across the map's edge, into the padding", past);
	await viewScene(pl, padId);
	await untilMask(pl, { x: r.x + 200, y: r.y + 550 }, CLEAR, { timeout: 20000 });
	const saved = await pl.evaluate(() => canvas.fogBrush.activeHistory()[0]?.ops?.[0]?.vertices ?? null);
	p.check(saved?.[0] === r.x - 200, "the reveal is saved as given, padding and all (only what is shown changes)", saved);

	const line = await profile(pl, r.y + 550, r.x - 60, r.x + 60, 2);
	await p.shot(pl, "padding");
	console.log(`  note  the player's mask at x ${r.x - 40}, ${r.x + 40}, and the fog point: ${await maskAt(pl, [{ x: r.x - 40, y: r.y + 550 }, { x: r.x + 40, y: r.y + 550 }, { x: r.x + 300, y: r.y + 200 }])}`);
	const fogRef = await screenPixel(pl, { x: r.x + 300, y: r.y + 200 });
	const fog = Math.round((fogRef[0] + fogRef[1] + fogRef[2]) / 3);
	const padding = line.filter(([x]) => x <= r.x - 6);
	const pad = band(line, r.x, 40);
	console.log(`  note  across the map's edge (x ${r.x}): ${line.map(([x, v]) => `${x}:${v}`).join(" ")}; fog elsewhere ${fog}`);
	p.check(padding.every(([, v]) => near(v, fog, 1)), "outside the map, the revealed padding shows the player the fog, as the fog elsewhere", { fog, padding });
	p.check(pad.dip <= 3, "and no line at the map's edge: never darker than the map or the fog beside it", pad);

	// The Gamemaster's padding: fogged in the GM's colour and opacity (black at 60%, as over the map), each point read
	// with Fog Brush's layer shown and hidden, so what is under the fog is known. Player View shows it as players see
	// it (white, opaque: paper), and switching Player View off brings the GM's back. A padding point beside the map,
	// away from the reveal, and the map's fog for comparison.
	const brightness = (px) => Math.round((px[0] + px[1] + px[2]) / 3);
	const gmPoints = [{ x: r.x - 150, y: r.y + 100 }, { x: r.x + 300, y: r.y + 200 }];
	const gmRead = async () => {
		const look = await gm.evaluate(() => {
			const f = canvas.fogBrush;
			const pad = f.paddingFog;
			return {
				pad: pad ? { tint: new PIXI.Color(pad.tint).toNumber(), alpha: pad.alpha, visible: pad.visible } : null,
				colour: new PIXI.Color(f.fogColorLayer.tint).toNumber(), colourAlpha: f.fogColorLayer.alpha,
				playerView: f.playerView
			};
		});
		const { shown, bare } = await shownAndBare(gm, { x: r.x, y: r.y + 150 }, gmPoints, { hidePause: true });
		const [pad, map] = shown.map(brightness);
		const [padBare, mapBare] = bare.map(brightness);
		return { look, pad, map, padBare, mapBare };
	};
	// What a fog of brightness `tint` at `alpha` over `bare` gives
	const over = (bare, tint, alpha) => Math.round((bare * (1 - alpha)) + (tint * alpha));
	const gmLook = await gmRead();
	console.log(`  note  the Gamemaster's padding ${gmLook.pad} (bare ${gmLook.padBare}), `
		+ `map fog ${gmLook.map} (bare ${gmLook.mapBare})`);
	p.check(gmLook.look.pad?.visible !== false && gmLook.look.pad?.tint === 0x000000
		&& near(gmLook.look.pad?.alpha, 0.6) && near(gmLook.pad, over(gmLook.padBare, 0, 0.6), 4)
		&& near(gmLook.map, over(gmLook.mapBare, 0, 0.6), 4),
	"the Gamemaster's padding is fogged in the GM's colour and opacity (black at 60%), as the map is", gmLook);
	await fogControl(gm);
	await clickTool(gm, "playerView");
	const asPlayer = await gmRead();
	await clickTool(gm, "playerView");
	const back = await gmRead();
	console.log(`  note  Player View: padding ${asPlayer.pad}, map fog ${asPlayer.map}; off again: padding ${back.pad}`);
	p.check(asPlayer.look.playerView && asPlayer.look.pad?.tint === 0xffffff && near(asPlayer.look.pad?.alpha, 1)
		&& (asPlayer.pad >= 250) && !back.look.playerView && back.look.pad?.tint === 0x000000
		&& near(back.pad, over(back.padBare, 0, 0.6), 4),
	"Player View shows the GM the padding as players see it (opaque white), and the GM's look once off", { asPlayer, back });
	await gm.evaluate(() => ui.controls.activate({ control: "tokens" }));

	// A player whose fog is see-through (black at 60%) sees the padding as dense as the fog over the map: the fog
	// colour over the map and the padding fog over the margin, never both at once
	await gm.evaluate(() => canvas.scene.update({
		flags: { "fog-brush": { playerColorTint: "#000000", playerFogAlpha: 60 } }
	}));
	await until(pl, () => {
		const c = canvas.fogBrush?.fogColorLayer;
		return c && (Math.abs(c.alpha - 0.6) < 0.01) && (new PIXI.Color(c.tint).toNumber() === 0x000000);
	}, null, { timeout: 20000 });
	const thin = await shownAndBare(pl, { x: r.x, y: r.y + 150 }, gmPoints, { hidePause: true });
	const [plPad, plMap] = thin.shown.map(brightness);
	const [plPadBare, plMapBare] = thin.bare.map(brightness);
	const plThin = { pad: plPad, padBare: plPadBare, map: plMap, mapBare: plMapBare };
	console.log(`  note  the player at 60% black: padding ${plPad} (bare ${plPadBare}), map fog ${plMap} (bare ${plMapBare})`);
	p.check(near(plPad, over(plPadBare, 0, 0.6), 4) && near(plMap, over(plMapBare, 0, 0.6), 4),
		"a player's see-through fog is as dense over the padding as over the map (black at 60% on both)", plThin);

	// The fog's own edges. The blur's work texture is larger than what it blurs on the right and at the bottom (the
	// left and top repeat their edge pixels by themselves), so those are the edges read: up from the map's bottom
	// edge, away from the reveal, and in from the window's right edge with Foundry's interface hidden.
	await twoFrames(gm);
	const gmBlur = { blur: await gm.evaluate(() => canvas.fogBrush.getSetting("blurEnable")), softCut: await softCut(gm) };
	await hidePause(gm);
	const bottom = r.y + 1500;
	const mapEdge = async (scale) => {
		const x = r.x + 1000;
		await gm.evaluate(({ x, y, scale }) => canvas.pan({ x, y, scale }), { x, y: bottom - 100, scale });
		await gm.waitForTimeout(scaled(500));
		const ref = brightness(await screenPixel(gm, { x, y: bottom - 200 }));
		const rim = [];
		for (let d = 1; d <= 30; d++) rim.push(brightness(await screenPixel(gm, { x, y: bottom - d })));
		return { scale, ref, rim, worst: Math.max(...rim.map((v) => Math.abs(v - ref))) };
	};
	const edges = [await mapEdge(1), await mapEdge(0.73)];
	for (const e of edges) console.log(`  note  up from the map's bottom edge at scale ${e.scale}: ${e.rim.join(" ")}; fog ${e.ref}`);
	p.check(gmBlur.blur && gmBlur.softCut && edges.every((e) => (e.ref < 200) && (e.worst <= 4)),
		"with the blur on, the Gamemaster's fog stays solid to the map's bottom edge, at scale 1 and 0.73 (no pale rim)",
		{ gmBlur, edges });

	// The map's edge itself, where the colour's blurred fog meets the padding's: one layer of the GM's 60% on each
	// screen pixel there, never two, wherever within a pixel the edge falls (at 0.73, the edge set at each fraction).
	// Just outside the map core draws its 25%-black line (about 3 pixels at this scale), which the GM's see-through
	// fog shows faintly: nothing at the edge may be darker than that line or the fog either side.
	const map = await gm.evaluate(() => {
		const s = canvas.dimensions.sceneRect;
		return { right: s.right, bottom: s.bottom, x: s.x + 1000, y: s.y + 800 };
	});
	const seams = [];
	for (const side of ["bottom", "right"]) {
		for (const frac of [0.15, 0.35, 0.6, 0.85]) {
			const scale = 0.73;
			const edge = (side === "bottom") ? { x: map.x, y: map.bottom } : { x: map.right, y: map.y };
			const centre = (side === "bottom") ? { x: edge.x, y: edge.y - ((100 + frac) / scale) }
				: { x: edge.x - ((100 + frac) / scale), y: edge.y };
			await gm.evaluate(({ x, y, scale }) => canvas.pan({ x, y, scale }), { ...centre, scale });
			await gm.waitForTimeout(scaled(400));
			const c = await gm.evaluate((p) => canvas.clientCoordinatesFromCanvas(p), edge);
			const clip = (side === "bottom") ? { x: Math.round(c.x), y: Math.floor(c.y) - 5, width: 1, height: 11 }
				: { x: Math.floor(c.x) - 5, y: Math.round(c.y), width: 11, height: 1 };
			const px = pngPixels(await gm.screenshot({ clip })).flat().map(brightness);
			const inward = (side === "bottom") ? { x: edge.x, y: edge.y - 40 } : { x: edge.x - 40, y: edge.y };
			const outward = (side === "bottom") ? { x: edge.x, y: edge.y + 40 } : { x: edge.x + 40, y: edge.y };
			const sides = [brightness(await screenPixel(gm, inward)), brightness(await screenPixel(gm, outward))];
			// px[5] holds the edge; past it, core's line and the padding
			const floor = Math.min(...sides, ...px.slice(6));
			seams.push({ side, frac, at: side === "bottom" ? c.y : c.x, px, sides, dip: floor - Math.min(...px.slice(0, 6)) });
		}
	}
	for (const s of seams) console.log(`  note  across the map's ${s.side} edge at ${s.at.toFixed(2)}: ${s.px.join(" ")}; sides ${s.sides.join("/")}`);
	p.check(seams.every((s) => s.dip <= 6),
		"the Gamemaster's fog is one layer deep on the screen pixels at the map's edge, wherever the edge falls within a "
			+ "pixel (nothing there darker than core's line beside it or the fog either side)",
		seams.map(({ side, frac, px, sides, dip }) => ({ side, frac, px: px.join(" "), sides, dip })));

	await gm.evaluate(() => {
		const style = document.createElement("style");
		style.textContent = "#interface { visibility: hidden !important; }";
		document.head.append(style);
	});
	await gm.evaluate(({ x, y }) => canvas.pan({ x, y, scale: 1 }), { x: r.x + 1000, y: r.y + 1100 });
	await gm.waitForTimeout(scaled(500));
	const width = gm.viewportSize().width;
	const column = async (x) => {
		return brightness(pngFirstPixel(await gm.screenshot({ clip: { x, y: 500, width: 1, height: 1 } })));
	};
	const windowRef = await column(width - 100);
	const windowRim = [];
	for (let d = 1; d <= 20; d++) windowRim.push(await column(width - d));
	console.log(`  note  in from the window's right edge: ${windowRim.join(" ")}; fog ${windowRef}`);
	p.check((windowRef < 200) && windowRim.every((v) => Math.abs(v - windowRef) <= 4),
		"and to the window's right edge", { windowRef, windowRim });
} catch(err) {
	await p.threw(err);
}
await p.finish();
