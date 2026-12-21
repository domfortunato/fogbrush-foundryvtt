/** The fog's colour over the layer's area, cut by the mask. MaskLayer#showFogAs sets its tint and opacity. */
export default class FogColorLayer extends PIXI.Sprite {
	constructor({ x = 0, y = 0, width, height }) {
		super(PIXI.Texture.WHITE);
		this.width = width;
		this.height = height;
		this.x = x;
		this.y = y;
		this.zIndex = 5000;

		this.mask = canvas.fogBrush.maskSprite;
		if (canvas.fogBrush.getSetting("blurEnable")) this.filters = [canvas.fogBrush.blur];
		else this.filters = [];
	}
}
