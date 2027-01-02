#!/usr/bin/env node
// dev:config: the fog's look, per Scene and for the world.
// - The control's cog opens this Scene's fog configuration, showing the world's defaults;
// - saving a GM alpha and a player tint there stores them as this Scene's flags (and only what
//   differs from the defaults), leaves the world setting alone, and redraws the fog with them;
// - the world's defaults window (Configure Settings) shows the world's values, not this Scene's, and saves
//   (with no overlay image chosen, a blank path the setting once refused);
// - Reset in the Scene's window asks first, then drops the Scene's values, and the fog is drawn with the defaults
//   again; answered No, it changes nothing;
// - a value the Scene does not set stays the world's when the world's changes while the Scene's window is open;
// - a colour the fog cannot be drawn in is not saved on the Scene;
// - Save and Reset are one Scene update each: every update redraws the canvas on each other client.
// - the window has no Mask Sorting Order (retired), and saving a Scene that still carries it clears it.
// - the Assistant GM opacity is a blank number field (the GM opacity), saved as a flag and blanked again.
// - each Scene's window is its own (its id and title name the Scene; the cog brings an open one forward, with what
//   was typed in it), its
//   labels belong to its fields, and saving it while another Scene is viewed leaves the canvas on that Scene.
// - the Fog Texture section's Preset fills in a look's fog colour (GM's and players') and colour, saves nothing until
//   Save, shows the look when the window opens on its colours again, and none once a colour is changed by hand;
// - Cloud Fog and the Blurred Map are one or the other: ticking either unticks the other.
// - the Pattern above the Preset list, and under it the two colours it fills in, one after the other;
// - the Preset list offers the chosen pattern's looks only, each list on none of them for colours that are not one
//   of its looks: with Space, Violet Nebula, which fills in both nebula colours (and no Stars box: the stars are
//   Space's own); with Clouds the six Clouds looks, Night Smoke emptying the second colour; with Stone the four Stone
//   looks, with Earth the two Earth looks; Granite and Loam fill in their colours and empty the second colour, the
//   pattern as it was; saved, the window opens on Stone with the Stone looks and Granite chosen.
// The world setting is put back as it was found.
import {
	clickTool, dialogButton, fogControl, near, probe, probeScene, scaled, sweep, until, untilFogAlpha, viewScene
} from "./lib.mjs";

const p = probe("dev:config", { watchdogMs: 240000 });

/** Count the viewed Scene's updates from now on (its updateScene hook calls on this client). */
const countUpdates = (page) => page.evaluate(() => {
	if (window.__fogBrushUpdates) Hooks.off("updateScene", window.__fogBrushUpdates.hook);
	const id = canvas.scene.id;
	const state = { n: 0 };
	state.hook = Hooks.on("updateScene", (scene) => {
		if (scene.id === id) state.n += 1;
	});
	window.__fogBrushUpdates = state;
});
const updates = (page) => page.evaluate(() => window.__fogBrushUpdates?.n ?? null);

/** Values shown in a fog configuration window: the inputs whose name ends with each key. */
const shown = (page, selector) => page.evaluate((selector) => {
	const form = document.querySelector(selector);
	if (!form) return null;
	const val = (k) => form.querySelector(`[name$=".${k}"], [name="${k}"]`)?.value ?? null;
	return { gmColorAlpha: val("gmColorAlpha"), gmColorTint: val("gmColorTint"), playerColorTint: val("playerColorTint") };
}, selector);

/** Set a form control by its name's last key, the way a user's edit ends: a value, then a change event. */
const setField = (page, selector, key, value) => page.evaluate(({ selector, key, value }) => {
	const el = document.querySelector(selector)?.querySelector(`[name$=".${key}"], [name="${key}"]`);
	if (!el) return false;
	el.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return true;
}, { selector, key, value });

try {
	const page = await p.gmPage();
	await sweep(page);
	const sceneId = await probeScene(p, page, "config");
	const SCENE = `#fog-brush-scene-config-${sceneId}`;
	/** Open the Scene's fog window from the control's cog. */
	const openSceneWindow = async () => {
		await fogControl(page);
		await clickTool(page, "sceneConfig");
		await page.waitForSelector(SCENE, { timeout: scaled(10000) });
	};
	const save = (selector) => page.locator(`${selector} button[type="submit"]`).first().click();
	const closeFogWindows = async () => {
		await page.evaluate(() => {
			for (const app of foundry.applications.instances.values()) if (app.id.startsWith("fog-brush-")) app.close({ animate: false });
		});
		await page.waitForTimeout(scaled(500));
	};
	// As a Scene saved while Mask Sorting Order existed carries it
	await page.evaluate(() => canvas.scene.setFlag("fog-brush", "fogImageOverlayZIndex", 4000));
	await fogControl(page);
	const world = await page.evaluate(() => {
		const c = game.settings.get("fog-brush", "config");
		return { gmColorAlpha: c.gmColorAlpha, playerColorTint: String(c.playerColorTint) };
	});
	console.log(`  note  world defaults: ${JSON.stringify(world)}`);

	// The Scene's window.
	await openSceneWindow();
	const win = await page.evaluate((sel) => {
		const el = document.querySelector(sel);
		const app = foundry.applications.instances.get(sel.slice(1));
		const labelled = [...el.querySelectorAll("label[for]")].filter((l) => el.querySelector(`[id="${l.htmlFor}"]`)).length;
		const order = Boolean(el.querySelector("[name$=\".fogImageOverlayZIndex\"]"));
		return { title: app?.title ?? null, scene: canvas.scene.name, inputs: el.querySelectorAll("input[id], select[id]").length, labelled, order };
	}, SCENE);
	p.check(win.order === false, "the window has no Mask Sorting Order: the Fog Picture is always on top", win);
	p.check(win.title?.endsWith(win.scene), "the Scene's fog window is its own, its title naming the Scene", win);
	p.check(win.inputs > 0 && win.labelled > 0, "the window's labels belong to its fields (its fields have ids)", win);
	await clickTool(page, "sceneConfig");
	// Windows only: the fields inside one carry ids that start with the window's own
	const windows = await page.evaluate(() => document.querySelectorAll(".application[id^=\"fog-brush-scene-config\"]").length);
	p.check(windows === 1, "the cog a second time brings the open window forward, not a second one", windows);
	let v = await shown(page, SCENE);
	p.check(Number(v?.gmColorAlpha) === world.gmColorAlpha, "the Scene's fog window opens on the world's GM alpha", { shown: v, world });
	await setField(page, SCENE, "gmColorAlpha", 41);
	await clickTool(page, "sceneConfig");
	await page.waitForTimeout(scaled(500));
	v = await shown(page, SCENE);
	p.check(Number(v?.gmColorAlpha) === 41, "brought forward by the cog, the open window keeps what was typed in it", v);
	p.check(await setField(page, SCENE, "gmColorAlpha", 30) && await setField(page, SCENE, "playerColorTint", "#336699"), "the GM alpha and player tint fields can be edited");
	await countUpdates(page);
	await save(SCENE);
	// The window saves one key per update, in the settings' order, so wait for the last of the two.
	const flags = await until(page, () => {
		const f = canvas.scene.flags["fog-brush"] ?? {};
		return f.gmColorAlpha === 30 && "playerColorTint" in f ? f : null;
	});
	p.check(flags?.gmColorAlpha === 30 && String(flags?.playerColorTint).toLowerCase() === "#336699", "saving stores the GM alpha and player tint as this Scene's flags", flags);
	p.check(flags && !("gmColorTint" in flags) && !("blurEnable" in flags), "values equal to the world's defaults are not stored on the Scene", flags && Object.keys(flags));
	p.check(flags && !("fogImageOverlayZIndex" in flags), "saving clears the Scene's retired Mask Sorting Order", flags && Object.keys(flags));
	const after = await page.evaluate(() => game.settings.get("fog-brush", "config").gmColorAlpha);
	p.check(after === world.gmColorAlpha, "the world setting is unchanged", after);
	const alpha = await untilFogAlpha(page, 0.3);
	p.check(near(alpha || 0, 0.3), "the fog is redrawn at the Scene's 30% GM alpha", alpha);
	// The window redraws the canvas after its last write, so every update has landed by now.
	const saves = await updates(page);
	p.check(saves === 1, "saving the Scene's fog window is one Scene update", saves);

	// The world's window must not show this Scene's override.
	const WORLD = "#fog-brush-world-config";
	await closeFogWindows();
	await page.evaluate(() => new (game.settings.menus.get("fog-brush.config").type)().render({ force: true }));
	await page.waitForSelector(WORLD, { timeout: scaled(10000) });
	v = await shown(page, WORLD);
	p.check(Number(v?.gmColorAlpha) === world.gmColorAlpha, "the world's defaults window shows the world's GM alpha, not this Scene's", { shown: v, world });

	// The world's window saves, with no overlay image chosen (a blank path); then the world is put back.
	const putBack = (a) => page.evaluate(async (a) => {
		const c = game.settings.get("fog-brush", "config");
		if (c.gmColorAlpha !== a) await game.settings.set("fog-brush", "config", { ...c, gmColorAlpha: a });
	}, a);
	p.cleanup(() => putBack(world.gmColorAlpha));
	const changed = world.gmColorAlpha === 55 ? 56 : 55;
	const overlay = await page.evaluate(() => game.settings.get("fog-brush", "config").fogImageOverlayFilePath || "");
	await setField(page, WORLD, "gmColorAlpha", changed);
	await save(WORLD);
	const worldSaved = await until(page, (a) => game.settings.get("fog-brush", "config").gmColorAlpha === a, changed);
	p.check(Boolean(worldSaved), `the world's defaults window saves${overlay ? "" : " with no overlay image chosen"}`,
		await page.evaluate(() => game.settings.get("fog-brush", "config").gmColorAlpha));
	await putBack(world.gmColorAlpha);
	await until(page, (a) => canvas.ready && game.settings.get("fog-brush", "config").gmColorAlpha === a, world.gmColorAlpha);
	await page.waitForTimeout(scaled(1000));
	await closeFogWindows();

	// Reset asks first: No changes nothing; Yes drops the Scene's values.
	await openSceneWindow();
	await countUpdates(page);
	await page.locator(`${SCENE} button[data-action="reset"]`).first().click();
	await dialogButton(page, "no");
	await page.waitForTimeout(scaled(800));
	const kept = await page.evaluate(() => canvas.scene.flags["fog-brush"]?.gmColorAlpha ?? null);
	const keptUpdates = await updates(page);
	p.check(kept === 30 && keptUpdates === 0, "Reset asks first, and answered No changes nothing", { kept, keptUpdates });
	await page.locator(`${SCENE} button[data-action="reset"]`).first().click();
	await dialogButton(page, "yes");
	const cleared = await until(page, () => {
		const f = canvas.scene.flags["fog-brush"] ?? {};
		return !("gmColorAlpha" in f) && !("playerColorTint" in f) ? f : null;
	});
	p.check(Boolean(cleared), "Reset drops the Scene's GM alpha and player tint", cleared);
	const back = await untilFogAlpha(page, 0.6);
	p.check(near(back || 0, 0.6), "after Reset the fog is drawn at the world's 60% GM alpha again", back);
	const resets = await updates(page);
	p.check(resets === 1, "Reset in the Scene's fog window is one Scene update", resets);
	const visible = await page.evaluate(() => canvas.scene.getFlag("fog-brush", "visible"));
	p.check(visible === true, "Reset leaves the fog switched on (it drops settings, not the Scene's state)", visible);
	await closeFogWindows();

	// The world's GM alpha changes while the Scene's window shows it: saved as shown, the Scene still takes the world's
	await openSceneWindow();
	await putBack(changed);
	await until(page, (a) => canvas.ready && game.settings.get("fog-brush", "config").gmColorAlpha === a, changed);
	await page.waitForTimeout(scaled(800));
	await save(SCENE);
	await page.waitForTimeout(scaled(1500));
	const inherited = await page.evaluate(() => canvas.scene.flags["fog-brush"]?.gmColorAlpha ?? null);
	p.check(inherited === null, "saved as shown, a value the Scene does not set stays the world's, changed meanwhile",
		inherited);
	await putBack(world.gmColorAlpha);
	await until(page, (a) => canvas.ready && game.settings.get("fog-brush", "config").gmColorAlpha === a, world.gmColorAlpha);
	await page.waitForTimeout(scaled(800));

	// A colour the fog cannot be drawn in is refused, and the Scene's canvas still draws
	await openSceneWindow();
	await setField(page, SCENE, "playerColorTint", "not a colour");
	await countUpdates(page);
	await save(SCENE);
	await page.waitForTimeout(scaled(1500));
	const refused = await page.evaluate(() => ({
		tint: canvas.scene.flags["fog-brush"]?.playerColorTint ?? null, ready: canvas.ready, fog: Boolean(canvas.fogBrush?.fogColorLayer)
	}));
	p.check(refused.tint === null && refused.ready && refused.fog, "a colour the fog cannot be drawn in is not saved", refused);
	await closeFogWindows();

	// The Assistant GM opacity: blank by default, meaning the GM opacity.
	const assistantField = async () => {
		await openSceneWindow();
		return page.evaluate((sel) => {
			const el = document.querySelector(sel)?.querySelector("[name$=\".assistantColorAlpha\"]");
			return el ? { type: el.type, value: el.value, placeholder: el.getAttribute("placeholder") } : null;
		}, SCENE);
	};
	let field = await assistantField();
	p.check(field?.type === "number" && field.value === "" && Number(field.placeholder) === world.gmColorAlpha,
		"the window's Assistant GM opacity is a blank number field with the GM opacity as its placeholder", field);
	await setField(page, SCENE, "assistantColorAlpha", 25);
	await save(SCENE);
	const stored = await until(page, () => canvas.scene.flags["fog-brush"]?.assistantColorAlpha === 25);
	p.check(Boolean(stored), "saving 25 stores it as this Scene's Assistant GM opacity");
	await page.waitForTimeout(scaled(800));
	field = await assistantField();
	p.check(field?.value === "25", "the window shows the Scene's Assistant GM opacity when it opens again", field);
	await setField(page, SCENE, "assistantColorAlpha", "");
	await save(SCENE);
	const blanked = await until(page, () => !("assistantColorAlpha" in (canvas.scene.flags["fog-brush"] ?? {})));
	p.check(Boolean(blanked), "saved blank, the Scene has no Assistant GM opacity of its own (not a stored null)");

	// The Clouds section's Preset: a look's three colours filled in, kept only by Save
	await page.waitForTimeout(scaled(800));
	const preset = async () => {
		await openSceneWindow();
		return page.evaluate((sel) => {
			const form = document.querySelector(sel);
			const select = form?.querySelector("select.fog-brush-preset");
			const val = (k) => String(form?.querySelector(`[name$=".${k}"]`)?.value ?? "").toLowerCase();
			return select ? {
				chosen: select.value, options: [...select.options].map((o) => o.value),
				inClouds: Boolean(select.closest("fieldset")?.querySelector("[name$='.cloudsColor']")),
				gm: val("gmColorTint"), player: val("playerColorTint"), clouds: val("cloudsColor")
			} : null;
		}, SCENE);
	};
	const choose = (value) => page.evaluate(({ sel, value }) => {
		const select = document.querySelector(sel)?.querySelector("select.fog-brush-preset");
		if (!select) return false;
		select.value = value;
		select.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}, { sel: SCENE, value });
	let look = await preset();
	p.check(Boolean(look?.inClouds) && (look.chosen === "") && look.options.includes("nightSmoke"),
		"the Clouds section has a Preset list, on none of its looks for the world's colours", look);
	// The Pattern above the Preset list, whose looks are the pattern's; what a look fills in lies together under it
	const order = await page.evaluate((sel) => {
		const group = (el) => el?.closest(".form-group");
		const form = document.querySelector(sel);
		const list = group(form?.querySelector("select.fog-brush-preset"));
		const names = [];
		for (let row = list?.nextElementSibling; row && (names.length < 2); row = row.nextElementSibling) {
			names.push(row.querySelector("[name]")?.name ?? null);
		}
		return { above: list?.previousElementSibling?.querySelector("[name]")?.name ?? null, under: names };
	}, SCENE);
	p.check(Boolean(order.above?.endsWith(".cloudsPattern") && order.under[0]?.endsWith(".cloudsColor")
		&& order.under[1]?.endsWith(".cloudsColor2")),
	"the Pattern above the Preset list; under it the Color and then the Second Color", order);
	await countUpdates(page);
	await choose("nightSmoke");
	await page.waitForTimeout(scaled(300));
	look = await page.evaluate((sel) => {
		const form = document.querySelector(sel);
		const val = (k) => String(form?.querySelector(`[name$=".${k}"]`)?.value ?? "").toLowerCase();
		return {
			chosen: form?.querySelector("select.fog-brush-preset")?.value,
			gm: val("gmColorTint"), player: val("playerColorTint"), clouds: val("cloudsColor")
		};
	}, SCENE);
	const unsaved = await updates(page);
	p.check((look.gm === "#0c0e16") && (look.player === "#0c0e16") && (look.clouds === "#343a4a")
		&& (look.chosen === "nightSmoke") && (unsaved === 0),
	"choosing Night Smoke fills in the GM's and players' fog colour and the cloud colour, and saves nothing yet",
	{ look, unsaved });
	await save(SCENE);
	const saved = await until(page, () => {
		const css = (k) => foundry.utils.Color.from(canvas.fogBrush.getSetting(k)).css;
		return (css("gmColorTint") === "#0c0e16") && (css("playerColorTint") === "#0c0e16")
			&& (css("cloudsColor") === "#343a4a");
	});
	await page.waitForTimeout(scaled(800));
	look = await preset();
	p.check(Boolean(saved) && (look?.chosen === "nightSmoke"),
		"saved, the Scene's fog takes the look's colours, and the window opens on Night Smoke again", { saved, look });
	await setField(page, SCENE, "cloudsColor", "#ff0000");
	const byHand = await page.evaluate((sel) => document.querySelector(sel)?.querySelector("select.fog-brush-preset")
		?.value, SCENE);
	p.check(byHand === "", "a colour changed by hand shows no preset", byHand);
	const filledIn = () => page.evaluate((sel) => {
		const form = document.querySelector(sel);
		const val = (k) => String(form?.querySelector(`[name$=".${k}"]`)?.value ?? "").toLowerCase();
		return {
			chosen: form?.querySelector("select.fog-brush-preset")?.value, gm: val("gmColorTint"),
			player: val("playerColorTint"), clouds: val("cloudsColor"), clouds2: val("cloudsColor2"),
			starsBox: Boolean(form?.querySelector("[name$='.stars']")), pattern: val("cloudsPattern"),
			options: [...(form?.querySelector("select.fog-brush-preset")?.options ?? [])].map((o) => o.value)
		};
	}, SCENE);
	// The list offers the chosen pattern's looks only, and a look fills in its colours under the pattern chosen
	const CLOUD_LOOKS = ["", "nightSmoke", "storm", "grayMist", "dust", "miasma", "ash"];
	const SPACE_LOOKS = ["", "violetNebula"];
	const STONE_LOOKS = ["", "granite", "slate", "sandstone", "basalt", "obsidian"];
	const EARTH_LOOKS = ["", "loam", "clay", "peat"];
	const offers = (seen, looks) => seen.options.join() === looks.join();
	await setField(page, SCENE, "cloudsPattern", "space");
	await page.waitForTimeout(scaled(300));
	const spaceList = await filledIn();
	await choose("violetNebula");
	await page.waitForTimeout(scaled(300));
	const space = await filledIn();
	p.check(offers(spaceList, SPACE_LOOKS) && (spaceList.chosen === "") && !spaceList.starsBox
		&& (space.pattern === "space") && (space.gm === "#05060c") && (space.player === "#05060c")
		&& (space.clouds === "#6a3f96") && (space.clouds2 === "#18505a") && (space.chosen === "violetNebula"),
	"the Pattern set to Space: the list offers Violet Nebula, which fills in its fog colour and both nebula colours; "
		+ "the window has no Stars box", { spaceList, space });
	await setField(page, SCENE, "cloudsPattern", "clouds");
	await page.waitForTimeout(scaled(300));
	const cloudList = await filledIn();
	await choose("nightSmoke");
	await page.waitForTimeout(scaled(300));
	const smoke = await filledIn();
	p.check(offers(cloudList, CLOUD_LOOKS) && (cloudList.chosen === "") && (smoke.clouds2 === "")
		&& (smoke.chosen === "nightSmoke"),
	"the Pattern set to Clouds: the list offers the six Clouds looks, and no other, on none for Violet Nebula's "
		+ "colours; Night Smoke empties the second colour", { cloudList, smoke });
	await setField(page, SCENE, "cloudsColor2", "#18505a");
	await setField(page, SCENE, "cloudsPattern", "stone");
	await page.waitForTimeout(scaled(300));
	const stoneList = await filledIn();
	p.check(offers(stoneList, STONE_LOOKS) && (stoneList.chosen === "") && (stoneList.clouds === "#343a4a"),
		"the Pattern set to Stone: the list offers the four Stone looks only, on none for the colours shown, which stay",
		stoneList);
	await choose("granite");
	await page.waitForTimeout(scaled(300));
	const granite = await filledIn();
	p.check((granite.pattern === "stone") && (granite.gm === "#1c1c1f") && (granite.player === "#1c1c1f")
		&& (granite.clouds === "#6b6a66") && (granite.clouds2 === "") && (granite.chosen === "granite"),
	"choosing Granite fills in its colours and empties the second colour, the pattern still Stone", granite);
	await save(SCENE);
	const savedStone = await until(page, () => canvas.fogBrush.getSetting("cloudsPattern") === "stone");
	await page.waitForTimeout(scaled(800));
	await openSceneWindow();
	const reopened = await filledIn();
	p.check(Boolean(savedStone) && (reopened.pattern === "stone") && offers(reopened, STONE_LOOKS)
		&& (reopened.chosen === "granite"),
	"saved, the window opens on Stone, offering the Stone looks, with Granite chosen", { savedStone, reopened });
	await setField(page, SCENE, "cloudsPattern", "earth");
	await page.waitForTimeout(scaled(300));
	const earthList = await filledIn();
	await choose("loam");
	await page.waitForTimeout(scaled(300));
	const loam = await filledIn();
	p.check(offers(earthList, EARTH_LOOKS) && (earthList.chosen === "") && (loam.pattern === "earth")
		&& (loam.gm === "#1a120b") && (loam.player === "#1a120b") && (loam.clouds === "#5e4128")
		&& (loam.clouds2 === "") && (loam.chosen === "loam"),
	"the Pattern set to Earth: the list offers Loam and Clay; choosing Loam fills in its colours", { earthList, loam });
	await setField(page, SCENE, "cloudsPattern", "clouds");
	await page.waitForTimeout(scaled(300));
	const cloudsAgain = await filledIn();
	p.check(offers(cloudsAgain, CLOUD_LOOKS) && (cloudsAgain.chosen === "") && (cloudsAgain.clouds === "#5e4128"),
		"back to Clouds with Loam's colours: the Clouds looks again, on none of them", cloudsAgain);

	// Cloud Fog and the Blurred Map are one or the other: ticking either unticks the other, and nothing is saved yet
	const tick = (key) => page.evaluate(({ sel, key }) => {
		const box = document.querySelector(sel)?.querySelector(`[name$=".${key}"]`);
		if (!box) return false;
		box.checked = true;
		box.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}, { sel: SCENE, key });
	const boxes = () => page.evaluate((sel) => {
		const form = document.querySelector(sel);
		const on = (k) => form?.querySelector(`[name$=".${k}"]`)?.checked ?? null;
		return { clouds: on("clouds"), blurredMap: on("blurredMap") };
	}, SCENE);
	await countUpdates(page);
	await tick("blurredMap");
	await tick("clouds");
	await page.waitForTimeout(scaled(300));
	const cloudsOn = await boxes();
	await tick("blurredMap");
	await page.waitForTimeout(scaled(300));
	const mapOn = await boxes();
	const switchSaved = await updates(page);
	p.check((cloudsOn.clouds === true) && (cloudsOn.blurredMap === false) && (mapOn.blurredMap === true)
		&& (mapOn.clouds === false) && (switchSaved === 0),
	"ticking Cloud Fog unticks the Blurred Map, and ticking the Blurred Map unticks Cloud Fog, saving nothing yet",
	{ cloudsOn, mapOn, switchSaved });
	await closeFogWindows();

	// Saved while another Scene is viewed: the setting goes to the window's Scene, the canvas stays put.
	// The other Scene is made first and viewed by hand: viewScene closes every open window.
	await page.waitForTimeout(scaled(800));
	const otherId = await probeScene(p, page, "config other", { view: false });
	await openSceneWindow();
	await page.evaluate((id) => game.scenes.get(id).view(), otherId);
	const there = await until(page, (id) => canvas.ready && canvas.scene?.id === id, otherId, { timeout: 60000 });
	if (!there) throw new Error("the other Scene never came onto the canvas");
	await page.waitForTimeout(scaled(800));
	await setField(page, SCENE, "gmColorAlpha", 45);
	await save(SCENE);
	const savedThere = await until(page, (id) => game.scenes.get(id)?.flags["fog-brush"]?.gmColorAlpha === 45, sceneId);
	await page.waitForTimeout(scaled(1500));
	const viewing = await page.evaluate(() => canvas.scene?.id);
	p.check(Boolean(savedThere) && viewing === otherId, "saving a Scene's window while another is viewed saves to its Scene and leaves the canvas where it is", { savedThere, viewing, otherId, sceneId });
	await viewScene(page, sceneId);
} catch(err) {
	await p.threw(err);
}
await p.finish();
