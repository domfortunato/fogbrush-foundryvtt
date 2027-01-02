import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CLOUD_PRESETS, presetFor } from "../src/module/presets.js";

const en = JSON.parse(readFileSync(new URL("../src/lang/en.json", import.meta.url), "utf8"));

test("every preset has its own id, a name in the language file, and two colours the pickers take", () => {
	assert.ok(CLOUD_PRESETS.length >= 3);
	assert.equal(new Set(CLOUD_PRESETS.map((p) => p.id)).size, CLOUD_PRESETS.length);
	for (const { id, fog, clouds } of CLOUD_PRESETS) {
		assert.equal(typeof en.FOGBRUSH.cloudsPresets[id], "string", `a name for ${id}`);
		assert.match(fog, /^#[0-9a-f]{6}$/, `${id}'s fog colour`);
		assert.match(clouds, /^#[0-9a-f]{6}$/, `${id}'s cloud colour`);
	}
	assert.equal(Object.keys(en.FOGBRUSH.cloudsPresets).length, CLOUD_PRESETS.length, "no name without a preset");
});

test("the colours of a look show it; any colour of one's own shows none", () => {
	for (const { id, fog, clouds } of CLOUD_PRESETS) {
		assert.equal(presetFor(fog, fog, clouds), id);
		assert.equal(presetFor(fog.toUpperCase(), fog, clouds.toUpperCase()), id, "as a picker may write them");
	}
	const [{ fog, clouds }] = CLOUD_PRESETS;
	assert.equal(presetFor(fog, "#000000", clouds), "", "the players' fog differs");
	assert.equal(presetFor("#000000", fog, clouds), "", "the GM's fog differs");
	assert.equal(presetFor(fog, fog, "#000000"), "", "the clouds differ");
	assert.equal(presetFor(undefined, undefined, undefined), "");
});
