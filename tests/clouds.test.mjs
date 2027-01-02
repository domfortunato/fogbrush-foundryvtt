import assert from "node:assert/strict";
import { test } from "node:test";

import { CLOUD_SIDE, STARS, cloudAlpha, cloudSeed, paintStar, starAlpha } from "../src/module/clouds.js";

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

test("a Scene's stars are the same on every client, and another Scene's are not", () => {
	const a = starAlpha(cloudSeed("Scene.abc:stars"), SIDE);
	assert.deepEqual(a, starAlpha(cloudSeed("Scene.abc:stars"), SIDE));
	const b = starAlpha(cloudSeed("Scene.abd:stars"), SIDE);
	assert.ok(a.some((v, i) => v !== b[i]));
});

test("a star at the texture's corner wraps round to the other three, as the texture repeats", () => {
	const alpha = new Float32Array(16 * 16);
	paintStar(alpha, 16, 0, 0, 200, 2);
	const at = (x, y) => alpha[(y * 16) + x];
	assert.ok(at(0, 0) > 0 && at(15, 0) > 0 && at(0, 15) > 0 && at(15, 15) > 0);
	assert.equal(at(0, 0), at(15, 15), "the same light either side of the seam");
	assert.equal(at(8, 8), 0, "and none far from it");
	// A fainter star over a brighter one leaves it as bright
	const peak = at(0, 0);
	paintStar(alpha, 16, 0, 0, 50, 2);
	assert.equal(at(0, 0), peak);
});

test("stars: points on a dark sky, mostly faint, a few near full brightness", () => {
	for (const name of ["one", "two", "three"]) {
		const a = starAlpha(cloudSeed(name), CLOUD_SIDE);
		const mean = a.reduce((s, v) => s + v, 0) / a.length;
		const lit = a.filter((v) => v > 0).length / a.length;
		const bright = a.filter((v) => v > 200).length;
		assert.ok(mean < 6, `${name}: mean ${mean}`);
		assert.ok((lit > 0.005) && (lit < 0.05), `${name}: lit ${lit}`);
		assert.ok((bright >= 5) && (bright < 100), `${name}: ${bright} near full brightness`);
		// At least one point a star, fewer than nine each: they are points
		const points = a.filter((v, i) => (v > 0) && (i % CLOUD_SIDE > 0) && (a[i - 1] === 0)).length;
		assert.ok(points > STARS / 2, `${name}: ${points} points`);
	}
});
