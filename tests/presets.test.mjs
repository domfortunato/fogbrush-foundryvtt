import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PATTERNS } from "../src/module/clouds.js";
import { CLOUD_PRESETS, PRESET_KEYS, lightestLook, lookColor, presetFor, presetsFor } from "../src/module/presets.js";

const en = JSON.parse(readFileSync(new URL("../src/lang/en.json", import.meta.url), "utf8"));

test("every preset has its own id, a name in the language file, and colours the pickers take", () => {
	assert.ok(CLOUD_PRESETS.length >= 3);
	assert.equal(new Set(CLOUD_PRESETS.map((p) => p.id)).size, CLOUD_PRESETS.length);
	for (const { id, fog, clouds, clouds2, pattern, ...rest } of CLOUD_PRESETS) {
		assert.equal(typeof en.FOGBRUSH.cloudsPresets[id], "string", `a name for ${id}`);
		assert.ok((pattern === undefined) || PATTERNS.includes(pattern), `${id}'s pattern`);
		assert.deepEqual(rest, {}, `${id}: no other keys (no Stars switch: the stars are Space's own)`);
		if (pattern !== "space") assert.equal(clouds2, undefined, `${id}: only Space takes a second colour`);
		assert.match(fog, /^#[0-9a-f]{6}$/, `${id}'s fog colour`);
		assert.match(clouds, /^#[0-9a-f]{6}$/, `${id}'s cloud colour`);
		if (clouds2 !== undefined) assert.match(clouds2, /^#[0-9a-f]{6}$/, `${id}'s second colour`);
	}
	assert.equal(Object.keys(en.FOGBRUSH.cloudsPresets).length, CLOUD_PRESETS.length, "no name without a preset");
});

test("the colours of a look show it; any colour of one's own shows none", () => {
	for (const { id, fog, clouds, clouds2 = "", pattern = "clouds" } of CLOUD_PRESETS) {
		assert.equal(presetFor(fog, fog, clouds, clouds2, pattern), id);
		assert.equal(presetFor(fog.toUpperCase(), fog, clouds.toUpperCase(), clouds2.toUpperCase(), pattern), id,
			"as a picker may write them");
		const other = PATTERNS.find((p) => p !== pattern);
		assert.equal(presetFor(fog, fog, clouds, clouds2, other), "", `${id} in another pattern is no preset`);
	}
	const [{ fog, clouds }] = CLOUD_PRESETS;
	assert.equal(presetFor(fog, "#000000", clouds), "", "the players' fog differs");
	assert.equal(presetFor("#000000", fog, clouds), "", "the GM's fog differs");
	assert.equal(presetFor(fog, fog, "#000000"), "", "the clouds differ");
	assert.equal(presetFor(undefined, undefined, undefined, undefined), "");
});

test("Violet Nebula: Space's look, a near-black fog and a violet and teal nebula; the second colour tells it apart", () => {
	const nebula = CLOUD_PRESETS.find((p) => p.id === "violetNebula");
	assert.deepEqual(nebula, {
		id: "violetNebula", pattern: "space", fog: "#05060c", clouds: "#6a3f96", clouds2: "#18505a"
	});
	assert.equal(presetFor(nebula.fog, nebula.fog, nebula.clouds, nebula.clouds2, "space"), "violetNebula");
	assert.equal(presetFor(nebula.fog, nebula.fog, nebula.clouds, "", "space"), "", "without its second colour: none");
	assert.equal(presetFor(nebula.fog, nebula.fog, nebula.clouds, nebula.clouds2), "", "under Clouds: none");
	const [{ fog, clouds }] = CLOUD_PRESETS;
	assert.equal(presetFor(fog, fog, clouds, "#18505a"), CLOUD_PRESETS[0].id,
		"under Clouds a second colour (kept from a Space look, greyed out) changes nothing: still the look");
	assert.equal(presetFor(fog, fog, clouds, null), CLOUD_PRESETS[0].id, "none, as a setting holds it, is blank");
});

test("the Stone and Earth looks: their pattern and the colours chosen for them; none given is clouds", () => {
	const looks = Object.fromEntries(CLOUD_PRESETS.map(({ id, ...look }) => [id, look]));
	assert.deepEqual(looks.granite, { pattern: "stone", fog: "#1c1c1f", clouds: "#6b6a66" });
	assert.deepEqual(looks.slate, { pattern: "stone", fog: "#121619", clouds: "#46505a" });
	assert.deepEqual(looks.sandstone, { pattern: "stone", fog: "#2a1d12", clouds: "#8a6a45" });
	assert.deepEqual(looks.basalt, { pattern: "stone", fog: "#0c0c0e", clouds: "#3a3a40" });
	assert.deepEqual(looks.obsidian, { pattern: "stone", fog: "#050506", clouds: "#222227" }, "very dark");
	assert.deepEqual(looks.loam, { pattern: "earth", fog: "#1a120b", clouds: "#5e4128" });
	assert.deepEqual(looks.clay, { pattern: "earth", fog: "#2e170f", clouds: "#86482f" });
	assert.deepEqual(looks.peat, { pattern: "earth", fog: "#060403", clouds: "#2a1d13" }, "very dark");
	assert.equal(presetFor("#0c0e16", "#0c0e16", "#343a4a", ""), "nightSmoke", "no pattern: clouds");
	assert.equal(presetFor("#0c0e16", "#0c0e16", "#343a4a", "", ""), "nightSmoke", "a blank pattern: clouds");
	assert.equal(presetFor("#1c1c1f", "#1c1c1f", "#6b6a66", "", "stone"), "granite");
	assert.equal(presetFor("#1c1c1f", "#1c1c1f", "#6b6a66", "#18505a", "stone"), "granite",
		"a second colour kept from a Space look: Stone draws none, so still Granite");
	assert.equal(presetFor("#2e170f", "#2e170f", "#86482f", "#b8682a", "earth"), "clay", "the same under Earth");
	assert.equal(presetFor("#0c0406", "#0c0406", "#8c2a35", "#18505a", "space"), "", "under Space the second counts");
	assert.equal(PRESET_KEYS.at(-1), "cloudsPattern", "the pattern is presetFor's last argument");
});

test("each pattern's looks, in the list's order: every look under one pattern, none given is clouds", () => {
	const ids = (pattern) => presetsFor(pattern).map((p) => p.id);
	assert.deepEqual(ids("clouds"), ["nightSmoke", "storm", "grayMist", "dust", "miasma", "ash"]);
	assert.deepEqual(ids("stone"), ["granite", "slate", "sandstone", "basalt", "obsidian"]);
	assert.deepEqual(ids("earth"), ["loam", "clay", "peat"]);
	assert.deepEqual(ids("space"), ["violetNebula", "crimsonNebula", "goldenNebula", "deepSpace"]);
	assert.deepEqual(ids(), ids("clouds"));
	assert.deepEqual(ids(""), ids("clouds"));
	assert.deepEqual(PATTERNS.flatMap(ids).sort(), CLOUD_PRESETS.map((p) => p.id).sort(), "every look offered once");
});

test("Space's other looks: Crimson and Golden Nebula and Deep Space, each with two nebula colours", () => {
	const looks = Object.fromEntries(CLOUD_PRESETS.map(({ id, ...look }) => [id, look]));
	assert.deepEqual(looks.crimsonNebula, { pattern: "space", fog: "#0c0406", clouds: "#8c2a35", clouds2: "#b8682a" });
	assert.deepEqual(looks.goldenNebula, { pattern: "space", fog: "#0a0704", clouds: "#8a6a2e", clouds2: "#3a2a5e" });
	assert.deepEqual(looks.deepSpace, { pattern: "space", fog: "#020205", clouds: "#1a1d2c", clouds2: "#0f2230" });
	for (const look of presetsFor("space")) assert.match(look.clouds2 ?? "", /^#[0-9a-f]{6}$/, `${look.id}'s second colour`);
});

test("a look's colour on the whole: the fog, the pattern's colour as much as its texture covers, Space's second and stars", () => {
	// Gray Mist: #6a7078 with #c3c8cf over it at the clouds' cover, 0.338
	assert.equal(lookColor(CLOUD_PRESETS.find((p) => p.id === "grayMist")), 0x888e95);
	// Stone covers more than clouds: the same colours come out lighter as stone
	const asStone = lookColor({ fog: "#000000", clouds: "#ffffff", pattern: "stone" });
	const asClouds = lookColor({ fog: "#000000", clouds: "#ffffff" });
	assert.ok(((asStone >> 16) & 0xff) > ((asClouds >> 16) & 0xff));
	// A second colour counts only for Space
	assert.equal(lookColor({ fog: "#000000", clouds: "#000000", clouds2: "#ffffff", pattern: "stone" }), 0);
	assert.ok(lookColor({ fog: "#000000", clouds: "#000000", clouds2: "#ffffff", pattern: "space" }) > 0);
	// Space's stars, white over a fraction of it; no other pattern has them
	const black = { fog: "#000000", clouds: "#000000", clouds2: "#000000" };
	assert.equal(lookColor({ ...black, pattern: "space" }), 0x010101);
	assert.equal(lookColor({ ...black, pattern: "clouds" }), 0);
});

test("each pattern's list starts on its lightest look", () => {
	assert.equal(lightestLook("clouds").id, "grayMist");
	assert.equal(lightestLook("stone").id, "sandstone");
	assert.equal(lightestLook("earth").id, "clay");
	assert.equal(lightestLook("space").id, "crimsonNebula");
	assert.equal(lightestLook().id, "grayMist", "none given: clouds");
	for (const pattern of PATTERNS) assert.equal(lightestLook(pattern).pattern ?? "clouds", pattern, `${pattern}'s own`);
});
