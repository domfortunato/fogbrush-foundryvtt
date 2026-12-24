// ======================================
// PIXI UTILITY
// =======================================

/**
 * Converts a base16 color into a web color
 * @param n {Hex}               Base 16 Color, f.x. 0xFF0000
 * @return {Hex}                Web format color, f.x. #FF0000
 */
export function hexToWeb(n) {
	return `${n}`.replace("0x", "#");
}

/**
 * Converts a hexadecimal color to an integer percentage
 * @param n {Hex}               Base 16 Color, f.x. 0x000000
 * @return {Integer}             f.x 0
 */
export function hexToPercent(n) {
	return Math.ceil((n / 0xffffff) * 100);
}

/**
 * Converts an integer percent (0-100) to a hexadecimal greyscale color
 * @param n {Number}            0-100 numeric input
 * @return {Hex}                Base 16 format color, f.x. 0xFFFFFF
 */
export function percentToHex(n) {
	let c = Math.ceil(n * 2.55).toString(16);
	if (c.length === 1) c = `0${c}`;
	c = `0x${c}${c}${c}`;
	return c;
}

/**
 * Flattens a polygon's points into one array of coordinates for PIXI, closed: the first point repeated at the end
 * @param points {{x: number, y: number}[]}  The polygon's corners, in order
 * @return {number[]}                        x0, y0, x1, y1, …, x0, y0
 */
export function closedPolygonPoints(points) {
	const a = [];
	points.forEach((point) => {
		a.push(point.x);
		a.push(point.y);
	});
	// Append first point to end of array to complete the shape
	a.push(points[0].x);
	a.push(points[0].y);
	return a;
}
