import assert from "node:assert/strict";
import { test } from "node:test";

import { cloudAlpha, cloudSeed } from "../src/module/clouds.js";

const SIDE = 256;

test("a Scene's clouds are the same on every client, and another Scene's are not", () => {
	assert.equal(cloudSeed("Scene.abc"), cloudSeed("Scene.abc"));
	assert.notEqual(cloudSeed("Scene.abc"), cloudSeed("Scene.abd"));
	const a = cloudAlpha(cloudSeed("Scene.abc"), SIDE);
	assert.deepEqual(a, cloudAlpha(cloudSeed("Scene.abc"), SIDE));
	const b = cloudAlpha(cloudSeed("Scene.abd"), SIDE);
	assert.ok(a.some((v, i) => v !== b[i]));
});

test("the clouds tile: each edge runs on into the opposite one as smoothly as neighbouring pixels do", () => {
	const a = cloudAlpha(cloudSeed("tiles"), SIDE);
	const at = (x, y) => a[(y * SIDE) + x];
	let inside = 0;
	let across = 0;
	for (let i = 0; i < SIDE; i++) {
		for (let j = 1; j < SIDE; j++) {
			inside = Math.max(inside, Math.abs(at(j, i) - at(j - 1, i)), Math.abs(at(i, j) - at(i, j - 1)));
		}
		across = Math.max(across, Math.abs(at(0, i) - at(SIDE - 1, i)), Math.abs(at(i, 0) - at(i, SIDE - 1)));
	}
	assert.ok(inside > 0, "the texture is not flat");
	assert.ok(across <= inside, `right to left and bottom to top ${across}, neighbours up to ${inside}`);
});

test("the clouds cover about as much as the banner's fog: a fifth clear, thin on average, almost none solid", () => {
	for (const name of ["one", "two", "three"]) {
		const a = cloudAlpha(cloudSeed(name), SIDE);
		const mean = a.reduce((s, v) => s + v, 0) / a.length;
		const clear = a.filter((v) => v === 0).length / a.length;
		const solid = a.filter((v) => v === 255).length / a.length;
		assert.ok((mean > 50) && (mean < 110), `${name}: mean ${mean}`);
		assert.ok((clear > 0.08) && (clear < 0.35), `${name}: clear ${clear}`);
		assert.ok(solid < 0.03, `${name}: solid ${solid}`);
	}
});
