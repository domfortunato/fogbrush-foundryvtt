import assert from "node:assert/strict";
import { test } from "node:test";

import {
	CLOUD_SIDE, COVER_SEEDS, PATTERN_COVER, PATTERN_LOOKS, PATTERNS, STARS, cloudAlpha, cloudSeed, earthAlpha,
	paintBlob, paintStar, patternTexture, starAlpha, stoneAlpha
} from "../src/module/clouds.js";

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

test("Stone and Earth: a Scene's are the same on every client, another Scene's differ, and each is its own", () => {
	for (const alpha of [stoneAlpha, earthAlpha]) {
		const a = alpha(cloudSeed("Scene.abc"));
		assert.equal(a.length, CLOUD_SIDE * CLOUD_SIDE);
		assert.deepEqual(a, alpha(cloudSeed("Scene.abc")));
		const b = alpha(cloudSeed("Scene.abd"));
		assert.ok(a.some((v, i) => v !== b[i]), `${alpha.name}: another Scene's differs`);
	}
	const seed = cloudSeed("Scene.abc");
	const [clouds, stone, earth] = [cloudAlpha(seed), stoneAlpha(seed), earthAlpha(seed)];
	const unlike = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 20).length > a.length / 4;
	assert.ok(unlike(stone, clouds) && unlike(earth, clouds) && unlike(stone, earth), "three patterns, not one");
});

test("Stone and Earth tile: the step across each seam is no rougher than between any two neighbouring columns or rows", () => {
	const S = CLOUD_SIDE;
	for (const alpha of [stoneAlpha, earthAlpha]) {
		for (const name of ["one", "two"]) {
			const a = alpha(cloudSeed(name));
			const at = (x, y) => a[((((y % S) + S) % S) * S) + (((x % S) + S) % S)];
			// The mean step from column k - 1 to k (row k - 1 to k), k = 0 being the seam, from the last to the first
			const mean = (f) => {
				let sum = 0;
				for (let i = 0; i < S; i++) sum += f(i);
				return sum / S;
			};
			const column = (k) => mean((y) => Math.abs(at(k, y) - at(k - 1, y)));
			const row = (k) => mean((x) => Math.abs(at(x, k) - at(x, k - 1)));
			for (const step of [column, row]) {
				const seam = step(0);
				let roughest = 0;
				for (let k = 1; k < S; k++) roughest = Math.max(roughest, step(k));
				assert.ok(seam <= roughest, `${alpha.name} ${name}: the seam ${seam}, the roughest inside ${roughest}`);
			}
		}
	}
});

test("Stone: blocks split by dark cracks, about a seventh of it crack, the faces mid to light, some near full", () => {
	for (const name of ["one", "two", "three"]) {
		const a = stoneAlpha(cloudSeed(name));
		const mean = a.reduce((s, v) => s + v, 0) / a.length;
		const crack = a.filter((v) => v < 40).length / a.length;
		const bright = a.filter((v) => v > 200).length / a.length;
		assert.ok((mean > 110) && (mean < 155), `${name}: mean ${mean}`);
		assert.ok((crack > 0.08) && (crack < 0.22), `${name}: crack ${crack}`);
		assert.ok((bright > 0.04) && (bright < 0.22), `${name}: near full ${bright}`);
	}
});

test("Earth: soil of middling alpha, with a few dark specks and a few bright pebbles", () => {
	for (const name of ["one", "two", "three"]) {
		const a = earthAlpha(cloudSeed(name));
		const mean = a.reduce((s, v) => s + v, 0) / a.length;
		const dark = a.filter((v) => v < 40).length / a.length;
		const bright = a.filter((v) => v > 200).length / a.length;
		assert.ok((mean > 95) && (mean < 130), `${name}: mean ${mean}`);
		assert.ok((dark > 0.001) && (dark < 0.02), `${name}: dark ${dark}`);
		assert.ok((bright > 0.0002) && (bright < 0.01), `${name}: bright ${bright}`);
	}
});

test("every pattern has its traits and a name in the language file; an unknown one makes no texture", async () => {
	const { readFileSync } = await import("node:fs");
	const en = JSON.parse(readFileSync(new URL("../src/lang/en.json", import.meta.url), "utf8"));
	assert.deepEqual(PATTERNS, ["clouds", "stone", "earth", "space"]);
	assert.deepEqual(Object.keys(PATTERN_LOOKS), PATTERNS);
	const traits = (p) => Object.entries(PATTERN_LOOKS[p]).map(([k, v]) => `${k}=${v}`).join(" ");
	assert.equal(traits("clouds"), "texture=clouds scale=1 soft=true drifts=true second=false stars=false");
	assert.equal(traits("stone"), "texture=stone scale=0.5 soft=false drifts=false second=false stars=false");
	assert.equal(traits("earth"), "texture=earth scale=1 soft=false drifts=false second=false stars=false");
	assert.equal(traits("space"), "texture=clouds scale=1 soft=true drifts=true second=true stars=true",
		"Space: a nebula of the clouds' billows, in two colours, drifting, and its own stars");
	assert.deepEqual(Object.keys(en.FOGBRUSH.cloudsPatterns), PATTERNS);
	assert.throws(() => patternTexture("sand", 1), /sand/);
});

test("a pebble's shape: stretched along its angle, turned, its rim rippled, wrapping round the texture's edges", () => {
	const S = CLOUD_SIDE;
	const paint = (x, y, radius, shape) => {
		const alpha = new Float32Array(S * S);
		paintBlob(alpha, x, y, radius, shape, (_, strength) => strength);
		return alpha;
	};
	// How many pixels out from the middle (256, 256) the blob is more than half there, stepping (dx, dy) at a time
	const reach = (alpha, dx, dy) => {
		let n = 0;
		while (alpha[((256 + (dy * (n + 1))) * S) + 256 + (dx * (n + 1))] > 0.5) n++;
		return n;
	};
	const round = paint(256.5, 256.5, 10, { aspect: 1, angle: 0, waves: [] });
	const long = paint(256.5, 256.5, 10, { aspect: 2, angle: 0, waves: [] });
	const turned = paint(256.5, 256.5, 10, { aspect: 2, angle: Math.PI / 2, waves: [] });
	const rippled = paint(256.5, 256.5, 10, { aspect: 1, angle: 0, waves: [[4, 0.3, 0]] });
	assert.equal(reach(round, 1, 0), reach(round, 0, 1), "round without stretch or ripple");
	assert.ok(Math.abs(reach(long, 1, 0) - (2 * reach(round, 1, 0))) <= 2, "twice as long along its angle");
	assert.ok(Math.abs(reach(long, 0, 1) - reach(round, 0, 1)) <= 1, "and as wide across it");
	assert.ok(Math.abs(reach(turned, 0, 1) - reach(long, 1, 0)) <= 1, "turned a quarter, long the other way");
	assert.ok(reach(rippled, 1, 0) > reach(round, 1, 0) + 1, "rippled: further out where a ripple peaks");
	assert.ok(reach(rippled, 1, 1) < reach(round, 1, 1) - 1, "and in where it dips");
	const corner = paint(0, 0, 3, { aspect: 1.5, angle: 1, waves: [[3, 0.2, 2]] });
	const at = (x, y) => corner[(y * S) + x];
	assert.ok((at(0, 0) > 0) && (at(S - 1, 0) > 0) && (at(0, S - 1) > 0) && (at(S - 1, S - 1) > 0), "wrapping at the corner");
	assert.equal(at(256, 256), 0, "and nothing far from it");
});

test("how much of the fog each texture covers: its mean alpha over the Scenes it was measured on", () => {
	const mean = (alpha) => alpha.reduce((sum, v) => sum + v, 0) / alpha.length / 255;
	const made = { clouds: cloudAlpha, stone: stoneAlpha, earth: earthAlpha, stars: starAlpha };
	assert.deepEqual(Object.keys(PATTERN_COVER).sort(), Object.keys(made).sort());
	for (const [name, alpha] of Object.entries(made)) {
		const means = COVER_SEEDS.map((seed) => mean(alpha(cloudSeed(seed))));
		const average = means.reduce((a, b) => a + b) / means.length;
		assert.ok(Math.abs(average - PATTERN_COVER[name]) < 0.001, `${name}: ${average} measured, ${PATTERN_COVER[name]} kept`);
	}
	for (const traits of Object.values(PATTERN_LOOKS)) assert.ok(PATTERN_COVER[traits.texture] > 0);
});
