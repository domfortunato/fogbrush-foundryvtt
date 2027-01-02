/* Textured Fog's textures, worked out here in code (no image is shipped), each white with its pattern in its alpha,
 * tiling seamlessly so a TilingSprite can lay it over a map of any size. Clouds: soft billows, octaves of smooth value
 * noise, each on a lattice that wraps at the texture's edges, blended and stretched as the module's banner fog was
 * made. Stone: blocks of rock, large and small, split by dark cracks. Earth: soil with pebbles. And Space's stars:
 * points of light scattered over the same square, over a nebula of clouds. Seeded from the Scene, so every client draws
 * the same texture and stars in the same places.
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
 * Space's stars over the texture's square: how many, and the share of them bright enough to glow. The rest are points a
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

/**
 * One octave of smooth value noise, `side` x `side`, on a lattice of `cells` across that wraps at the edges, spread
 * to -1 to 1.
 * @param {() => number} next   The seeded generator
 * @param {number} cells
 * @param {number} [side]
 * @returns {Float32Array}
 */
function octave(next, cells, side = CLOUD_SIDE) {
	const lattice = Float32Array.from({ length: cells * cells }, () => next());
	const taps = Array.from({ length: side }, (_, i) => {
		const u = (i / side) * cells;
		const c = Math.floor(u);
		return { at: [-1, 0, 1, 2].map((k) => (((c + k) % cells) + cells) % cells), w: spline(u - c) };
	});
	const across = new Float32Array(cells * side);
	for (let r = 0; r < cells; r++) {
		for (let x = 0; x < side; x++) {
			const { at, w } = taps[x];
			let v = 0;
			for (let k = 0; k < 4; k++) v += w[k] * lattice[(r * cells) + at[k]];
			across[(r * side) + x] = v;
		}
	}
	const out = new Float32Array(side * side);
	let lo = Infinity;
	let hi = -Infinity;
	for (let y = 0; y < side; y++) {
		const { at, w } = taps[y];
		for (let x = 0; x < side; x++) {
			let v = 0;
			for (let k = 0; k < 4; k++) v += w[k] * across[(at[k] * side) + x];
			out[(y * side) + x] = v;
			lo = Math.min(lo, v);
			hi = Math.max(hi, v);
		}
	}
	for (let i = 0; i < out.length; i++) out[i] = (((out[i] - lo) / (hi - lo)) * 2) - 1;
	return out;
}

/** 0 below `a`, 1 above `b`, a smooth step between. */
function smoothstep(a, b, v) {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
	return t * t * (3 - (2 * t));
}

/**
 * The Stone pattern's alpha, CLOUD_SIDE square, one byte a pixel, row by row, tiling as the clouds' does: blocks of
 * rock split by dark cracks. Cellular noise: each pixel belongs to the nearest of points scattered over a wrapping
 * grid of `cells`, and the gap to the next block's edge makes the crack and the bevel. One point in each cell and in
 * about half the cells one to three more, so big blocks mix with clusters of small stones. Each stone has its own shade
 * and darkens one way across itself; the lookup is bent by smooth noise so the cracks waver; the edge facing the light
 * (top left) is lit and the far edge in shade; mottled and speckled over all.
 * @param {number} seed
 * @returns {Uint8ClampedArray}
 */
export function stoneAlpha(seed) {
	const side = CLOUD_SIDE;
	const [cells, crack, bevel, warp, relief] = [9, 1.1, 8, 9, 62];
	const next = random(seed);
	const cell = side / cells;
	const byCell = Array.from({ length: cells * cells }, () => {
		const extra = [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 3][Math.floor(next() * 16)];
		const here = [];
		for (let n = 0; n <= extra; n++) {
			// Apart from the cell's other stones, so none is a sliver: the best of a few tries
			let x = 0;
			let y = 0;
			let room = -1;
			for (let tries = 0; tries < 12; tries++) {
				const cx = 0.08 + (0.84 * next());
				const cy = 0.08 + (0.84 * next());
				const gap = Math.min(1, ...here.map((o) => Math.hypot(o.x - cx, o.y - cy)));
				if (gap > room) [x, y, room] = [cx, cy, gap];
				if (room > 0.42) break;
			}
			const t = next() * Math.PI * 2;
			const m = 18 + (next() * 34);
			here.push({ x, y, tone: next(), slope: [Math.cos(t) * m, Math.sin(t) * m] });
		}
		return here;
	});
	const wx = octave(next, 8);
	const wy = octave(next, 8);
	const broad = octave(next, 5);
	const mottle = octave(next, 20);
	const fine = octave(next, 96);
	// For each cell (one beyond each edge too, where the bent lookup may fall), the stones of the cells around it,
	// where they lie beside it (wrapping): x, y, then the stone's shade and slope
	const span = cells + 2;
	const around = Array.from({ length: span * span }, (_, n) => {
		const ci = (n % span) - 1;
		const cj = Math.floor(n / span) - 1;
		const list = [];
		for (let dj = -2; dj <= 2; dj++) {
			for (let di = -2; di <= 2; di++) {
				const i = ci + di;
				const j = cj + dj;
				const w = ((((j % cells) + cells) % cells) * cells) + (((i % cells) + cells) % cells);
				for (const stone of byCell[w]) {
					list.push((i + stone.x) * cell, (j + stone.y) * cell, stone.tone, ...stone.slope);
				}
			}
		}
		return Float64Array.from(list);
	});
	const light = [-Math.SQRT1_2, -Math.SQRT1_2];
	const alpha = new Float32Array(side * side);
	for (let y = 0; y < side; y++) {
		for (let x = 0; x < side; x++) {
			const k = (y * side) + x;
			const qx = x + (wx[k] * warp);
			const qy = y + (wy[k] * warp);
			const ci = Math.min(cells, Math.max(-1, Math.floor(qx / cell)));
			const cj = Math.min(cells, Math.max(-1, Math.floor(qy / cell)));
			const near = around[((cj + 1) * span) + ci + 1];
			// The nearest stone
			let best = 0;
			let bd = Infinity;
			for (let n = 0; n < near.length; n += 5) {
				const dx = near[n] - qx;
				const dy = near[n + 1] - qy;
				const d = (dx * dx) + (dy * dy);
				if (d < bd) {
					bd = d;
					best = n;
				}
			}
			const bx = near[best];
			const by = near[best + 1];
			// The distance to its block's nearest edge (the bisector with each neighbour), and that edge's way out
			let edge = Infinity;
			let nx = 0;
			let ny = 0;
			for (let n = 0; n < near.length; n += 5) {
				if (n === best) continue;
				const ex = near[n] - bx;
				const ey = near[n + 1] - by;
				const len = Math.sqrt((ex * ex) + (ey * ey));
				const d = -((((qx - ((near[n] + bx) / 2)) * ex) + ((qy - ((near[n + 1] + by) / 2)) * ey)) / len);
				if (d < edge) {
					edge = d;
					nx = ex / len;
					ny = ey / len;
				}
			}
			const face = smoothstep(crack, crack + 1.5, edge);
			const rim = 1 - smoothstep(0, bevel, edge - crack);
			const lit = -((nx * light[0]) + (ny * light[1]));
			const across = (((qx - bx) * near[best + 3]) + ((qy - by) * near[best + 4])) / cell;
			const shade = 112 + (near[best + 2] * 96) + across + (broad[k] * 34) + (mottle[k] * 22) + (fine[k] * 13)
				+ ((next() - 0.5) * 14) - (rim * lit * relief);
			alpha[k] = 18 + (face * (shade - 18));
		}
	}
	return Uint8ClampedArray.from(alpha);
}

/**
 * Paint an irregular soft blob into `alpha` (CLOUD_SIDE square), wrapping round its edges as the texture repeats: a
 * circle of `radius` stretched `aspect` times along `angle`, its rim rippled by `waves` (each [k, amplitude, phase]: k
 * ripples round it, the amplitude a share of the radius). `fn(old, strength, dx, dy, reach)` gives each pixel's new
 * value: strength 1 inside falling to 0 at the rim, dx and dy from the centre, reach the blob's mean radius.
 * @param {Float32Array} alpha
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 * @param {{aspect: number, angle: number, waves: number[][]}} shape
 * @param {(old: number, strength: number, dx: number, dy: number, reach: number) => number} fn
 */
export function paintBlob(alpha, x, y, radius, { aspect, angle, waves }, fn) {
	const side = CLOUD_SIDE;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const most = radius * (1 + waves.reduce((sum, [, a]) => sum + Math.abs(a), 0)) * aspect;
	const reach = Math.ceil(most + 1);
	for (let py = Math.floor(y) - reach; py <= Math.floor(y) + reach; py++) {
		for (let px = Math.floor(x) - reach; px <= Math.floor(x) + reach; px++) {
			const dx = (px + 0.5) - x;
			const dy = (py + 0.5) - y;
			const u = ((dx * cos) + (dy * sin)) / aspect;
			const v = (dy * cos) - (dx * sin);
			const d = Math.hypot(u, v);
			const t = Math.atan2(v, u);
			let r = radius;
			for (const [k, a, p] of waves) r += radius * a * Math.cos((k * t) + p);
			const s = 1 - smoothstep(r - 0.8, r + 0.6, d);
			if (s <= 0) continue;
			const i = ((((py % side) + side) % side) * side) + (((px % side) + side) % side);
			alpha[i] = fn(alpha[i], s, dx, dy, r * Math.sqrt(aspect));
		}
	}
}

/** The Earth pattern's pebbles and dark specks over the texture's square. */
export const PEBBLES = 190;
const SPECKS = 700;

/**
 * The Earth pattern's alpha, CLOUD_SIDE square, one byte a pixel, row by row, tiling as the clouds' does: soil in
 * clods and fine grain, dark flecks, and pebbles of many sizes and shapes (mostly small, a few large; each stretched,
 * turned and rippled its own way), lit from the top left across each one, with its shadow to the bottom right.
 * @param {number} seed
 * @returns {Uint8ClampedArray}
 */
export function earthAlpha(seed) {
	const side = CLOUD_SIDE;
	const next = random(seed);
	const clods = octave(next, 7);
	const lumps = octave(next, 22);
	const mid = octave(next, 60);
	const grain = octave(next, 160);
	const alpha = new Float32Array(side * side);
	for (let k = 0; k < alpha.length; k++) {
		alpha[k] = 118 + (clods[k] * 58) + (lumps[k] * 32) + (mid[k] * 18) + (grain[k] * 16) + ((next() - 0.5) * 34);
	}
	// A shape of its own: stretched up to 1 + `stretch` times, turned any way, its rim rippled in threes and fours up to
	// `ripple` of its radius (and a little in twos and fives)
	const shapeOf = (stretch, ripple) => ({
		aspect: 1 + (next() * stretch), angle: next() * Math.PI,
		waves: [
			[2, next() * 0.1, next() * 6.283], [3, next() * ripple, next() * 6.283],
			[4, next() * ripple * 0.5, next() * 6.283], [5, next() * 0.06, next() * 6.283]
		]
	});
	for (let i = 0; i < SPECKS; i++) {
		const v = 30 + (next() * 50);
		const x = next() * side;
		const y = next() * side;
		const r = 0.6 + ((next() ** 2) * 1.8);
		paintBlob(alpha, x, y, r, shapeOf(0.7, 0.2), (a, s) => a + ((Math.min(a, v) - a) * s));
	}
	for (let i = 0; i < PEBBLES; i++) {
		const x = next() * side;
		const y = next() * side;
		const r = 1.1 + ((next() ** 2.5) * 4.5);
		const v = 145 + (next() * 55);
		const shape = shapeOf(0.6, 0.24);
		paintBlob(alpha, x + (r * 0.4), y + (r * 0.5), r, shape, (a, s) => a + ((Math.min(a, 50) - a) * s * 0.7));
		paintBlob(alpha, x, y, r, shape, (a, s, dx, dy, reach) => {
			const lit = -((dx + dy) * Math.SQRT1_2) / reach;
			return a + (((v + (lit * 24)) - a) * s);
		});
		paintBlob(alpha, x - (r * 0.3), y - (r * 0.35), r * 0.35, shape,
			(a, s) => a + ((Math.min(255, v + 30) - a) * s * 0.5));
	}
	return Uint8ClampedArray.from(alpha);
}

/** Textures made, by what they are and their seed: a Scene's are made once, however often its canvas is drawn. */
const made = new Map();

/** At most this many kept: each is a megabyte on the GPU (clouds, a second layer of them, stars: two Scenes' worth). */
const KEPT = 6;

/** How much of the fog each texture made covers: its mean alpha, 0 to 1. */
const covers = new WeakMap();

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
	covers.set(texture, values.reduce((sum, value) => sum + value, 0) / values.length / 255);
	made.set(key, texture);
	if (made.size > KEPT) {
		const [oldest, old] = made.entries().next().value;
		made.delete(oldest);
		old.destroy(true);
	}
	return texture;
}

/** Textured Fog's patterns, the first the default. */
export const PATTERNS = Object.freeze(["clouds", "stone", "earth", "space"]);

/**
 * How each pattern is drawn:
 * - texture: the texture it is made from (Space's nebula is the clouds');
 * - scale: its size against the clouds' at the same Size setting (stone blocks at half, so at Size 50 the largest are
 *   a grid space or so across);
 * - soft: softened at a reveal's edge as the fog colour is; stone and earth stay sharp, as a blur would smear their
 *   cracks and pebbles;
 * - drifts: moves at the Drift speed;
 * - second: a second colour lays a second layer of it, shaped apart;
 * - stars: points of light over it.
 */
export const PATTERN_LOOKS = Object.freeze({
	clouds: Object.freeze({ texture: "clouds", scale: 1, soft: true, drifts: true, second: false, stars: false }),
	stone: Object.freeze({ texture: "stone", scale: 0.5, soft: false, drifts: false, second: false, stars: false }),
	earth: Object.freeze({ texture: "earth", scale: 1, soft: false, drifts: false, second: false, stars: false }),
	space: Object.freeze({ texture: "clouds", scale: 1, soft: true, drifts: true, second: true, stars: true })
});

/**
 * How much of the fog each texture covers, on the whole: its mean alpha (0 to 1) over the Scenes in COVER_SEEDS, and
 * the stars'. It varies from Scene to Scene (the clouds' from about 0.29 to 0.41), so it ranks looks by how light they
 * are (presets.js), not a Scene's own colours.
 */
export const PATTERN_COVER = Object.freeze({ clouds: 0.338, stone: 0.537, earth: 0.45, stars: 0.0035 });

/** The Scenes PATTERN_COVER was measured over. */
export const COVER_SEEDS = Object.freeze(["Scene.a1", "Scene.b2", "Scene.c3", "Scene.d4", "Scene.e5"]);

const TEXTURE_ALPHA = { clouds: cloudAlpha, stone: stoneAlpha, earth: earthAlpha };

/**
 * A pattern's texture for a seed: white, the pattern in its alpha, repeating at its edges. Space's is the clouds'.
 * @param {string} pattern   One of PATTERNS
 * @param {number} seed
 * @returns {PIXI.Texture}
 */
export function patternTexture(pattern, seed) {
	const texture = PATTERN_LOOKS[pattern]?.texture;
	if (!texture) throw new Error(`No Textured Fog pattern "${pattern}"`);
	return keptTexture(`${texture}:${seed}`, () => TEXTURE_ALPHA[texture](seed));
}

/**
 * The stars' texture for a seed: white, the stars in its alpha, repeating at its edges.
 * @param {number} seed
 * @returns {PIXI.Texture}
 */
export function starTexture(seed) {
	return keptTexture(`stars:${seed}`, () => starAlpha(seed));
}

/**
 * How much of the fog a texture of patternTexture's or starTexture's covers, on the whole: its mean alpha.
 * @param {PIXI.Texture} texture
 * @returns {number}   0 to 1; 0 for any other texture
 */
export function textureCover(texture) {
	return covers.get(texture) ?? 0;
}
