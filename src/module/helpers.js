// ======================================
// PIXI UTILITY
// =======================================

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
