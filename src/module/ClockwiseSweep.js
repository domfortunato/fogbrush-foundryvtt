// The Room tool's sweep: an open door bounds a room as a closed one does, unless asked to see past doors.

export class CWSPNoDoors extends foundry.canvas.geometry.ClockwiseSweepPolygon {
	/**
	 * Core's own test, a protected method subclasses may override, with one change: an open door is tested as the
	 * closed door it was, with its wall's own sense for this polygon's type in place of the none core gives an open
	 * door. Everything else (edge types, priority, collinearity, direction, thresholds, boundary shapes) stays
	 * core's, whatever a later version of Foundry makes of it.
	 * @override
	 */
	_testEdgeInclusion(edge, edgeTypes, ...args) {
		const { type, passThroughOpenDoors } = this.config;
		// The edge's object is the wall's document (Foundry 14.371), or its placeable: both say whether it is open
		const door = (edge.type === "wall") && edge.object?.isOpen ? edge.object : null;
		const sense = door?.document?.[type] ?? door?.[type];
		if (!door || passThroughOpenDoors || !Number.isFinite(sense)) {
			return super._testEdgeInclusion(edge, edgeTypes, ...args);
		}
		// The edge itself, read through, but closed: Edge keeps no private state, so its methods work on this
		const closed = Object.create(edge, { [type]: { value: sense } });
		return super._testEdgeInclusion(closed, edgeTypes, ...args);
	}
}
