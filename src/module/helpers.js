// ======================================
// PIXI UTILITY
// =======================================

/**
 * Converts an integer percent (0-100) to a hexadecimal greyscale color
 * @param n {Number}            0-100 numeric input
 * @return {Hex}                Base 16 format color, f.x. 0xFFFFFF
 */
export function percentToHex(n) {
	return `0x${Math.ceil(n * 2.55).toString(16).padStart(2, "0").repeat(3)}`;
}

/**
 * Flattens a polygon's points into one array of coordinates for PIXI, closed: the first point repeated at the end
 * @param points {{x: number, y: number}[]}  The polygon's corners, in order
 * @return {number[]}                        x0, y0, x1, y1, …, x0, y0
 */
export function closedPolygonPoints(points) {
	return [...points, points[0]].flatMap(({ x, y }) => [x, y]);
}
