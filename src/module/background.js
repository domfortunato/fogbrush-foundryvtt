/* The colour fog makes on the whole: its layers' colours weighed by how much of each shows. It ranks the Preset list's
 * looks by how light they are, and (Match the Background) is the colour Fog Brush gives the margin's ground and what
 * lies beyond the canvas.
 */

/**
 * The colour see-through layers make on the whole when drawn, bottom to top, over a ground of that same colour: the
 * one colour that stays itself with the layers laid over it. Each layer weighs its alpha times what the layers over it
 * let through. Layers over a solid first one give plain compositing; a lone layer gives its own colour at any alpha.
 * @param {{color: number, alpha: number}[]} layers   Colours as 0xRRGGBB, alphas 0 to 1, bottom to top
 * @returns {number|null}   0xRRGGBB, or null when nothing shows (every alpha 0)
 */
export function averageColor(layers) {
	const sum = [0, 0, 0];
	let through = 1;
	let total = 0;
	for (let i = layers.length - 1; i >= 0; i--) {
		const { color, alpha } = layers[i];
		const a = Math.min(1, Math.max(0, Number(alpha) || 0));
		const weight = a * through;
		sum[0] += weight * ((color >> 16) & 0xff);
		sum[1] += weight * ((color >> 8) & 0xff);
		sum[2] += weight * (color & 0xff);
		total += weight;
		through *= 1 - a;
	}
	if (total <= 0) return null;
	const [r, g, b] = sum.map((v) => Math.round(v / total));
	return (r << 16) | (g << 8) | b;
}

/**
 * Two colours multiplied channel by channel, as light of one colour falls on a surface of the other: white leaves a
 * colour as it is, black makes black.
 * @param {number} a   0xRRGGBB
 * @param {number} b   0xRRGGBB
 * @returns {number}   0xRRGGBB
 */
export function multiply(a, b) {
	const channel = (shift) => Math.round((((a >> shift) & 0xff) * ((b >> shift) & 0xff)) / 255);
	return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/**
 * How light a colour looks: its relative luminance (WCAG), 0 for black to 1 for white.
 * @param {number} color   0xRRGGBB
 * @returns {number}
 */
export function luminance(color) {
	const channel = (v) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return (0.2126 * channel((color >> 16) & 0xff)) + (0.7152 * channel((color >> 8) & 0xff))
		+ (0.0722 * channel(color & 0xff));
}
