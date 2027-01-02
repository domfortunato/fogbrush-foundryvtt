import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PATTERNS } from "../src/module/clouds.js";
import { NEED_SOURCES, NEEDY_SETTINGS, unusedSettings } from "../src/module/inUse.js";

const BLUR = ["blurredMapStrength", "blurredMapDim"];
const TEXTURE = ["cloudsPattern", "preset", "cloudsColor", "cloudsColor2", "cloudsStrength", "cloudsSize", "cloudsDrift"];
const PICTURE = ["fogImageOverlayFilePath", "fogImageOverlayGMAlpha", "fogImageOverlayPlayerAlpha"];
const off = { blurredMap: false, clouds: false, fogPicture: false, cloudsPattern: "clouds" };
const unused = (values) => unusedSettings({ ...off, ...values }).sort();
const sorted = (...lists) => lists.flat().sort();

test("with every section switched off, each one's settings do nothing", () => {
	assert.deepEqual(unused({}), sorted(BLUR, TEXTURE, PICTURE));
	assert.deepEqual(NEEDY_SETTINGS.slice().sort(), sorted(BLUR, TEXTURE, PICTURE, "removableMargin"),
		"nothing else is ever greyed out");
	assert.deepEqual(NEED_SOURCES, ["blurredMap", "clouds", "fogPicture", "cloudsPattern"]);
});

test("each switch brings its own section's settings into use, and no other's", () => {
	assert.deepEqual(unused({ blurredMap: true }), sorted(TEXTURE, PICTURE));
	assert.deepEqual(unused({ fogPicture: true }), sorted(BLUR, TEXTURE));
	assert.deepEqual(unused({ clouds: true }), sorted(BLUR, PICTURE, "cloudsColor2"));
});

test("the Second Pattern Color is Space's only; Drift is for Clouds and Space, not Stone or Earth", () => {
	const texture = (cloudsPattern) => unused({ clouds: true, cloudsPattern }).filter((k) => TEXTURE.includes(k));
	assert.deepEqual(texture("clouds"), ["cloudsColor2"]);
	assert.deepEqual(texture("space"), []);
	assert.deepEqual(texture("stone"), ["cloudsColor2", "cloudsDrift"]);
	assert.deepEqual(texture("earth"), ["cloudsColor2", "cloudsDrift"]);
	assert.deepEqual(texture("sand"), texture("clouds"), "a pattern it does not know is clouds, as the layer draws it");
	assert.deepEqual(texture(undefined), texture("clouds"));
	assert.deepEqual(PATTERNS.length, 4, "every pattern is covered above");
	// Off, the pattern changes nothing
	assert.deepEqual(unused({ cloudsPattern: "space" }), unused({}));
});

test("every setting that can be greyed out has a label in the language file", () => {
	const en = JSON.parse(readFileSync(new URL("../src/lang/en.json", import.meta.url), "utf8")).FOGBRUSH;
	for (const key of NEEDY_SETTINGS) {
		const label = en[key === "preset" ? "cloudsPreset" : (key === "fogImageOverlayFilePath" ? "fogImageOverlay" : key)];
		assert.equal(typeof label, "string", key);
	}
	assert.equal(en.fogPicture, "Use a Fog Picture");
});

test("Tools Reach the Margin does nothing on a Scene with no padding; the world's window greys nothing for it", () => {
	assert.ok(unused({ padding: 0 }).includes("removableMargin"), "a Scene with no margin");
	assert.ok(!unused({ padding: 0.25 }).includes("removableMargin"), "a Scene with one");
	assert.ok(!unused({}).includes("removableMargin"), "the world's window: no Scene, no padding given");
	assert.deepEqual(unused({ padding: 0 }).filter((key) => key !== "removableMargin"), unused({}), "nothing else");
});
