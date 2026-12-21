export default class FogColorLayer extends PIXI.Sprite {
	constructor({ x = 0, y = 0, width, height }) {
		super(PIXI.Texture.WHITE);
		this.width = width;
		this.height = height;
		this.x = x;
		this.y = y;
		this.zIndex = 5000;

		this.alpha = canvas.fogBrush.fogColorAlpha();
		this.tint = game.user.isGM ? canvas.fogBrush.getSetting("gmColorTint") : canvas.fogBrush.getSetting("playerColorTint");

		this.mask = canvas.fogBrush.maskSprite;
		if (canvas.fogBrush.getSetting("blurEnable")) this.filters = [canvas.fogBrush.blur];
		else this.filters = [];
	}
}
