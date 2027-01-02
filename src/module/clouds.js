/* The Clouds fog's textures, worked out here in code (no image is shipped): soft billows, white with the clouds in its
 * alpha, tiling seamlessly so a TilingSprite can lay it over a map of any size. Octaves of smooth value noise, each on
 * a lattice that wraps at the texture's edges, blended and stretched as the module's banner fog was made. And stars:
 * points of light scattered over the same square. Seeded from the Scene, so every client draws the same clouds and
 * stars in the same places.
 */

/** The texture's side in pixels: a power of two, so the GPU repeats it itself; the clouds are smooth, so few suffice. */
export const CLOUD_SIDE = 512;

/**
 * The octaves: lattice cells across the texture, and the weight each is blended in with, coarse to fine. The banner's
 * (4, 9, 20, 45 across it) doubled: eight billows across the texture, so a Scene's clouds repeat far less often.
 */
const OCTAVES = [[8, 0.5], [18, 0.3], [40, 0.15], [90, 0.08]];

/** How many of the coarsest billows span the texture: a billow is this much of it. */
export const BILLOWS = OCTAVES[0][0];

/** A 32-bit seed from a string (FNV-1a). */
export function cloudSeed(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** A seeded generator of numbers in [0, 1) (mulberry32). */
function random(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * A cubic B-spline's four weights at `t` (0 to 1) between the second and third of four lattice points: smooth as a
 * blur, so no lattice square shows.
 */
function spline(t) {
	const t2 = t * t;
	const t3 = t2 * t;
	return [((1 - t) ** 3) / 6, ((3 * t3) - (6 * t2) + 4) / 6, ((-3 * t3) + (3 * t2) + (3 * t) + 1) / 6, t3 / 6];
}

/**
 * How far each octave's values are pushed from the middle: the spline, like any blur, narrows their spread, and this
 * brings it back to the banner fog's (whose octaves kept theirs), so the same stretch gives the same cover.
 */
export const CLOUD_GAIN = 2;

/**
 * The clouds' alpha, one byte a pixel, row by row: a `side` x `side` square whose right edge runs on into its left and
 * its bottom into its top.
 * @param {number} seed
 * @param {number} [side]
 * @param {number} [gain]
 * @returns {Uint8ClampedArray}
 */
export function cloudAlpha(seed, side = CLOUD_SIDE, gain = CLOUD_GAIN) {
	const next = random(seed);
	const acc = new Float32Array(side * side).fill(128);
	for (const [cells, weight] of OCTAVES) {
		const lattice = Float32Array.from({ length: cells * cells }, () => next() * 255);
		// Where each column (and row) falls in the lattice: the four lattice points around it (wrapping) and their weights
		const taps = Array.from({ length: side }, (_, i) => {
			const u = (i / side) * cells;
			const c = Math.floor(u);
			return { at: [-1, 0, 1, 2].map((k) => (((c + k) % cells) + cells) % cells), w: spline(u - c) };
		});
		// Along each lattice row first, then down the columns
		const across = new Float32Array(cells * side);
		for (let r = 0; r < cells; r++) {
			for (let x = 0; x < side; x++) {
				const { at, w } = taps[x];
				let v = 0;
				for (let k = 0; k < 4; k++) v += w[k] * lattice[(r * cells) + at[k]];
				across[(r * side) + x] = v;
			}
		}
		for (let y = 0; y < side; y++) {
			const { at, w } = taps[y];
			for (let x = 0; x < side; x++) {
				let v = 0;
				for (let k = 0; k < 4; k++) v += w[k] * across[(at[k] * side) + x];
				const k = (y * side) + x;
				acc[k] += ((127.5 + ((v - 127.5) * gain)) - acc[k]) * weight;
			}
		}
	}
	// Stretched as the banner's fog was: the thinnest clouds clear, the thickest at full strength
	return Uint8ClampedArray.from(acc, (v) => (v - 100) * 3);
}

/**
 * Stars over the texture's square: how many, and the share of them bright enough to glow. The rest are points a
 * pixel or two across, most of them faint.
 */
export const STARS = 700;
const BRIGHT_STARS = 0.04;

/**
 * Light a star into `alpha` (a `side` x `side` square, row by row), wrapping round its edges as the texture repeats:
 * a point fading to nothing `radius` pixels out, at most `peak`, where it is brighter than what is there.
 * @param {Float32Array} alpha
 * @param {number} side
 * @param {number} x
 * @param {number} y
 * @param {number} peak     0 to 255
 * @param {number} radius   In pixels
 */
export function paintStar(alpha, side, x, y, peak, radius) {
	const reach = Math.ceil(radius);
	for (let py = Math.floor(y) - reach; py <= Math.floor(y) + reach; py++) {
		for (let px = Math.floor(x) - reach; px <= Math.floor(x) + reach; px++) {
			const d = Math.hypot((px + 0.5) - x, (py + 0.5) - y);
			const a = peak * Math.max(0, 1 - (d / radius));
			const k = ((((py % side) + side) % side) * side) + (((px % side) + side) % side);
			if (a > alpha[k]) alpha[k] = a;
		}
	}
}

/**
 * The stars' alpha, one byte a pixel, row by row, tiling as the clouds' does: mostly faint points, a few bright
 * ones with a glow about them.
 * @param {number} seed
 * @param {number} [side]
 * @returns {Uint8ClampedArray}
 */
export function starAlpha(seed, side = CLOUD_SIDE) {
	const next = random(seed);
	const alpha = new Float32Array(side * side);
	const count = Math.round((STARS * side * side) / (CLOUD_SIDE * CLOUD_SIDE));
	for (let i = 0; i < count; i++) {
		const x = next() * side;
		const y = next() * side;
		if (next() < BRIGHT_STARS) {
			paintStar(alpha, side, x, y, 110, 4);
			paintStar(alpha, side, x, y, 255, 1.8);
		} else paintStar(alpha, side, x, y, 90 + (165 * (next() ** 2)), 1.3);
	}
	return Uint8ClampedArray.from(alpha);
}

/** Textures made, by what they are and their seed: a Scene's are made once, however often its canvas is drawn. */
const made = new Map();

/** At most this many kept: each is a megabyte on the GPU (clouds, a second layer of them, stars: two Scenes' worth). */
const KEPT = 6;

/**
 * A texture kept under `key`, or made from `alpha()`: white, with that in its alpha, repeating at its edges.
 * @param {string} key
 * @param {() => Uint8ClampedArray} alpha   CLOUD_SIDE x CLOUD_SIDE, one byte a pixel
 * @returns {PIXI.Texture}
 */
function keptTexture(key, alpha) {
	const kept = made.get(key);
	made.delete(key);
	if (kept?.baseTexture) {
		// The newest again, so the Scene in view is never the one let go
		made.set(key, kept);
		return kept;
	}
	const values = alpha();
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = CLOUD_SIDE;
	const context = canvas.getContext("2d");
	const image = context.createImageData(CLOUD_SIDE, CLOUD_SIDE);
	const data = image.data;
	for (let i = 0, j = 0; i < values.length; i++, j += 4) {
		data[j] = data[j + 1] = data[j + 2] = 255;
		data[j + 3] = values[i];
	}
	context.putImageData(image, 0, 0);
	const texture = PIXI.Texture.from(canvas, { wrapMode: PIXI.WRAP_MODES.REPEAT });
	made.set(key, texture);
	if (made.size > KEPT) {
		const [oldest, old] = made.entries().next().value;
		made.delete(oldest);
		old.destroy(true);
	}
	return texture;
}

/**
 * The clouds' texture for a seed: white, the clouds in its alpha, repeating at its edges.
 * @param {number} seed
 * @returns {PIXI.Texture}
 */
export function cloudTexture(seed) {
	return keptTexture(`clouds:${seed}`, () => cloudAlpha(seed));
}

/**
 * The stars' texture for a seed: white, the stars in its alpha, repeating at its edges.
 * @param {number} seed
 * @returns {PIXI.Texture}
 */
export function starTexture(seed) {
	return keptTexture(`stars:${seed}`, () => starAlpha(seed));
}
