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
// - the list's blank entry, for colours that are no look, reads Your Custom Colors;
// - Use a Fog Texture ticked on the module's default colours starts on the lightest Clouds look, Gray Mist, its
//   colours filled in; ticked on colours of one's own, it keeps them;
// - the Preset list offers the chosen pattern's looks only, and a Pattern change starts on that pattern's lightest
//   look, its colours filled in: with Space, Crimson Nebula (the list offering Violet, Crimson and Golden Nebula and
//   Deep Space; Violet Nebula fills in both nebula colours; no Stars box: the stars are Space's own); with Clouds,
//   Gray Mist, among the six Clouds looks, Night Smoke emptying the second colour; with Stone, Sandstone, among the
//   five Stone looks; with Earth, Clay, among the three Earth looks; Granite and Loam fill in their colours and empty
//   the second colour, the pattern as it was; saved, the window opens on Stone with the Stone looks and Granite chosen.
// - every label sits on one line, and the labels name the fog's colours and opacities as the fog's (GM Fog Color, not
//   GM Background Color) and each section's switch as "Use a ..."; the world's window is Default Fog Configuration;
// - a setting that does nothing is greyed out (disabled, its row dimmed): Blur and Darken while the Blurred Map is
//   off; the Fog Texture's Pattern, Preset, colours, Strength, Size and Drift while it is off, the Second Pattern
//   Color except for Space, Drift for Stone and Earth; the Fog Picture's file and opacities while Use a Fog Picture
//   is unticked; ticking one switch and so unticking the other greys and ungreys their rows;
// - a greyed value is kept when the window is saved: a Scene's own Blur, and the world's Blur from its window;
// - Use a Fog Picture ticked with a file saves both; unticked and saved, the file stays chosen.
// - a Space look's second colour, saved and then greyed out under Stone, does not stop the list showing Granite;
// - a Save that changes nothing (a Scene that emptied Space's second colour under a world that has one) updates
//   nothing and does not draw the canvas again;
// - Reset keeps the window scrolled where it was.
// Screenshots of the window (top, middle, bottom) go to the shots folder.
// The world setting is put back as it was found.
import {
	clickTool, dialogButton, fogControl, near, probe, probeScene, scaled, sweep, until, untilFogAlpha, viewScene
} from "./lib.mjs";

const p = probe("dev:config", { watchdogMs: 300000 });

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

/** The settings each section's switch greys out, by their names' last key ("preset": the Preset list). */
const BLUR_ROWS = ["blurredMapStrength", "blurredMapDim"];
const TEXTURE_ROWS = ["cloudsPattern", "preset", "cloudsColor", "cloudsColor2", "cloudsStrength", "cloudsSize", "cloudsDrift"];
const PICTURE_ROWS = ["fogImageOverlayFilePath", "fogImageOverlayGMAlpha", "fogImageOverlayPlayerAlpha"];
/** Greyed out in this probe's Scene window whatever else is shown: the Scene has no padding, so no margin to reach. */
const NO_MARGIN = "removableMargin";
const PICTURE = "ui/parchment.jpg";

/**
 * A window's greyed-out settings: the keys whose control is disabled, sorted; and any whose row is dimmed when its
 * control is not, or the other way round.
 */
const greyed = (page, selector) => page.evaluate((selector) => {
	const form = document.querySelector(selector);
	const off = new Set();
	const mismatched = new Set();
	for (const el of form?.querySelectorAll("[name^='fog-brush.config.'], select.fog-brush-preset") ?? []) {
		const key = el.name ? el.name.split(".").pop() : "preset";
		const disabled = el.matches(":disabled");
		if (disabled) off.add(key);
		if (disabled !== Boolean(el.closest(".form-group")?.classList.contains("fog-brush-off"))) mismatched.add(key);
	}
	return { off: [...off].sort(), mismatched: [...mismatched] };
}, selector);
const rows = (...lists) => lists.flat().sort().join();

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
	const labels = await page.evaluate((sel) => {
		const form = document.querySelector(sel);
		const wrapped = [];
		for (const label of form.querySelectorAll(".form-group > label")) {
			const style = getComputedStyle(label);
			const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.2);
			const height = label.getBoundingClientRect().height;
			if (height > line * 1.5) wrapped.push(`${label.textContent.trim()} (${Math.round(height)} px, line ${line} px)`);
		}
		const text = (key) => {
			const el = form.querySelector(`[name$=".${key}"]`);
			return el ? form.querySelector(`label[for="${el.id}"]`)?.textContent.trim() ?? null : null;
		};
		const names = ["gmColorTint", "gmColorAlpha", "assistantColorAlpha", "playerColorTint", "playerFogAlpha",
			"matchBackground", "removableMargin", "blurredMap", "clouds", "cloudsColor", "cloudsColor2", "fogPicture"];
		return { count: form.querySelectorAll(".form-group > label").length, wrapped, names: names.map(text) };
	}, SCENE);
	p.check((labels.count > 10) && (labels.wrapped.length === 0), "every label in the window sits on one line", labels);
	p.check(labels.names.join("|") === ["GM Fog Color", "GM Fog Opacity", "Assistant GM Fog Opacity", "Player Fog Color",
		"Player Fog Opacity", "Match the Background", "Tools Reach the Margin", "Use the Blurred Map", "Use a Fog Texture",
		"Pattern Color", "Second Pattern Color", "Use a Fog Picture"].join("|"),
	"the labels call the fog's colours and opacities the fog's, and each section's switch \"Use a ...\"; Match the "
		+ "Background and Tools Reach the Margin with them", labels.names);
	// Screenshots down the window, for a person to look at
	for (const [name, at] of [["top", 0], ["middle", 0.5], ["bottom", 1]]) {
		await page.evaluate(({ sel, at }) => {
			const box = [...document.querySelectorAll(`${sel} .window-content, ${sel} .scrollable`)]
				.find((el) => el.scrollHeight > el.clientHeight);
			if (box) box.scrollTop = (box.scrollHeight - box.clientHeight) * at;
		}, { sel: SCENE, at });
		await page.waitForTimeout(scaled(200));
		await p.shot(page, `window-${name}`);
	}
	// Opened on the world's defaults, every switch off: each section's settings greyed out
	const opened = await greyed(page, SCENE);
	const switches = await page.evaluate((sel) => ["blurredMap", "clouds", "fogPicture"]
		.map((k) => document.querySelector(sel)?.querySelector(`[name$=".${k}"]`)?.checked ?? null), SCENE);
	p.check(switches.every((on) => on === false)
		&& (opened.off.join() === rows(BLUR_ROWS, TEXTURE_ROWS, PICTURE_ROWS, NO_MARGIN))
		&& (opened.mismatched.length === 0),
	"with the Blurred Map, the Fog Texture and the Fog Picture off, each one's settings are greyed out, the rest not",
	{ switches, opened });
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
	// A world Blur not the setting's own, greyed out in the world's window: saving must keep it
	const worldBlur = await page.evaluate(() => game.settings.get("fog-brush", "config").blurredMapStrength);
	const blurSet = worldBlur === 37 ? 38 : 37;
	const setWorldBlur = (b) => page.evaluate(async (b) => {
		const c = game.settings.get("fog-brush", "config");
		if (c.blurredMapStrength !== b) await game.settings.set("fog-brush", "config", { ...c, blurredMapStrength: b });
	}, b);
	p.cleanup(() => setWorldBlur(worldBlur));
	await setWorldBlur(blurSet);
	await until(page, (b) => canvas.ready && game.settings.get("fog-brush", "config").blurredMapStrength === b, blurSet);
	await page.waitForTimeout(scaled(800));
	await page.evaluate(() => new (game.settings.menus.get("fog-brush.config").type)().render({ force: true }));
	await page.waitForSelector(WORLD, { timeout: scaled(10000) });
	v = await shown(page, WORLD);
	p.check(Number(v?.gmColorAlpha) === world.gmColorAlpha, "the world's defaults window shows the world's GM alpha, not this Scene's", { shown: v, world });
	const worldTitle = await page.evaluate((sel) => foundry.applications.instances.get(sel.slice(1))?.title, WORLD);
	p.check(worldTitle === "Default Fog Configuration", "the world's window is called Default Fog Configuration, as its menu is",
		worldTitle);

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
	const blurKept = await page.evaluate(() => game.settings.get("fog-brush", "config").blurredMapStrength);
	p.check(blurKept === blurSet, `saved with the Blurred Map off, the world keeps its Blur (${blurSet}), greyed out in the window`,
		blurKept);
	await putBack(world.gmColorAlpha);
	await setWorldBlur(worldBlur);
	await until(page, (b) => canvas.ready && game.settings.get("fog-brush", "config").blurredMapStrength === b, worldBlur);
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

	/** Tick (or untick) a box in the Scene's window, as a click does. */
	const tick = (key, on = true) => page.evaluate(({ sel, key, on }) => {
		const box = document.querySelector(sel)?.querySelector(`[name$=".${key}"]`);
		if (!box) return false;
		box.checked = on;
		box.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}, { sel: SCENE, key, on });

	// The Fog Texture section's Preset: a look's three colours filled in, kept only by Save. The Scene has a Blur of its
	// own, greyed out (the Blurred Map is off): saving keeps it.
	await page.waitForTimeout(scaled(800));
	await page.evaluate(() => canvas.scene.setFlag("fog-brush", "blurredMapStrength", 33));
	await until(page, () => canvas.ready && canvas.fogBrush?.getSetting("blurredMapStrength") === 33);
	await page.waitForTimeout(scaled(800));
	const preset = async () => {
		await openSceneWindow();
		return page.evaluate((sel) => {
			const form = document.querySelector(sel);
			const select = form?.querySelector("select.fog-brush-preset");
			const val = (k) => String(form?.querySelector(`[name$=".${k}"]`)?.value ?? "").toLowerCase();
			return select ? {
				chosen: select.value, options: [...select.options].map((o) => o.value),
				none: select.querySelector("option[value='']")?.textContent ?? null,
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
	/** What the Preset list and the colours it fills in show now, and the list's looks. */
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
	/** Whether what is shown is a look: its id chosen, its fog colour for the GM and players, its colours. */
	const showsLook = (seen, id, fog, clouds, clouds2 = "") => (seen.chosen === id) && (seen.gm === fog)
		&& (seen.player === fog) && (seen.clouds === clouds) && (seen.clouds2 === clouds2);
	let look = await preset();
	p.check(Boolean(look?.inClouds) && (look.chosen === "") && look.options.includes("nightSmoke"),
		"the Clouds section has a Preset list, on none of its looks for the world's colours", look);
	p.check(look?.none === "Your Custom Colors", "the list's entry for colours that are no look reads Your Custom Colors",
		look?.none);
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
	// The module's default colours, as a Scene that never set its own shows them (the pattern first: a Pattern change
	// fills in a look)
	for (const [key, value] of [["cloudsPattern", "clouds"], ["gmColorTint", "#000000"], ["playerColorTint", "#000000"],
		["cloudsColor", "#343a4a"], ["cloudsColor2", ""]]) await setField(page, SCENE, key, value);
	await countUpdates(page);
	await tick("clouds");
	await page.waitForTimeout(scaled(300));
	const textured = await greyed(page, SCENE);
	p.check((textured.off.join() === rows(BLUR_ROWS, "cloudsColor2", PICTURE_ROWS, NO_MARGIN)) && (textured.mismatched.length === 0),
		"Use a Fog Texture ticked: its settings are no longer greyed out, but for the Second Pattern Color (Space only)",
		textured);
	const startLook = await filledIn();
	const startSaved = await updates(page);
	p.check(showsLook(startLook, "grayMist", "#6a7078", "#c3c8cf") && (startSaved === 0),
		"ticked on the default colours, the list starts on the lightest Clouds look, Gray Mist, its colours filled in, "
			+ "nothing saved yet", { startLook, startSaved });
	await page.evaluate((sel) => document.querySelector(`${sel} select.fog-brush-preset`)?.closest("fieldset")
		?.scrollIntoView(), SCENE);
	await p.shot(page, "window-texture");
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
	const ownBlur = await page.evaluate(() => canvas.scene.flags["fog-brush"]?.blurredMapStrength ?? null);
	p.check(ownBlur === 33, "the Scene's own Blur, greyed out while the Blurred Map is off, is kept by the save", ownBlur);
	await setField(page, SCENE, "cloudsColor", "#ff0000");
	const byHand = await page.evaluate((sel) => document.querySelector(sel)?.querySelector("select.fog-brush-preset")
		?.value, SCENE);
	p.check(byHand === "", "a colour changed by hand shows no preset", byHand);
	// The list offers the chosen pattern's looks only; a Pattern change starts on its lightest look, filled in
	const CLOUD_LOOKS = ["", "nightSmoke", "storm", "grayMist", "dust", "miasma", "ash"];
	const SPACE_LOOKS = ["", "violetNebula", "crimsonNebula", "goldenNebula", "deepSpace"];
	const STONE_LOOKS = ["", "granite", "slate", "sandstone", "basalt", "obsidian"];
	const EARTH_LOOKS = ["", "loam", "clay", "peat"];
	const offers = (seen, looks) => seen.options.join() === looks.join();
	await setField(page, SCENE, "cloudsPattern", "space");
	await page.waitForTimeout(scaled(300));
	const spaceList = await filledIn();
	const spaceRows = await greyed(page, SCENE);
	p.check(spaceRows.off.join() === rows(BLUR_ROWS, PICTURE_ROWS, NO_MARGIN), "with Space, the Second Pattern Color and Drift are in use",
		spaceRows);
	await choose("violetNebula");
	await page.waitForTimeout(scaled(300));
	const space = await filledIn();
	p.check(offers(spaceList, SPACE_LOOKS) && showsLook(spaceList, "crimsonNebula", "#0c0406", "#8c2a35", "#b8682a")
		&& !spaceList.starsBox && (space.pattern === "space") && showsLook(space, "violetNebula", "#05060c", "#6a3f96", "#18505a"),
	"the Pattern set to Space: the list offers Violet, Crimson and Golden Nebula and Deep Space, starting on the lightest, "
		+ "Crimson Nebula, filled in; Violet Nebula fills in its fog colour and both nebula colours; no Stars box",
	{ spaceList, space });
	await setField(page, SCENE, "cloudsPattern", "clouds");
	await page.waitForTimeout(scaled(300));
	const cloudList = await filledIn();
	await choose("nightSmoke");
	await page.waitForTimeout(scaled(300));
	const smoke = await filledIn();
	p.check(offers(cloudList, CLOUD_LOOKS) && showsLook(cloudList, "grayMist", "#6a7078", "#c3c8cf")
		&& (smoke.clouds2 === "") && (smoke.chosen === "nightSmoke"),
	"the Pattern set to Clouds: the list offers the six Clouds looks, and no other, starting on Gray Mist with its "
		+ "colours, the second emptied; Night Smoke too", { cloudList, smoke });
	// A Space look saved, so the Scene keeps a second colour that Stone below takes none of (greyed out, not saved)
	await setField(page, SCENE, "cloudsPattern", "space");
	await page.waitForTimeout(scaled(300));
	await choose("violetNebula");
	await save(SCENE);
	const savedSpace = await until(page, () => (canvas.fogBrush.getSetting("cloudsPattern") === "space")
		&& Boolean(canvas.fogBrush.getSetting("cloudsColor2")));
	await page.waitForTimeout(scaled(800));
	await openSceneWindow();
	await setField(page, SCENE, "cloudsPattern", "space");
	await setField(page, SCENE, "cloudsColor2", "#18505a");
	await setField(page, SCENE, "cloudsPattern", "stone");
	await page.waitForTimeout(scaled(300));
	const stoneList = await filledIn();
	const stoneRows = await greyed(page, SCENE);
	p.check(stoneRows.off.join() === rows(BLUR_ROWS, "cloudsColor2", "cloudsDrift", PICTURE_ROWS, NO_MARGIN),
		"with Stone, the Second Pattern Color and Drift are greyed out: stone takes neither", stoneRows);
	p.check(offers(stoneList, STONE_LOOKS) && showsLook(stoneList, "sandstone", "#2a1d12", "#8a6a45"),
		"the Pattern set to Stone: the list offers the five Stone looks only, starting on the lightest, Sandstone, its "
			+ "colours filled in and the second emptied", stoneList);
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
	p.check(Boolean(savedSpace) && Boolean(savedStone) && (reopened.pattern === "stone") && offers(reopened, STONE_LOOKS)
		&& (reopened.chosen === "granite"),
	"saved, the window opens on Stone, offering the Stone looks, with Granite chosen, though the Space look saved "
		+ "before left its second colour", { savedSpace, savedStone, reopened });
	await setField(page, SCENE, "cloudsPattern", "earth");
	await page.waitForTimeout(scaled(300));
	const earthList = await filledIn();
	await choose("loam");
	await page.waitForTimeout(scaled(300));
	const loam = await filledIn();
	p.check(offers(earthList, EARTH_LOOKS) && showsLook(earthList, "clay", "#2e170f", "#86482f")
		&& (loam.pattern === "earth") && showsLook(loam, "loam", "#1a120b", "#5e4128"),
	"the Pattern set to Earth: the list offers Loam, Clay and Peat, starting on the lightest, Clay, filled in; choosing "
		+ "Loam fills in its colours", { earthList, loam });
	await setField(page, SCENE, "cloudsPattern", "clouds");
	await page.waitForTimeout(scaled(300));
	const cloudsAgain = await filledIn();
	p.check(offers(cloudsAgain, CLOUD_LOOKS) && showsLook(cloudsAgain, "grayMist", "#6a7078", "#c3c8cf"),
		"back to Clouds from Loam: the Clouds looks again, starting on Gray Mist, filled in", cloudsAgain);
	// Ticked again on colours of one's own, they stay
	await tick("clouds", false);
	await setField(page, SCENE, "gmColorTint", "#123456");
	await tick("clouds");
	await page.waitForTimeout(scaled(300));
	const ownKept = await filledIn();
	p.check((ownKept.gm === "#123456") && (ownKept.player === "#6a7078") && (ownKept.clouds === "#c3c8cf")
		&& (ownKept.chosen === ""), "Use a Fog Texture ticked on colours of one's own keeps them: Your Custom Colors",
	ownKept);

	// Cloud Fog and the Blurred Map are one or the other: ticking either unticks the other, and nothing is saved yet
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
	const mapRows = await greyed(page, SCENE);
	const switchSaved = await updates(page);
	p.check((cloudsOn.clouds === true) && (cloudsOn.blurredMap === false) && (mapOn.blurredMap === true)
		&& (mapOn.clouds === false) && (switchSaved === 0),
	"ticking Cloud Fog unticks the Blurred Map, and ticking the Blurred Map unticks Cloud Fog, saving nothing yet",
	{ cloudsOn, mapOn, switchSaved });
	p.check((mapRows.off.join() === rows(TEXTURE_ROWS, PICTURE_ROWS, NO_MARGIN)) && (mapRows.mismatched.length === 0),
		"the Blurred Map ticked and so the Fog Texture unticked: Blur and Darken in use, the texture's settings greyed out",
		mapRows);
	await closeFogWindows();

	// Use a Fog Picture: ticked, its file and opacities are in use, and a file chosen is saved with it; unticked and
	// saved, the file stays chosen
	await page.waitForTimeout(scaled(800));
	await openSceneWindow();
	await tick("fogPicture");
	await page.waitForTimeout(scaled(300));
	const pictureOn = await greyed(page, SCENE);
	await setField(page, SCENE, "fogImageOverlayFilePath", PICTURE);
	await save(SCENE);
	const pictureSaved = await until(page, (path) => (canvas.fogBrush?.getSetting("fogPicture") === true)
		&& (canvas.fogBrush.getSetting("fogImageOverlayFilePath") === path), PICTURE);
	p.check(Boolean(pictureSaved) && !pictureOn.off.some((k) => PICTURE_ROWS.includes(k))
		&& (pictureOn.mismatched.length === 0),
	"Use a Fog Picture ticked: the file and opacities are in use, and the file chosen is saved with the box",
	{ pictureOn, pictureSaved });
	await page.waitForTimeout(scaled(800));
	await openSceneWindow();
	await tick("fogPicture", false);
	await page.waitForTimeout(scaled(300));
	const pictureOff = await greyed(page, SCENE);
	await save(SCENE);
	const keptFile = await until(page, (path) => (canvas.fogBrush?.getSetting("fogPicture") === false)
		&& (canvas.scene.flags["fog-brush"]?.fogImageOverlayFilePath === path), PICTURE);
	p.check(Boolean(keptFile) && PICTURE_ROWS.every((k) => pictureOff.off.includes(k)),
		"unticked, the file and opacities are greyed out, and saved, the file stays chosen", { pictureOff, keptFile });
	await page.evaluate(() => canvas.scene.update({
		flags: { "fog-brush": { fogPicture: _del, fogImageOverlayFilePath: _del } }
	}));
	await page.waitForTimeout(scaled(800));

	// A Scene on Space with no second colour of its own, under a world that has one: a Save that changes nothing
	// updates nothing and draws nothing
	const worldSecond = await page.evaluate(() => {
		const second = game.settings.get("fog-brush", "config").cloudsColor2;
		return (second === null) || (second === undefined) ? null : foundry.utils.Color.from(second).css;
	});
	await page.evaluate(async () => {
		const c = game.settings.get("fog-brush", "config");
		await game.settings.set("fog-brush", "config", { ...c, cloudsColor2: "#18505a" });
	});
	await page.waitForTimeout(scaled(1500));
	await page.evaluate(async () => {
		await canvas.scene.update({ flags: { "fog-brush": { clouds: true, cloudsPattern: "space", cloudsColor2: "" } } });
		await canvas.draw();
	});
	await until(page, () => canvas.ready && (canvas.fogBrush?.getSetting("cloudsColor2") === ""), null, { timeout: 20000 });
	await page.waitForTimeout(scaled(800));
	await openSceneWindow();
	await countUpdates(page);
	await page.evaluate(() => {
		window.__fogBrushDraws = 0;
		Hooks.on("canvasReady", () => window.__fogBrushDraws++);
	});
	await save(SCENE);
	await page.waitForTimeout(scaled(2000));
	const unchanged = { updates: await updates(page), draws: await page.evaluate(() => window.__fogBrushDraws) };
	p.check((unchanged.updates === 0) && (unchanged.draws === 0),
		"a Scene that emptied Space's second colour under a world that has one: a Save that changes nothing updates "
			+ "nothing and does not draw the canvas again", unchanged);

	// Reset keeps the window where it was scrolled to
	await openSceneWindow();
	const scrolled = await page.evaluate(async (id) => {
		const app = foundry.applications.instances.get(id);
		app.setPosition({ height: 480 });
		await new Promise((resolve) => {
			setTimeout(resolve, 200);
		});
		const body = app.parts?.body;
		if (!body) return null;
		body.scrollTop = 250;
		return { top: body.scrollTop, scrolls: body.scrollHeight > body.clientHeight };
	}, SCENE.slice(1));
	await page.locator(`${SCENE} button[data-action="reset"]`).click();
	await dialogButton(page, "yes");
	await page.waitForTimeout(scaled(1500));
	const afterReset = await page.evaluate(
		(id) => foundry.applications.instances.get(id)?.parts?.body?.scrollTop ?? null, SCENE.slice(1));
	p.check(Boolean(scrolled?.scrolls) && (scrolled.top >= 200) && (Math.abs(afterReset - scrolled.top) <= 2),
		"Reset, answered Yes, keeps the window scrolled where it was", { scrolled, afterReset });
	await closeFogWindows();
	await page.evaluate(async (second) => {
		const c = game.settings.get("fog-brush", "config");
		await game.settings.set("fog-brush", "config", { ...c, cloudsColor2: second });
	}, worldSecond);
	await page.waitForTimeout(scaled(1500));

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
