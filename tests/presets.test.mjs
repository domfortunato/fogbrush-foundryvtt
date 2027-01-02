import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CLOUD_PRESETS, presetFor } from "../src/module/presets.js";

const en = JSON.parse(readFileSync(new URL("../src/lang/en.json", import.meta.url), "utf8"));

test("every preset has its own id, a name in the language file, and colours the pickers take", () => {
	assert.ok(CLOUD_PRESETS.length >= 3);
	assert.equal(new Set(CLOUD_PRESETS.map((p) => p.id)).size, CLOUD_PRESETS.length);
	for (const { id, fog, clouds, clouds2, stars } of CLOUD_PRESETS) {
		assert.equal(typeof en.FOGBRUSH.cloudsPresets[id], "string", `a name for ${id}`);
		assert.match(fog, /^#[0-9a-f]{6}$/, `${id}'s fog colour`);
		assert.match(clouds, /^#[0-9a-f]{6}$/, `${id}'s cloud colour`);
		if (clouds2 !== undefined) assert.match(clouds2, /^#[0-9a-f]{6}$/, `${id}'s second cloud colour`);
		assert.ok([undefined, true].includes(stars), `${id}'s stars`);
	}
	assert.equal(Object.keys(en.FOGBRUSH.cloudsPresets).length, CLOUD_PRESETS.length, "no name without a preset");
});

test("the colours of a look show it; any colour of one's own shows none", () => {
	for (const { id, fog, clouds, clouds2 = "" } of CLOUD_PRESETS) {
		assert.equal(presetFor(fog, fog, clouds, clouds2), id);
		assert.equal(presetFor(fog.toUpperCase(), fog, clouds.toUpperCase(), clouds2.toUpperCase()), id,
			"as a picker may write them");
	}
	const [{ fog, clouds }] = CLOUD_PRESETS;
	assert.equal(presetFor(fog, "#000000", clouds), "", "the players' fog differs");
	assert.equal(presetFor("#000000", fog, clouds), "", "the GM's fog differs");
	assert.equal(presetFor(fog, fog, "#000000"), "", "the clouds differ");
	assert.equal(presetFor(undefined, undefined, undefined, undefined), "");
});

test("Space: a near-black fog, violet and teal clouds, and stars; the second colour tells it apart", () => {
	const space = CLOUD_PRESETS.find((p) => p.id === "space");
	assert.deepEqual(space, { id: "space", fog: "#05060c", clouds: "#6a3f96", clouds2: "#18505a", stars: true });
	assert.equal(presetFor(space.fog, space.fog, space.clouds, space.clouds2), "space");
	assert.equal(presetFor(space.fog, space.fog, space.clouds, ""), "", "without its second colour it is not Space");
	const [{ fog, clouds }] = CLOUD_PRESETS;
	assert.equal(presetFor(fog, fog, clouds, "#18505a"), "", "a second colour of one's own shows none");
	assert.equal(presetFor(fog, fog, clouds, null), CLOUD_PRESETS[0].id, "none, as a setting holds it, is blank");
});
