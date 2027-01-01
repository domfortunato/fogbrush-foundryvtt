#!/usr/bin/env node
// dev:view: what each role is shown, read from the screen itself (1x1 screenshots of what is composited:
// the map, core's lighting, Fog Brush's layer), and how a change reaches another screen. On a plain Scene
// (the Level's default background, token vision off so a player sees the map), part of it revealed:
// - where the fog is revealed, the Gamemaster and a player see the map exactly as with Fog Brush's layer
//   hidden, and exactly as with the module switched off in the world;
// - where it is not, a player sees the fog colour (black) and the Gamemaster the map darkened by the GM
//   opacity, which also shows the reading can tell fog from no fog;
// - an Assistant GM sees the fog at the Assistant GM opacity when one is set, else at the GM opacity;
// - a player sees the fog at the Player Fog Opacity set on the Scene, and opaque again without one;
// - the toolbar's Player View shows the Gamemaster the fog as a player sees it, through a canvas draw,
//   until it is switched off;
// - with a fade time set, a change the Gamemaster makes fades in on the player's screen, while the
//   Gamemaster sees it at once; with none, it shows at once;
// - with Player Tokens Over the Fog on for the Scene, a token the player owns shows over the fog on the
//   player's screen as it does with the layer hidden, and so does its border once the player selects it, while a
//   token no player owns stays under it, and a hidden one is not cut out; off, both stay under the fog;
// - with it on, the ruler core draws while the player drags the hero shows over the fog: its path in the player's
//   colour (gridless), the grid spaces it highlights at core's half opacity over the fog's black (a square grid);
//   so does the ghost core draws of the hero while it is dragged; once the hero has moved, the fog is plain again;
// - a Tile marked Show Over the Fog (a box on its sheet's Appearance tab, whose live preview shows the effect
//   before saving) shows over the fog on the player's screen as it does with the layer hidden, the fog beside
//   it staying, and a hidden one is not cut out; with nothing over the fog the layer draws straight, not into a
//   texture of its own;
// - under token vision, with the player's fog blue: a marked Tile out of the player's sight stays fog (no
//   silhouette of core's darkness through the cut), and once the player's token sees it, it shows over the fog;
// - token vision off again, the marked Tile made a roof (opaque, above the tokens, fading to nothing while a token
//   is under it): it shows over the fog; with the player's token under it, it fades and the unrevealed inside stays
//   fog; with the token out again, it shows over the fog again.
import {
	CLEAR, FOG, PROBE_TAG, at, clickTool, fogControl, fogState, hidePause, maskAt, near, pixels, probe, probeScene,
	reload,
	revealFrac, scaled, screenAt, screenPixel, shownAndBare, until, untilFogAlpha, untilMask, viewScene
} from "./lib.mjs";

const ASSISTANT = `${PROBE_TAG} Assistant`;
const p = probe("dev:view", { watchdogMs: 480000 });

/** Switch Fog Brush on or off in the world's module configuration (pages take it on their next load). */
const setModule = (page, on) => page.evaluate(async (on) => {
	const key = foundry.applications.sidebar.apps.ModuleManagement?.SETTING ?? "moduleConfiguration";
	const config = { ...game.settings.get("core", key), "fog-brush": on };
	await game.settings.set("core", key, config);
}, on);

/**
 * From the next Fog Brush change this page receives, read its mask at a point: once in the updateScene hook
 * (after the module's own, registered first), then every frame for 2 s. Read back with fadeSamples().
 */
const armSampler = (page, pt) => page.evaluate((pt) => {
	globalThis.__fbSamples = null;
	const id = Hooks.on("updateScene", (scene, changed) => {
		if (!foundry.utils.hasProperty(changed, "flags.fog-brush")) return;
		Hooks.off("updateScene", id);
		const samples = globalThis.__fbSamples = [];
		const t0 = performance.now();
		const spot = new PIXI.Rectangle(pt.x, pt.y, 1, 1);
		const read = () => canvas.app.renderer.extract.pixels(canvas.fogBrush.maskTexture, spot)[0];
		samples.push([0, read()]);
		const tick = () => {
			const t = performance.now() - t0;
			samples.push([Math.round(t), read()]);
			if (t < 2000) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
}, pt);
const fadeSamples = (page) => page.evaluate(() => globalThis.__fbSamples);

try {
	const { gm, pl, playerId } = await p.gmAndPlayer({ more: [{ name: ASSISTANT, role: 3 }] });

	const sceneId = await probeScene(p, gm, "view");
	await gm.evaluate(() => canvas.scene.update({ tokenVision: false }));
	await until(gm, () => canvas.ready && canvas.scene.tokenVision === false, null, { timeout: 20000 });
	await gm.waitForTimeout(scaled(800));

	// Revealed: x 10%-50%, y 20%-80% of the Scene. R is inside it, F outside, each 200px from its edge.
	const reveal = await revealFrac(gm, 0.1, 0.2, 0.4, 0.6);
	p.check(reveal?.status === "committed", "a part of the Scene is revealed (through the module's API)", reveal);
	const R = await at(gm, 0.4, 0.5);
	const F = await at(gm, 0.6, 0.5);
	const C = await at(gm, 0.5, 0.5);

	await viewScene(pl, sceneId);
	const reached = await untilMask(pl, R, CLEAR, { timeout: 20000 });
	p.check(reached === CLEAR, "the reveal reaches the player");
	const state = async (page) => ({ mask: await maskAt(page, [R, F]), ...(await fogState(page)) });
	const before = { gm: await state(gm), player: await state(pl) };
	p.check(before.gm.mask?.join() === `${CLEAR},${FOG}` && before.player.mask?.join() === `${CLEAR},${FOG}`,
		"both masks: R revealed, F fogged", before);

	// Revealed fog against the layer hidden.
	const alpha = await gm.evaluate(() => canvas.fogBrush.getSetting("gmColorAlpha") / 100);
	const g = await shownAndBare(gm, C, [R, F]);
	const q = await shownAndBare(pl, C, [R, F]);
	console.log(`  note  Gamemaster: revealed ${g.shown[0]} (layer hidden ${g.bare[0]}), fogged ${g.shown[1]} (layer hidden ${g.bare[1]}), GM opacity ${alpha}`);
	console.log(`  note  player:     revealed ${q.shown[0]} (layer hidden ${q.bare[0]}), fogged ${q.shown[1]} (layer hidden ${q.bare[1]})`);
	const lit = (px) => Array.isArray(px) && px.every((x) => x > 40);
	p.check(lit(g.bare[0]) && lit(g.bare[1]) && lit(q.bare[0]) && lit(q.bare[1]), "with Fog Brush's layer hidden, both see the map (not black)", { gm: g.bare, player: q.bare });
	p.check(near(g.shown[0], g.bare[0], 3), "where the fog is revealed, the Gamemaster sees the map as with the layer hidden", { shown: g.shown[0], hidden: g.bare[0] });
	p.check(near(q.shown[0], q.bare[0], 3), "where the fog is revealed, a player sees the map as with the layer hidden", { shown: q.shown[0], hidden: q.bare[0] });
	const dimmed = g.bare[1].map((x) => Math.round(x * (1 - alpha)));
	p.check(near(g.shown[1], dimmed, 8), "where it is not, the Gamemaster sees the map darkened by the GM opacity", { shown: g.shown[1], expected: dimmed });
	p.check(near(q.shown[1], [0, 0, 0], 12), "where it is not, a player sees the fog colour (black)", q.shown[1]);

	// The same points with the module switched off in the world, both pages reloaded.
	p.cleanup(() => setModule(gm, true));
	await setModule(gm, false);
	for (const page of [gm, pl]) {
		await reload(page);
		await viewScene(page, sceneId);
	}
	const off = await gm.evaluate(() => ({ active: game.modules.get("fog-brush")?.active, layer: Boolean(canvas.fogBrush) }));
	p.check(off.active === false && off.layer === false, "Fog Brush switched off in the world: no module, no layer", off);
	const gOff = await pixels(gm, C, [R, F]);
	const qOff = await pixels(pl, C, [R, F]);
	await setModule(gm, true);
	for (const page of [gm, pl]) {
		await reload(page);
		await viewScene(page, sceneId);
	}
	const on = await gm.evaluate(() => ({ active: game.modules.get("fog-brush")?.active, layer: Boolean(canvas.fogBrush?.maskTexture) }));
	p.check(on.active === true && on.layer === true, "switched on again, the module and its layer are back", on);
	// On against off, each read the same way: on pages just reloaded, the Scene just viewed.
	const g2 = await shownAndBare(gm, C, [R, F]);
	const q2 = await shownAndBare(pl, C, [R, F]);
	console.log(`  note  module off:          Gamemaster ${gOff[0]} / ${gOff[1]}, player ${qOff[0]} / ${qOff[1]}`);
	console.log(`  note  module on, reloaded: Gamemaster ${g2.shown[0]} (layer hidden ${g2.bare[0]}) / ${g2.bare[1]}, player ${q2.shown[0]} (layer hidden ${q2.bare[0]}) / ${q2.bare[1]}`);
	p.check(near(g2.shown[0], gOff[0], 3) && near(q2.shown[0], qOff[0], 3),
		"where the fog is revealed, both see the map as with the module switched off", { gm: [g2.shown[0], gOff[0]], player: [q2.shown[0], qOff[0]] });
	p.check(near(g2.bare[1], gOff[1], 3) && near(q2.bare[1], qOff[1], 3),
		"with only the layer hidden, the map is as with the module switched off", { gm: [g2.bare[1], gOff[1]], player: [q2.bare[1], qOff[1]] });

	// An Assistant GM's opacity, set on this Scene before the Assistant GM views it.
	await gm.evaluate(() => canvas.scene.setFlag("fog-brush", "assistantColorAlpha", 25));
	await gm.waitForTimeout(scaled(1500));
	const as = await p.pageAs(ASSISTANT);
	await viewScene(as, sceneId);
	const alphas = async () => ({
		gm: await gm.evaluate(() => canvas.fogBrush.fogColorLayer?.alpha),
		assistant: await as.evaluate(() => canvas.fogBrush.fogColorLayer?.alpha)
	});
	let a = await alphas();
	p.check(Math.abs(a.assistant - 0.25) < 0.01 && Math.abs(a.gm - alpha) < 0.01, "an Assistant GM sees the fog at the Assistant GM opacity, the Gamemaster at the GM opacity", a);
	const s = await shownAndBare(as, C, [R, F]);
	const dimmedA = s.bare[1].map((x) => Math.round(x * 0.75));
	console.log(`  note  Assistant GM: revealed ${s.shown[0]} (layer hidden ${s.bare[0]}), fogged ${s.shown[1]} (layer hidden ${s.bare[1]})`);
	p.check(near(s.shown[1], dimmedA, 8) && near(s.shown[0], s.bare[0], 3), "on the Assistant GM's screen the fog darkens the map by 25%, and revealed fog not at all", { shown: s.shown, expected: [s.bare[0], dimmedA] });
	await gm.evaluate(() => canvas.scene.unsetFlag("fog-brush", "assistantColorAlpha"));
	const back = await untilFogAlpha(as, alpha);
	a = await alphas();
	p.check(Boolean(back), "with no Assistant GM opacity set, an Assistant GM sees the fog at the GM opacity", a);

	// A player's fog opacity, set on this Scene, then taken off again.
	const plAlpha = () => pl.evaluate(() => canvas.fogBrush.fogColorLayer?.alpha);
	await gm.evaluate(() => canvas.scene.setFlag("fog-brush", "playerFogAlpha", 40));
	const seeThrough = await untilFogAlpha(pl, 0.4);
	p.check(Boolean(seeThrough), "a player sees the fog at the Player Fog Opacity set on the Scene", { player: await plAlpha() });
	const ps = await shownAndBare(pl, C, [R, F]);
	const dimmedP = ps.bare[1].map((x) => Math.round(x * 0.6));
	console.log(`  note  player at 40%: revealed ${ps.shown[0]} (layer hidden ${ps.bare[0]}),`
		+ ` fogged ${ps.shown[1]} (layer hidden ${ps.bare[1]})`);
	p.check(near(ps.shown[1], dimmedP, 8) && near(ps.shown[0], ps.bare[0], 3),
		"on the player's screen fog at 40% darkens the map by 40%, and revealed fog not at all",
		{ shown: ps.shown, expected: [ps.bare[0], dimmedP] });
	await gm.evaluate(() => canvas.scene.unsetFlag("fog-brush", "playerFogAlpha"));
	const opaque = await untilFogAlpha(pl, 1);
	p.check(Boolean(opaque), "with none set on the Scene, a player's fog is opaque again", { player: await plAlpha() });

	// Player View, the toolbar's toggle: the Gamemaster sees the fog as a player does until it is switched off.
	const gmView = () => gm.evaluate(() => ({
		alpha: canvas.fogBrush.fogColorLayer?.alpha, on: canvas.fogBrush.playerView,
		pressed: document.querySelector('#scene-controls [data-tool="playerView"]')?.getAttribute("aria-pressed") ?? null
	}));
	await fogControl(gm);
	await clickTool(gm, "playerView");
	const asPlayer = await untilFogAlpha(gm, 1);
	const pv = await shownAndBare(gm, C, [R, F]);
	console.log(`  note  Gamemaster in Player View: revealed ${pv.shown[0]} (layer hidden ${pv.bare[0]}), fogged ${pv.shown[1]}`);
	let view = await gmView();
	p.check(Boolean(asPlayer) && view.on === true && view.pressed === "true",
		"the Player View button shows the Gamemaster the fog at a player's opacity, and stays pressed", view);
	p.check(near(pv.shown[1], [0, 0, 0], 12) && near(pv.shown[0], pv.bare[0], 3),
		"in Player View the Gamemaster's screen shows the fog colour (black) where a player's does, and the map where it is revealed", pv.shown);
	await gm.evaluate(async () => {
		await canvas.draw();
	});
	const kept = await untilFogAlpha(gm, 1);
	p.check(Boolean(kept), "Player View lasts through a canvas draw", await gmView());
	await fogControl(gm);
	await clickTool(gm, "playerView");
	const gmAgain = await untilFogAlpha(gm, alpha);
	view = await gmView();
	p.check(Boolean(gmAgain) && view.on === false && view.pressed === "false",
		"switching Player View off shows the Gamemaster the fog at the GM opacity again", view);

	// A fade time set for the world, then none.
	const prevFade = await gm.evaluate(() => game.settings.get("fog-brush", "fadeDuration"));
	p.cleanup(() => gm.evaluate((v) => game.settings.set("fog-brush", "fadeDuration", v), prevFade));
	await gm.evaluate(() => game.settings.set("fog-brush", "fadeDuration", 800));
	await until(pl, () => game.settings.get("fog-brush", "fadeDuration") === 800, null, { timeout: 10000 });
	const Q = await at(gm, 0.7, 0.5);
	await armSampler(pl, Q);
	const r2 = await revealFrac(gm, 0.6, 0.3, 0.2, 0.4);
	const gmAtOnce = (await maskAt(gm, [Q]))?.[0];
	await pl.waitForTimeout(scaled(2600));
	const fade = await fadeSamples(pl) ?? [];
	const firstClear = fade.find(([, v]) => v === 0)?.[0] ?? null;
	const between = fade.filter(([, v]) => v > 25 && v < 230).length;
	const steady = fade.every(([, v], i) => i === 0 || v <= fade[i - 1][1] + 3);
	console.log(`  note  the player's mask at Q while it fades: ${fade.filter((_, i) => i % 6 === 0).map(([t, v]) => `${t}ms:${v}`).join(" ")}`);
	p.check(r2?.status === "committed" && gmAtOnce === CLEAR, "the Gamemaster who reveals it sees it at once", { r2, gmAtOnce });
	p.check(fade.length > 0 && fade[0][1] >= 230, "on the player's screen the change begins from fog", fade.slice(0, 3));
	p.check(between >= 5 && steady, "and fades through the values in between, never back towards fog", { between, steady });
	p.check(fade.at(-1)?.[1] === 0 && firstClear !== null && firstClear >= 500 && firstClear <= 1600, "and is revealed fully about 800 ms on", { firstClear, last: fade.at(-1) });
	const ptr = await pl.evaluate(() => canvas.fogBrush.pointer);
	p.check(ptr === 2, "the player's history pointer counts the two reveals", ptr);

	await gm.evaluate(() => game.settings.set("fog-brush", "fadeDuration", 0));
	await until(pl, () => game.settings.get("fog-brush", "fadeDuration") === 0, null, { timeout: 10000 });
	const Q2 = await at(gm, 0.7, 0.85);
	await armSampler(pl, Q2);
	await revealFrac(gm, 0.6, 0.75, 0.2, 0.15);
	await pl.waitForTimeout(scaled(1000));
	const instant = await fadeSamples(pl) ?? [];
	p.check(instant.length > 0 && instant[0][1] === 0, "with the fade time at 0, a change shows on the player's screen at once", instant.slice(0, 3));

	// Player Tokens Over the Fog: a token the player owns and one no player owns, both in the fog at the Scene's
	// right edge, past every reveal above (they reach 80% across); core's mystery man as their image, white where
	// it is read (on the face, below the eyes). Read with the view centred at 85% across, plain fog at 93%.
	const HERO = `${PROBE_TAG} Hero`;
	const MAN = "icons/svg/mystery-man.svg";
	const token = { width: 2, height: 2, displayName: await gm.evaluate(() => CONST.TOKEN_DISPLAY_MODES.ALWAYS) };
	const [hero, monster] = await p.actorTokens(gm, [
		{ name: HERO, owner: playerId, img: MAN, fx: 0.86, fy: 0.3, token },
		{ name: `${PROBE_TAG} Monster`, img: MAN, fx: 0.86, fy: 0.6, token }
	]);
	const ids = { hero, monster };
	const faces = await gm.evaluate((ids) => Object.fromEntries(Object.entries(ids).map(([k, id]) => {
		const t = canvas.tokens.get(id);
		return [k, { x: t.center.x, y: t.center.y + (t.w * 0.12) }];
	})), ids);
	await until(pl, (ids) => Object.values(ids).every((id) => canvas.tokens.get(id)?.mesh?.texture?.valid), ids);
	const TC = await at(gm, 0.85, 0.5);
	const TF = await at(gm, 0.93, 0.5);
	const tokenLook = async () => {
		const s = await shownAndBare(pl, TC, [faces.hero, faces.monster, TF], { hidePause: true });
		return {
			hero: { shown: s.shown[0], bare: s.bare[0] },
			monster: { shown: s.shown[1], bare: s.bare[1] },
			fog: s.shown[2]
		};
	};
	const white = (px) => px.every((c) => c >= 200);
	/** A point and the plain fog at TF on the player's screen, with the layer shown and hidden. */
	const lookAt = async (point) => {
		const s = await shownAndBare(pl, TC, [point, TF], { hidePause: true });
		return { shown: s.shown[0], bare: s.bare[0], fog: s.shown[1] };
	};
	/** Wait until a hidden token's or Tile's mesh is gone from the player's screen and nothing is cut out. */
	const untilHidden = (kind, id) => until(pl, ({ kind, id }) => {
		const t = canvas[kind].get(id);
		return (!t || !t.mesh?.visible) && !(canvas.fogBrush.overFog?.shapes() ?? []).length;
	}, { kind, id }, { timeout: 10000 });
	const black = (px) => near(px, [0, 0, 0], 12);
	let tl = await tokenLook();
	console.log(`  note  tokens, off: hero ${tl.hero.shown} (layer hidden ${tl.hero.bare}), monster ${tl.monster.shown} (layer hidden ${tl.monster.bare})`);
	p.check(white(tl.hero.bare) && white(tl.monster.bare), "with the layer hidden, the player sees both tokens' images (white where read)", tl);
	p.check(black(tl.hero.shown) && black(tl.monster.shown), "off (the default), both tokens stay under the fog on the player's screen", tl);
	await gm.evaluate(() => canvas.scene.setFlag("fog-brush", "playerTokensOverFog", true));
	const heroCut = (id) => canvas.ready && canvas.fogBrush?.getSetting("playerTokensOverFog") === true
		&& (canvas.fogBrush.overFog?.shapes() ?? []).includes(canvas.tokens.get(id)?.mesh);
	const tokensOn = await until(pl, heroCut, ids.hero, { timeout: 20000 });
	const cut = await pl.evaluate((ids) => {
		const L = canvas.fogBrush;
		const shapes = L.overFog?.shapes() ?? [];
		const has = (id) => {
			const t = canvas.tokens.get(id);
			return { image: shapes.includes(t.mesh), name: shapes.includes(t.nameplate) };
		};
		return { hero: has(ids.hero), monster: has(ids.monster), ownTexture: L.filters?.[0]?.enabled === true };
	}, ids);
	const heroOnly = cut.hero.image && cut.hero.name && !cut.monster.image && !cut.monster.name;
	p.check(Boolean(tokensOn) && heroOnly && cut.ownTexture,
		"on for the Scene, the player's fog is cut out for the hero's image and name only, the layer in a texture of its own", cut);
	tl = await tokenLook();
	console.log(`  note  tokens, on: hero ${tl.hero.shown} (layer hidden ${tl.hero.bare}), monster ${tl.monster.shown}, fog beside ${tl.fog}`);
	p.check(near(tl.hero.shown, tl.hero.bare, 4), "the token the player owns shows over the fog, as with the layer hidden", tl.hero);
	p.check(black(tl.monster.shown) && black(tl.fog), "the token no player owns, and the fog beside them, stay fog", { monster: tl.monster.shown, fog: tl.fog });
	// Selected by the player, the hero's border (core draws it just outside the token, under the fog) shows over the
	// fog too. Read 1px above the hero's top edge, on the border's coloured inner line, at three points along it.
	// Core had the player's client take control of the hero as it was made (Token#_onCreate): released first, then
	// selected again, which leaves it as core had it.
	const edge = await pl.evaluate((id) => {
		const t = canvas.tokens.get(id);
		return [0.3, 0.5, 0.7].map((f) => ({ x: t.x + (t.w * f), y: t.y - 1 }));
	}, ids.hero);
	const borderCut = (id) => (canvas.fogBrush.overFog?.shapes() ?? []).includes(canvas.tokens.get(id)?.border);
	await pl.evaluate((id) => {
		canvas.tokens.activate();
		canvas.tokens.get(id).release();
	}, ids.hero);
	const released = await until(pl, (id) => !canvas.tokens.get(id)?.border?.visible, ids.hero);
	const unselected = await shownAndBare(pl, TC, edge, { hidePause: true });
	await pl.evaluate((id) => canvas.tokens.get(id).control({ releaseOthers: true }), ids.hero);
	const bordered = await until(pl, borderCut, ids.hero);
	const selected = await shownAndBare(pl, TC, edge, { hidePause: true });
	console.log(`  note  the hero's border, selected: ${selected.shown.join(" ")} (layer hidden ${selected.bare.join(" ")})`);
	const asBare = selected.shown.every((px, i) => near(px, selected.bare[i], 4));
	const fogFirst = Boolean(released) && unselected.shown.every(black);
	p.check(fogFirst && Boolean(bordered) && !selected.bare.some(black) && asBare,
		"selected by the player, the hero's border shows over the fog, as with the layer hidden (unselected, fog)",
		{ unselected: unselected.shown, selected });

	// The movement ruler, which core draws in its Tokens layer, under the fog: the player drags the hero (core refuses
	// a player's drag while the game is paused, so it is unpaused meanwhile), the player's colour set to orange.
	// Gridless, the ruler's path, read down a strip of plain fog between the hero and where it is held (core may dash
	// the path): fog before, orange over the fog while held, fog once the hero has moved; and the ghost core draws of
	// the hero where it is held, its white face at core's 0.8 over the fog's black (drawn over, so not lit). Then on a
	// square grid, the middle of a space the ruler highlights beside the path: core's half orange over the black.
	const ORANGE = [255, 128, 0];
	const wasPaused = await gm.evaluate(() => game.paused);
	const pause = (paused) => gm.evaluate((paused) => game.togglePause(paused, { broadcast: true }), paused);
	p.cleanup(() => pause(wasPaused));
	await gm.evaluate((id) => game.users.get(id).update({ color: "#ff8000" }), playerId);
	// Core fades what lies under a resting pointer (CONFIG.Canvas.hoverFade: after 250 ms, over 750 ms) to its occluded
	// alpha, the held ghost too, and how far depends on its timing: held off on the player's page while the hero is
	// dragged, so the ghost is read at its own alpha
	const hoverDelay = await pl.evaluate(() => {
		const { delay } = CONFIG.Canvas.hoverFade;
		CONFIG.Canvas.hoverFade.delay = 3600000;
		return delay;
	});
	p.cleanup(() => pl.evaluate((delay) => {
		CONFIG.Canvas.hoverFade.delay = delay;
	}, hoverDelay).catch(() => {}));
	await pause(false);
	const unpaused = await until(pl, () => !game.paused && (game.user.color.css === "#ff8000"));
	const readAll = async (points) => {
		const out = [];
		for (const point of points) out.push(await screenPixel(pl, point));
		return out;
	};
	const overCount = () => pl.evaluate(() => (canvas.fogBrush.overFog?.current ?? [])
		.filter((s) => s.over).reduce((n, s) => n + s.shapes.length, 0));
	/**
	 * The player drags the hero by dy: `read(from, to, at)` before, while held, and once it has moved and stands
	 * still, `at` where the ghost stands while held (core may leave it a little short of the pointer), else `to`.
	 * With `ghost`, while held: how the ghost reads with Fog Brush's layer hidden, and, should `ghost.ok(held, white)`
	 * say no, a screenshot of both.
	 */
	const dragHero = async (dy, read, ghost) => {
		const { from, to, y } = await pl.evaluate(({ id, dy }) => {
			const t = canvas.tokens.get(id);
			const { x, y } = t.center;
			return { from: { x, y }, to: { x, y: y + dy }, y: t.document.y };
		}, { id: ids.hero, dy });
		await hidePause(pl);
		await screenAt(pl, { x: from.x, y: (from.y + to.y) / 2 });
		const before = await read(from, to, to);
		const [a, b] = await pl.evaluate((pts) => pts.map((pt) => canvas.clientCoordinatesFromCanvas(pt)), [from, to]);
		await pl.mouse.move(a.x, a.y, { steps: 3 });
		await pl.mouse.down();
		await pl.mouse.move(b.x, b.y, { steps: 20 });
		await pl.waitForTimeout(scaled(600));
		const drawnOver = await overCount();
		// Where the ghost stands, and the brightness core's shader gives its white: its alpha (core's hover fade is
		// held off, above)
		const { at, ghostWhite, ghostFade } = await pl.evaluate(() => {
			const mesh = canvas.tokens.preview.children[0]?.mesh;
			return {
				at: mesh && { x: mesh.x, y: mesh.y },
				ghostWhite: mesh ? Math.round(255 * mesh.worldAlpha * mesh.unoccludedAlpha) : null,
				ghostFade: mesh && { ...mesh._occlusionState, hover: mesh._hoverFadeState.occlusion }
			};
		});
		const held = await read(from, to, at ?? to);
		const off = at && { x: Math.round(at.x - to.x), y: Math.round(at.y - to.y) };
		console.log(`  note  the ghost while held: white ${ghostWhite}, occlusion ${JSON.stringify(ghostFade)}, `
			+ `off the pointer by ${JSON.stringify(off)}`);
		let heldBare = null;
		if (ghost) {
			const ok = ghost.ok(held, ghostWhite);
			if (!ok) await p.shot(pl, "ghost-held");
			await pl.evaluate(() => canvas.fogBrush.visible = false);
			await pl.waitForTimeout(scaled(200));
			heldBare = await ghost.bare(at ?? to);
			if (!ok) await p.shot(pl, "ghost-held-layer-hidden");
			await pl.evaluate(() => canvas.fogBrush.visible = true);
			await pl.waitForTimeout(scaled(100));
		}
		await pl.mouse.up();
		// Off the hero, over bare map: core shows a hovered token's ruler
		await pl.mouse.move(b.x - 400, b.y, { steps: 5 });
		const moved = await until(pl, ({ id, y }) => {
			const t = canvas.tokens.get(id);
			return (Math.abs(t.document.y - y) >= 100) && (Math.abs(t.y - t.document.y) < 1) && !t.ruler?.visible;
		}, { id: ids.hero, y }, { timeout: 10000 });
		await pl.waitForTimeout(scaled(800));
		const after = await read(from, to, to);
		return { before, held, after, drawnOver, ghostWhite, heldBare, moved: Boolean(moved) };
	};
	const heroSize = await pl.evaluate((id) => canvas.tokens.get(id).h, ids.hero);
	// Clear of the hero at both ends, and of its name below it once it stands where it was dropped
	const pathStrip = (from, to) => {
		const points = [];
		const way = Math.sign(to.y - from.y);
		const ends = [from.y + (way * ((heroSize / 2) + 20)), to.y - (way * ((heroSize / 2) + 80))];
		for (let y = Math.min(...ends); y <= Math.max(...ends); y += 6) points.push({ x: from.x, y });
		return readAll(points);
	};
	// The ghost's face, beside the path's line (core's mystery man is white there, below the eyes)
	const ghostFace = (at) => ({ x: at.x - (heroSize * 0.1), y: at.y + (heroSize * 0.12) });
	const ghostShown = (px, white) => (white >= 90) && near(px, [white, white, white], 16);
	// Core's distance labels are HTML over the canvas: hidden, so that what is read is the canvas
	await pl.addStyleTag({ content: "#measurement { visibility: hidden !important; }" });
	const drag = await dragHero(-2 * heroSize,
		async (from, to, at) => [...await pathStrip(from, to), await screenPixel(pl, ghostFace(at))],
		{ ok: (held, white) => ghostShown(held.at(-1), white), bare: (at) => screenPixel(pl, ghostFace(at)) });
	const strip = (px) => px.slice(0, -1);
	const path = { ...drag, before: strip(drag.before), held: strip(drag.held), after: strip(drag.after) };
	const ghost = { before: drag.before.at(-1), held: drag.held.at(-1), white: drag.ghostWhite, bare: drag.heldBare };
	const litCounts = ({ before, held, after }) => Object.fromEntries(Object.entries({ before, held, after })
		.map(([k, v]) => [k, `${v.filter((px) => !black(px)).length} of ${v.length} not fog`]));
	const orange = path.held.filter((px) => near(px, ORANGE, 24)).length;
	console.log(`  note  the ruler's path, held: ${orange} of ${path.held.length} read orange; drawn over: ${path.drawnOver}`);
	p.check(Boolean(unpaused) && path.moved && path.before.every(black) && (orange >= 2) && path.after.every(black),
		"dragged by the player, the ruler's path shows over the fog in the player's colour (fog before, and once moved)",
		{ orange, drawnOver: path.drawnOver, moved: path.moved, ...litCounts(path) });
	console.log(`  note  the ghost's face, held: ${ghost.held} (core's white for it ${ghost.white}; before ${ghost.before})`);
	p.check(black(ghost.before) && ghostShown(ghost.held, ghost.white),
		"the ghost of the hero being dragged shows over the fog: its white face as core draws it, on black (fog before)",
		ghost);
	await gm.evaluate(() => canvas.scene.update({ grid: { type: 1 } }));
	const squared = await until(pl, (id) => canvas.ready && canvas.grid.isSquare && canvas.tokens.get(id)?.mesh?.visible
		&& Boolean(canvas.fogBrush?.overFog), ids.hero, { timeout: 30000 });
	await pl.evaluate((id) => {
		canvas.tokens.activate();
		canvas.tokens.get(id).control({ releaseOthers: true });
	}, ids.hero);
	await pl.waitForTimeout(scaled(600));
	// The middles of the two spaces either side of the path, halfway along it and where the hero is dropped (core
	// may highlight only the spaces a move starts and ends on). The hero stands on the last two once moved.
	const spaces = (from, to) => pl.evaluate(({ from, to }) => {
		const size = canvas.grid.size;
		const middle = (v) => (Math.floor(v / size) * size) + (size / 2);
		const rows = [middle((from.y + to.y) / 2), middle(to.y)];
		return rows.flatMap((y) => [from.x - (size / 2), from.x + (size / 2)].map((x) => ({ x: middle(x), y })));
	}, { from, to }).then(readAll);
	const squares = await dragHero(2 * heroSize, spaces);
	const half = ORANGE.map((c) => c / 2);
	console.log(`  note  the spaces the ruler highlights, held: ${squares.held.join(" ")} (half orange ${half.join(",")})`);
	const halfOrange = squares.held.some((px) => near(px, half, 12));
	const fogAround = squares.before.every(black) && squares.after.slice(0, 2).every(black);
	p.check(Boolean(squared) && squares.moved && halfOrange && fogAround,
		"on a square grid, the spaces the ruler highlights show over the fog, half orange on black (fog before and after)",
		squares);
	await gm.evaluate(() => canvas.scene.update({ grid: { type: 0 } }));
	await until(pl, () => canvas.ready && canvas.grid.isGridless, null, { timeout: 30000 });
	await until(gm, () => canvas.ready && canvas.grid.isGridless, null, { timeout: 30000 });
	await pause(wasPaused);

	// Core shows a user a hidden token they control (Token#isVisible), and dragging the hero may have left it
	// controlled: let it go first
	await pl.evaluate(() => canvas.tokens.releaseAll());
	await gm.evaluate((id) => canvas.tokens.get(id).document.update({ hidden: true }), ids.hero);
	const hid = await untilHidden("tokens", ids.hero);
	// What is still cut out or drawn over, source by source, if anything
	const left = hid || await pl.evaluate((id) => ({
		hero: canvas.tokens.get(id)?.mesh?.visible,
		sources: (canvas.fogBrush.overFog?.sources ?? []).map((source) => [...source.shapes()]
			.filter((x) => !x.destroyed && x.visible && x.renderable && (x.worldAlpha > 0))
			.map((x) => `${x.constructor.name}${x.name ? ` ${x.name}` : ""}`))
	}), ids.hero);
	p.check(Boolean(hid), "a hidden token the player owns, not selected, is not cut out: the player is not shown it", left);

	// Show Over the Fog, each Tile's own choice. The tokens go, and a Tile with the same image stands where the hero
	// stood. With nothing over the fog, the player's layer draws straight, not into a texture of its own.
	await gm.evaluate((ids) => canvas.scene.deleteEmbeddedDocuments("Token", Object.values(ids)), ids);
	const straight = await until(pl, () => !canvas.tokens.placeables.length
		&& (canvas.fogBrush.filters?.[0]?.enabled === false), null, { timeout: 10000 });
	p.check(Boolean(straight), "with nothing over the fog, the player's layer draws straight, not into a texture of its own");
	const tileId = await gm.evaluate(async () => {
		const r = canvas.dimensions.sceneRect;
		const [tile] = await canvas.scene.createEmbeddedDocuments("Tile", [{
			texture: { src: "icons/svg/mystery-man.svg" }, width: 200, height: 200,
			x: r.x + (r.width * 0.86), y: r.y + (r.height * 0.3)
		}]);
		return tile.id;
	});
	// A Tile stands at its x and y by its texture's anchor (the middle, by default)
	const tileFace = await gm.evaluate((id) => {
		const { x, y, width, height, texture: { anchorX, anchorY } } = canvas.scene.tiles.get(id);
		return { x: x + ((0.5 - anchorX) * width), y: y + ((0.5 - anchorY) * height) + (width * 0.12) };
	}, tileId);
	await until(pl, (id) => canvas.tiles.get(id)?.mesh?.texture?.valid, tileId);
	const tileLook = () => lookAt(tileFace);
	let tile = await tileLook();
	console.log(`  note  tile, unmarked: ${tile.shown} (layer hidden ${tile.bare})`);
	p.check(white(tile.bare) && black(tile.shown), "a Tile not marked stays under the fog on the player's screen (its image white with the layer hidden)", tile);

	// Its sheet: the box at the end of the Appearance tab, unticked. Ticked, the sheet's live preview of the Tile is
	// cut out at once, before saving; saved, the choice is on the Tile.
	await gm.evaluate((id) => canvas.scene.tiles.get(id).sheet.render({ force: true }), tileId);
	const sheet = gm.locator(".application.tile-config").last();
	await sheet.waitFor({ state: "visible", timeout: scaled(10000) });
	await sheet.locator('nav [data-tab="appearance"]').click();
	const box = sheet.locator('.tab[data-tab="appearance"] input[name="flags.fog-brush.overFog"]');
	await box.waitFor({ state: "visible", timeout: scaled(5000) }).catch(() => {});
	const boxCount = await box.count();
	const boxSeen = { count: boxCount, visible: await box.isVisible(), ticked: boxCount ? await box.isChecked() : "" };
	p.check((boxSeen.count === 1) && boxSeen.visible && (boxSeen.ticked === false),
		"the Tile's sheet has a Show Over the Fog box, unticked, on its Appearance tab", boxSeen);
	if (boxSeen.count === 1) await box.check();
	const previewCut = await until(gm, (id) => {
		const shapes = canvas.fogBrush.overFog?.shapes() ?? [];
		const preview = shapes.find((m) => m.object?.isPreview && (m.object.document.id === id));
		return preview ? { preview: true, saved: canvas.scene.tiles.get(id).getFlag("fog-brush", "overFog") ?? null } : null;
	}, tileId, { timeout: 10000 });
	p.check(previewCut?.preview === true && previewCut.saved === null,
		"ticked, the sheet's preview of the Tile is cut out of the fog at once, before it is saved", previewCut);
	await sheet.locator('button[type="submit"]').click();
	const saved = await until(gm, (id) => canvas.scene.tiles.get(id)?.getFlag("fog-brush", "overFog") === true, tileId,
		{ timeout: 10000 });
	p.check(Boolean(saved), "saved, the choice is on the Tile (flags.fog-brush.overFog)");

	// On the player's screen
	const tileOn = await until(pl, (id) => {
		const L = canvas.fogBrush;
		return (L.overFog?.shapes() ?? []).includes(canvas.tiles.get(id)?.mesh) && (L.filters?.[0]?.enabled === true);
	}, tileId, { timeout: 10000 });
	tile = await tileLook();
	console.log(`  note  tile, marked: ${tile.shown} (layer hidden ${tile.bare}), fog beside ${tile.fog}`);
	p.check(Boolean(tileOn) && near(tile.shown, tile.bare, 4),
		"the marked Tile shows over the fog on the player's screen, as with the layer hidden, the layer in a texture of its own", tile);
	p.check(black(tile.fog), "the fog beside the marked Tile stays fog", tile.fog);
	await gm.evaluate((id) => canvas.scene.tiles.get(id).update({ hidden: true }), tileId);
	const tileHid = await untilHidden("tiles", tileId);
	tile = await tileLook();
	p.check(Boolean(tileHid) && black(tile.shown), "a hidden marked Tile is not cut out: the player is not shown it", { tileHid, shown: tile.shown });

	// Token vision on, global light (a token sees whatever is in its line of sight), the player's fog blue so core's
	// darkness stands apart from it, a wall from top to bottom at x 1550 between the Tile (shown again) and the hero,
	// whose token has sight and stands left of the wall.
	const BLUE = [48, 80, 128];
	const heroToken = await gm.evaluate(async ({ id, hero, img }) => {
		await canvas.scene.tiles.get(id).update({ hidden: false });
		await canvas.scene.createEmbeddedDocuments("Wall", [{ c: [1550, 0, 1550, 1500] }]);
		const actor = game.actors.getName(hero);
		const [token] = await canvas.scene.createEmbeddedDocuments("Token", [{
			actorId: actor.id, name: actor.name, texture: { src: img }, x: 1000, y: 600,
			sight: { enabled: true, range: 100 }
		}]);
		await canvas.scene.update({
			tokenVision: true, "environment.globalLight.enabled": true, "flags.fog-brush.playerColorTint": "#305080"
		});
		return token.id;
	}, { id: tileId, hero: HERO, img: MAN });
	/** Move the hero's token at once, with no animation and no path. */
	const teleport = (x, y) => gm.evaluate(({ id, x, y }) => canvas.scene.tokens.get(id).move([{ x, y, action: "displace" }]),
		{ id: heroToken, x, y });
	const sightReady = await until(pl, (id) => canvas.ready && canvas.scene.tokenVision && canvas.visibility.visible
		&& (canvas.fogBrush.getSetting("playerColorTint") === "#305080") && canvas.tiles.get(id)?.mesh?.visible
		&& (canvas.tokens.placeables.length === 1) && !canvas.visibility.testVisibility({ x: 1720, y: 450 }), tileId,
	{ timeout: 30000 });
	const sightOn = {
		player: await pl.evaluate(() => canvas.fogBrush.overFog?.sources[0]?.sight?.enabled ?? null),
		gm: await gm.evaluate(() => canvas.fogBrush.overFog?.sources[0]?.sight?.enabled ?? null)
	};
	p.check(Boolean(sightReady) && (sightOn.player === true) && (sightOn.gm === false),
		"under token vision the Tiles' cut is kept to the player's sight (core's vision mask: on for the player, off for the GM)",
		sightOn);
	await pl.waitForTimeout(scaled(800));
	tile = await tileLook();
	console.log(`  note  tile, out of sight: ${tile.shown} (layer hidden ${tile.bare}), fog beside ${tile.fog}`);
	p.check(near(tile.shown, BLUE, 6) && near(tile.fog, BLUE, 6),
		"a marked Tile out of the player's sight stays fog, no silhouette of core's darkness through it", tile);
	await teleport(1880, 1000);
	const inSight = await until(pl, () => canvas.visibility.testVisibility({ x: 1720, y: 450 }));
	await pl.waitForTimeout(scaled(800));
	tile = await tileLook();
	console.log(`  note  tile, in sight: ${tile.shown} (layer hidden ${tile.bare})`);
	p.check(Boolean(inSight) && white(tile.bare) && near(tile.shown, tile.bare, 4),
		"once the player's token sees it, the marked Tile shows over the fog, as with the layer hidden", { inSight, ...tile });

	// A roof: token vision off again, the marked Tile given core's parchment picture (opaque), raised above the tokens
	// and set to fade to nothing while a token is under it. Read at a corner of it the hero never covers.
	await gm.evaluate(async (id) => {
		await canvas.scene.update({ tokenVision: false });
		await canvas.scene.tiles.get(id).update({
			"texture.src": "ui/parchment.jpg", elevation: 20,
			occlusion: { modes: [CONST.OCCLUSION_MODES.FADE], alpha: 0 }
		});
	}, tileId);
	const roofReady = await until(pl, (id) => {
		const m = canvas.tiles.get(id)?.mesh;
		return canvas.ready && !canvas.scene.tokenVision && !canvas.visibility.visible && (m?.elevation === 20)
			&& m.texture?.valid && String(m.texture.baseTexture?.resource?.src ?? "").includes("parchment");
	}, tileId, { timeout: 30000 });
	const ROOF = { x: 1800, y: 530 };
	const roofLook = async () => ({
		...await lookAt(ROOF), occluded: await pl.evaluate((id) => canvas.tiles.get(id)?.mesh?.occluded ?? null, tileId)
	});
	const bright = (px) => px.every((c) => c >= 150);
	let roof = await roofLook();
	console.log(`  note  roof, the hero outside: ${roof.shown} (layer hidden ${roof.bare})`);
	p.check(Boolean(roofReady) && (roof.occluded === false) && bright(roof.bare) && near(roof.shown, roof.bare, 4),
		"a marked roof shows over the fog, as with the layer hidden (token vision off)", roof);
	const parchment = roof.bare;
	await teleport(1670, 400);
	const under = await until(pl, (id) => canvas.tiles.get(id)?.mesh?.occluded === true, tileId, { timeout: 10000 });
	await pl.waitForTimeout(scaled(1500));
	roof = await roofLook();
	console.log(`  note  roof, the hero under it: ${roof.shown} (layer hidden ${roof.bare})`);
	const insideBare = !near(roof.bare, parchment, 20) && !near(roof.bare, BLUE, 30);
	p.check(Boolean(under) && near(roof.shown, BLUE, 6) && insideBare,
		"with the player's token under it, the roof fades and the unrevealed inside stays fog", roof);
	await teleport(1880, 1000);
	const out = await until(pl, (id) => canvas.tiles.get(id)?.mesh?.occluded === false, tileId, { timeout: 10000 });
	await pl.waitForTimeout(scaled(1500));
	roof = await roofLook();
	console.log(`  note  roof, the hero out again: ${roof.shown} (layer hidden ${roof.bare})`);
	p.check(Boolean(out) && bright(roof.bare) && near(roof.shown, roof.bare, 4),
		"with the token out again, the roof shows over the fog again", roof);
} catch(err) {
	await p.threw(err);
}
await p.finish();
