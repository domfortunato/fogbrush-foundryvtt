/**
 * Cuts Fog Brush's fog away in the shape of chosen canvas objects, so they show through it (Player Tokens Over the
 * Fog). Core draws a token's image below the interface group, lit by the Scene, and its nameplate in the interface
 * group, under the fog: erasing the fog where each is lets both show as core drew them. The layer draws into a
 * texture of its own while this is in it (MaskLayer#draw), so the erasing reaches only Fog Brush's fog, never what
 * core draws under it.
 */
export default class OverFog extends PIXI.Container {
	/** @param {() => PIXI.DisplayObject[]} shapes  What to cut the fog away for, asked at each frame */
	constructor(shapes) {
		super();
		this.shapes = shapes;
	}

	/** @override */
	render(renderer) {
		for (const shape of this.shapes()) {
			if (shape.destroyed || !shape.visible || !shape.renderable || (shape.worldAlpha <= 0)) continue;
			// Drawn once more with ERASE blending, its own filters left out; then put back as it was
			const { blendMode, filters } = shape;
			shape.blendMode = PIXI.BLEND_MODES.ERASE;
			shape.filters = null;
			shape.render(renderer);
			shape.blendMode = blendMode;
			shape.filters = filters;
		}
	}
}

/**
 * What Player Tokens Over the Fog cuts the fog away for: each token a player owns that core shows this user, its
 * image, and its nameplate when shown. Any other token stays under the fog, as do every token's bars and effects.
 * @param {Token[]} [tokens]
 * @returns {PIXI.DisplayObject[]}
 */
export function playerTokenShapes(tokens = []) {
	const shapes = [];
	for (const token of tokens) {
		// Core shows the image only while it shows the token (Token#_refreshState)
		if (!token.actor?.hasPlayerOwner || !token.mesh?.visible) continue;
		shapes.push(token.mesh);
		if (token.nameplate?.visible) shapes.push(token.nameplate);
	}
	return shapes;
}
