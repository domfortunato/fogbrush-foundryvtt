/**
 * Cuts Fog Brush's fog away in the shape of chosen canvas objects, so they show through it (Player Tokens Over the
 * Fog, and Tiles marked Show Over the Fog). Core draws a token's or Tile's image below the interface group, lit by
 * the Scene, and a token's nameplate in the interface group, under the fog: erasing the fog where each is lets it
 * show as core drew it. The layer draws into a texture of its own on a frame with anything to cut (MaskLayer#render),
 * so the erasing reaches only Fog Brush's fog, never what core draws under it. What core draws see-through on top
 * of the map (the players' drag ghosts and movement rulers) is drawn again over the fog instead, after the cuts: a
 * cut would show the map through it.
 *
 * @typedef {object} OverFogSource
 * @property {() => Iterable<PIXI.DisplayObject>} shapes  What may be cut out, asked before every frame
 * @property {PIXI.Filter} [sight]  For what core goes on drawing out of the user's sight (Tiles), core's
 *   VisionMaskFilter: the fog is cut away only where the user's tokens can see, so a cut never shows the darkness
 *   core lays over what they cannot. Core switches it off while it does not limit what this user sees.
 * @property {boolean} [over]  Drawn over the fog as core draws it, not cut out of it
 */
export default class OverFog extends PIXI.Container {
	/** @param {...(OverFogSource|(() => Iterable<PIXI.DisplayObject>))} sources  A bare function: a source with no sight */
	constructor(...sources) {
		super();
		this.sources = sources.map((source) => ((typeof source === "function") ? { shapes: source } : source));
		// What the sight filter leaves is erased from the fog
		for (const { sight } of this.sources) if (sight) sight.blendMode = PIXI.BLEND_MODES.ERASE;
		/** What this frame cuts the fog away for, source by source: [{shapes, sight}], set by collect() */
		this.current = [];
	}

	/**
	 * What to cut the fog away for now: whatever the sources give that core is showing.
	 * @returns {PIXI.DisplayObject[]}
	 */
	shapes() {
		return this.sources.flatMap((source) => shown(source.shapes()));
	}

	/**
	 * Ask again before a frame is drawn (the layer does, before it draws).
	 * @returns {boolean} Whether this frame has anything to cut out (what is drawn over the fog needs no cut)
	 */
	collect() {
		this.current = this.sources.map(({ shapes, sight, over }) => ({ shapes: shown(shapes()), sight, over }));
		return this.current.some(({ shapes, over }) => !over && (shapes.length > 0));
	}

	/** @override */
	render(renderer) {
		for (const { shapes, sight, over } of this.current) {
			if (over || !shapes.length) continue;
			if (sight?.enabled) this.#renderInSight(renderer, shapes, sight);
			else for (const shape of shapes) drawAs(renderer, shape, PIXI.BLEND_MODES.ERASE);
		}
		for (const { shapes, over } of this.current) {
			if (over) for (const shape of shapes) drawAs(renderer, shape, shape.blendMode);
		}
	}

	/**
	 * Drawn as they are into the sight filter's own texture, kept only where the user's tokens can see, then erased
	 * from the fog by what is left (the filter blends ERASE), pushed the way a PIXI Container pushes its own
	 * filters. The filter covers the area set on this container (the screen: it has no bounds of its own).
	 * @param {PIXI.Renderer} renderer
	 * @param {PIXI.DisplayObject[]} shapes
	 * @param {PIXI.Filter} sight
	 */
	#renderInSight(renderer, shapes, sight) {
		renderer.batch.flush();
		renderer.filter.push(this, [sight]);
		for (const shape of shapes) drawAs(renderer, shape, shape.blendMode);
		renderer.batch.flush();
		renderer.filter.pop();
	}
}

/**
 * The shapes core is showing.
 * @param {Iterable<PIXI.DisplayObject>} shapes
 * @returns {PIXI.DisplayObject[]}
 */
function shown(shapes) {
	const out = [];
	for (const shape of shapes) {
		if (shape.destroyed || !shape.visible || !shape.renderable || (shape.worldAlpha <= 0)) continue;
		out.push(shape);
	}
	return out;
}

/**
 * Draw a shape once more with a blend mode, its own filters left out; then put it back as it was.
 * @param {PIXI.Renderer} renderer
 * @param {PIXI.DisplayObject} shape
 * @param {PIXI.BLEND_MODES} mode
 */
function drawAs(renderer, shape, mode) {
	if (shape.destroyed) return;
	const { blendMode, filters } = shape;
	shape.blendMode = mode;
	shape.filters = null;
	shape.render(renderer);
	shape.blendMode = blendMode;
	shape.filters = filters;
}

/**
 * What Player Tokens Over the Fog cuts the fog away for: each token a player owns that core shows this user, its
 * image, and its selection border and nameplate when shown. Any other token stays under the fog, as do every token's
 * bars and effects.
 * @param {Token[]} [tokens]
 * @returns {PIXI.DisplayObject[]}
 */
export function playerTokenShapes(tokens = []) {
	const shapes = [];
	for (const token of tokens) {
		// Core shows the image only while it shows the token (Token#_refreshState)
		// The cheap test first: hasPlayerOwner tests each user's permission, and this runs every frame
		if (!token.mesh?.visible || !token.actor?.hasPlayerOwner) continue;
		shapes.push(token.mesh);
		// The border shows while the token is controlled or hovered (Token#_refreshState)
		if (token.border?.visible) shapes.push(token.border);
		if (token.nameplate?.visible) shapes.push(token.nameplate);
	}
	return shapes;
}

/**
 * What Player Tokens Over the Fog draws over the fog of the movement rulers core shows this user: the grid spaces
 * highlighted for each token a player owns, and the rulers' paths. Core's paths carry no token (a TokenRuler keeps
 * its path to itself, in the Tokens layer's `_rulerPaths`, marked internal), so they go over the fog only while every
 * ruler core shows belongs to a token a player owns: a friendly token's ruler never shows where the fog hides it.
 * @param {TokenLayer} [tokens]  canvas.tokens
 * @param {GridLayer} [grid]  canvas.interface.grid
 * @returns {PIXI.DisplayObject[]}
 */
export function playerRulerShapes(tokens, grid) {
	const rulers = [...(tokens?.placeables ?? []), ...(tokens?.preview?.children ?? [])]
		.filter((token) => token.ruler?.visible);
	const players = rulers.filter((token) => token.actor?.hasPlayerOwner);
	const shapes = [];
	for (const token of players) {
		// The name TokenRuler#draw gives its highlight layer
		const highlight = grid?.highlightLayers?.[`TokenRuler.${token.document.id}${token.isPreview ? ".preview" : ""}`];
		if (highlight) shapes.push(highlight);
	}
	if (players.length && (players.length === rulers.length)) shapes.push(...(tokens._rulerPaths?.children ?? []));
	return shapes;
}

/**
 * What Player Tokens Over the Fog draws over the fog while a player's token is moved: the ghost core draws of it
 * while it is dragged (its preview's image, and name and border when shown), then its ruler (playerRulerShapes), in
 * core's order. The ghost is drawn over the fog, not cut out of it: core draws it see-through, and a cut would show
 * the map through it wherever it is dragged. Drawn on its own, its image is not lit by the Scene (core lights the
 * whole picture at once), so in a dark Scene the ghost shows brighter than the token.
 * @param {TokenLayer} [tokens]  canvas.tokens
 * @param {GridLayer} [grid]  canvas.interface.grid
 * @returns {PIXI.DisplayObject[]}
 */
export function playerMovementShapes(tokens, grid) {
	return [...playerTokenShapes(tokens?.preview?.children), ...playerRulerShapes(tokens, grid)];
}

/** Where a Tile keeps its Show Over the Fog choice. */
export const TILE_OVER_FOG = "flags.fog-brush.overFog";

/**
 * What Show Over the Fog cuts the fog away for: the image of each Tile marked so. The primary group's meshes are
 * read rather than the Tiles layer, so the preview core's Tile sheet draws in a Tile's place counts as the Tile: the
 * box shows its effect as it is ticked, before the sheet is saved. Core shows a Tile's mesh only while it shows the
 * Tile (Tile#_refreshVisibility), so a hidden Tile is never cut out for a player. Core goes on drawing a Tile out of
 * its viewer's sight, though, so under token vision the cut is kept to what the user's tokens see (MaskLayer gives
 * this source a sight filter).
 * @param {Iterable<PrimarySpriteMesh>} [meshes]  canvas.primary.tiles
 * @returns {PrimarySpriteMesh[]}
 */
export function tileShapes(meshes = []) {
	const shapes = [];
	for (const mesh of meshes) {
		if (mesh.object?.document?.flags?.["fog-brush"]?.overFog === true) shapes.push(mesh);
	}
	return shapes;
}

/**
 * Add the Show Over the Fog box to core's Tile sheet, at the end of its Appearance tab. Called after every render
 * (renderTileConfig), so a part drawn again gets it back; its value is the sheet's own (the preview's source), so
 * an unsaved tick survives that.
 * @param {TileConfig} app
 * @param {HTMLElement} element
 * @param {object} context  The sheet's render context
 */
export function addTileOverFogBox(app, element, context) {
	const tab = element.querySelector('.tab[data-tab="appearance"]:not(a)');
	if (!tab || tab.querySelector(`[name="${TILE_OVER_FOG}"]`)) return;
	const { createCheckboxInput, createFormGroup } = foundry.applications.fields;
	const source = context?.source ?? app.document._source;
	const input = createCheckboxInput({
		name: TILE_OVER_FOG, value: foundry.utils.getProperty(source, TILE_OVER_FOG) === true
	});
	tab.append(createFormGroup({
		label: "FOGBRUSH.tileOverFog", hint: "FOGBRUSH.tileOverFogHint", input, rootId: context?.rootId, localize: true
	}));
}
