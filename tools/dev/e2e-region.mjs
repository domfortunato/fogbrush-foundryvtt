#!/usr/bin/env node
// dev:region: the API doc's Region example, run as written. The script is read out of docs/api.md ("Example: reveal a
// room when a player walks in") and given to an Execute Script behaviour on Token Enters, on a Region over a room
// (the Scene's right half, behind a wall with a doorway from y 600 to 900):
// - a monster (no player owner) walking in reveals nothing and the behaviour stays on;
// - the player moving their hero in reveals the room in one undoable event, the left room behind the wall stays
//   fogged, the player's screen shows it, and the behaviour switches itself off;
// - walking out and back in adds nothing;
// - enabling the behaviour again with the hero inside reveals again (the doc's first note);
// - enabled with only the monster inside, nothing;
// - two of the player's tokens walking in together (one move, so the script starts for both at once) reveal once;
// - on another Level of the Scene than the one the GM views, a player's token walking in reveals nothing and the
//   behaviour stays on; with the GM viewing another Scene, the same (the doc's second note).
import fs from "node:fs";
import {
	CLEAR, FOG, PROBE_TAG, fogState, maskAt, probe, probeScene, scaled, until, untilEvents, untilMask, viewScene
} from "./lib.mjs";

const p = probe("dev:region", { watchdogMs: 240000 });

const ROOM_MIDDLE = { x: 1500, y: 750 };
const ROOM_CORNER = { x: 1950, y: 50 };
const BEHIND_WALL = { x: 300, y: 150 };
const HERO = `${PROBE_TAG} Hero`;
const DEFAULT_LEVEL = "defaultLevel0000";

/** The example's script, as docs/api.md gives it; null when the doc has no such example. */
function docScript() {
	const doc = fs.readFileSync(new URL("../../docs/api.md", import.meta.url), "utf8");
	const at = doc.indexOf("## Example: reveal a room when a player walks in");
	if (at < 0) return null;
	return doc.slice(at).match(/```js\r?\n([\s\S]*?)```/)?.[1] ?? null;
}

/** Move a token, as the page's user. */
const move = (page, id, x, y) => page.evaluate(async ({ id, x, y }) => {
	await canvas.scene.tokens.get(id).update({ x, y });
}, { id, x, y });

/** Move tokens in one operation, as the page's user: [[id, x, y], ...]. */
const moveAll = (page, moves) => page.evaluate(async (moves) => {
	await canvas.scene.updateEmbeddedDocuments("Token", moves.map(([_id, x, y]) => ({ _id, x, y })));
}, moves);

/** The Region's one behaviour is disabled (true), enabled (false); read on the viewed Scene. */
const disabled = (page) => page.evaluate(() => canvas.scene.regions.contents[0].behaviors.contents[0].disabled);
const setDisabled = (page, v) => page.evaluate(async (v) => {
	await canvas.scene.regions.contents[0].behaviors.contents[0].update({ disabled: v });
}, v);
const untilOff = (page) => until(page, () => canvas.scene.regions.contents[0].behaviors.contents[0].disabled === true);

try {
	const source = docScript();
	p.check(source?.includes("revealFromPoint"), "docs/api.md has the Region example's script", source);
	if (!source) throw new Error("no script to run");

	const { gm, pl, playerId } = await p.gmAndPlayer();
	const sceneId = await probeScene(p, gm, "region");
	// Core refuses a player's move while the game is paused, so it is unpaused meanwhile.
	const wasPaused = await gm.evaluate(() => game.paused);
	const pause = (v) => gm.evaluate((v) => game.togglePause(v, { broadcast: true }), v);
	p.cleanup(() => pause(wasPaused));
	await pause(false);

	await gm.evaluate(async (source) => {
		await canvas.scene.createEmbeddedDocuments("Wall", [{ c: [1000, 0, 1000, 600] }, { c: [1000, 900, 1000, 1500] }]);
		await canvas.scene.createEmbeddedDocuments("Region", [{
			name: "Room",
			shapes: [{ type: "rectangle", x: 1000, y: 0, width: 1000, height: 1500 }],
			behaviors: [{ type: "executeScript", name: "Reveal the room", system: { events: ["tokenEnter"], source } }]
		}]);
	}, source);
	const built = await until(gm, () => canvas.walls.placeables.length === 2 && canvas.scene.regions.size === 1);
	p.check(Boolean(built), "the Scene has its wall with a doorway and the Region with the doc's script");

	// Tokens top-left at x 400, level with the doorway: the monster's centre at y 700, the hero's at 850.
	const [hero, monster] = await p.actorTokens(gm, [
		{ name: HERO, fx: 0.2, fy: 800 / 1500, owner: playerId },
		{ name: `${PROBE_TAG} Monster`, fx: 0.2, fy: 650 / 1500 }
	]);
	await viewScene(pl, sceneId);
	const inside = (id, n = 1) => until(gm, ({ id, n }) => canvas.scene.tokens.get(id)?.regions.size === n, { id, n });
	let m = await maskAt(gm, [ROOM_MIDDLE, ROOM_CORNER, BEHIND_WALL]);
	p.check(m?.every((v) => v === FOG), "the whole Scene is fogged to begin with", m);

	await move(gm, monster, 1400, 650);
	p.check(Boolean(await inside(monster)), "the monster is inside the Region");
	await gm.waitForTimeout(scaled(2500));
	let s = await fogState(gm);
	m = await maskAt(gm, [ROOM_MIDDLE]);
	let off = await disabled(gm);
	p.check(s.events === 0 && m?.[0] === FOG && off === false, "a monster walking in reveals nothing and the behaviour stays on",
		{ events: s.events, m, disabled: off });

	await move(pl, hero, 1400, 800);
	p.check(Boolean(await inside(hero)), "the player's hero is inside the Region, moved by the player");
	s = await untilEvents(gm, 1);
	m = await maskAt(gm, [ROOM_MIDDLE, ROOM_CORNER, BEHIND_WALL]);
	p.check(s.events === 1 && s.lastOps === 1 && s.lastShapes.join() === "3", "the hero walking in saves one reveal of one polygon", s);
	p.check(m?.[0] === CLEAR && m?.[1] === CLEAR, "the room is revealed, its middle and its far corner", m);
	p.check(m?.[2] === FOG, "the left room behind the wall stays fogged", m);
	p.check(await untilOff(gm), "the behaviour then switched itself off");
	p.check((await untilMask(pl, ROOM_MIDDLE, CLEAR)) === CLEAR, "the player's own screen shows the room revealed");

	await move(pl, hero, 400, 800);
	await inside(hero, 0);
	await move(pl, hero, 1400, 800);
	await inside(hero);
	await gm.waitForTimeout(scaled(2500));
	s = await fogState(gm);
	p.check(s.events === 1, "walking out and back in adds nothing: the behaviour is off", s.events);

	await setDisabled(gm, false);
	s = await untilEvents(gm, 2);
	p.check(s.events === 2 && await untilOff(gm), "enabling it again with the hero inside reveals again, then it switches off again",
		s.events);

	await move(pl, hero, 400, 800);
	await inside(hero, 0);
	await setDisabled(gm, false);
	await gm.waitForTimeout(scaled(1500));
	s = await fogState(gm);
	off = await disabled(gm);
	p.check(s.events === 2 && off === false, "enabled again with only the monster inside: nothing, the monster is ignored",
		{ events: s.events, disabled: off });

	// Two of the player's tokens walk in together: core starts the script for each at once, and one reveals.
	const [sidekick] = await p.actorTokens(gm, [{ name: `${PROBE_TAG} Sidekick`, fx: 0.2, fy: 700 / 1500, owner: playerId }]);
	await moveAll(pl, [[hero, 1400, 800], [sidekick, 1400, 700]]);
	await inside(hero);
	await inside(sidekick);
	await untilEvents(gm, 3);
	await gm.waitForTimeout(scaled(2500));
	s = await fogState(gm);
	p.check(s.events === 3 && await untilOff(gm), "two of the player's tokens walking in together reveal once, then it switches off",
		s.events);

	// Another Level of the Scene: a token of the player's walks in up there while the GM views the ground floor.
	await moveAll(pl, [[hero, 400, 800], [sidekick, 400, 700]]);
	await inside(hero, 0);
	await inside(sidekick, 0);
	const upstairs = await gm.evaluate(async () => {
		const [level] = await canvas.scene.createEmbeddedDocuments("Level", [{ name: "Upstairs", elevation: { bottom: 20, top: 40 } }]);
		return level.id;
	});
	await until(gm, () => canvas.ready && (canvas.scene.levels.size === 2));
	const [climber] = await p.actorTokens(gm, [
		{ name: `${PROBE_TAG} Climber`, fx: 0.2, fy: 800 / 1500, owner: playerId, token: { level: upstairs, elevation: 20 } }
	]);
	await setDisabled(gm, false);
	await gm.waitForTimeout(scaled(1500));
	await move(pl, climber, 1400, 800);
	await inside(climber);
	await gm.waitForTimeout(scaled(2500));
	s = await fogState(gm);
	const up = await gm.evaluate((id) => ({
		viewed: canvas.level?.id, climber: canvas.scene.tokens.get(id)?.level,
		disabled: canvas.scene.regions.contents[0].behaviors.contents[0].disabled
	}), climber);
	p.check(s.events === 3 && up.disabled === false && up.viewed === DEFAULT_LEVEL && up.climber === upstairs,
		"a player's token walking in on another Level than the GM's reveals nothing there and leaves the behaviour on",
		{ events: s.events, ...up, upstairs });
	await move(pl, climber, 400, 800);
	await inside(climber, 0);

	const otherId = await probeScene(p, gm, "region-other");
	await move(pl, hero, 1400, 800);
	await gm.waitForTimeout(scaled(2500));
	const away = await gm.evaluate(({ sceneId, name }) => {
		const scene = game.scenes.get(sceneId);
		return {
			inside: scene.tokens.getName(name)?.regions.size ?? null,
			disabled: scene.regions.contents[0].behaviors.contents[0].disabled,
			viewing: canvas.scene.id
		};
	}, { sceneId, name: HERO });
	p.check(away.inside === 1 && away.disabled === false && away.viewing === otherId,
		"with the GM on another Scene, the hero walking in leaves the behaviour on", away);
	await viewScene(gm, sceneId);
	s = await fogState(gm);
	p.check(s.events === 3, "and nothing was revealed meanwhile", s.events);
} catch(err) {
	await p.threw(err);
}
await p.finish();
