/* MaskLayer extends CanvasLayer
 *
 * Creates an interactive layer which has an alpha channel mask
 * that can be rendered to and history for syncing between players
 * and replaying the mask / undo etc.
 */

import BrushPreview from "./BrushPreview.js";
import OverFog, { playerMovementShapes, playerTokenShapes, tileShapes } from "./OverFog.js";
import { averageColor, multiply } from "../background.js";
import {
	BILLOWS, CLOUD_SIDE, PATTERN_LOOKS, PATTERNS, cloudSeed, patternTexture, starTexture, textureCover
} from "../clouds.js";
import { appendHistory, historyBatches, readHistory, replaceHistory, undoHistory } from "../history.js";

/** How many brush operations go into the mask per render pass when a history is replayed. */
const REPLAY_CHUNK = 500;

/**
 * The Blurred Map: how far the blur reaches at the strongest setting, as a share of the map's longer side; the blur
 * in pixels of the small texture it is drawn into; and that texture's longest side at most.
 */
const BLURRED_MAP_REACH = 0.1;
const BLURRED_MAP_BLUR = 16;
const BLURRED_MAP_SIDE = 2048;

/**
 * The fog's parts in the layer, bottom to top: Match the Background's colour beyond the canvas; the Blurred Map; the
 * fog colour; the texture (clouds, stone, earth or Space's nebula), the nebula's second colour and Space's stars; the
 * Fog Picture, so a see-through picture lets the colour, the texture and the map show through; the fog over the
 * Scene's padding, its texture and stars; and the cut-outs of what shows over the fog, over everything else. Match the
 * Background's ground under the margin's fog is not in the layer but in core's primary group, under what is placed in
 * the margin (#drawMarginGround).
 */
const SURROUND_Z = 100;
const BLURRED_MAP_Z = 4900;
const FOG_COLOR_Z = 5000;
const CLOUDS_Z = 5100;
const CLOUDS2_Z = 5150;
const STARS_Z = 5200;
const FOG_PICTURE_Z = 6000;
const PADDING_FOG_Z = 7000;
const PADDING_CLOUDS_Z = 7100;
const PADDING_CLOUDS2_Z = 7150;
const PADDING_STARS_Z = 7200;
const OVER_FOG_Z = 8000;

/**
 * The clouds: the largest billows' width in grid spaces at Cloud Size 100; how many grid spaces they drift in a second
 * at Drift 100; and which way, mostly east and a little south.
 */
const CLOUD_BILLOW = 6;
const CLOUD_DRIFT = 0.5;
const DRIFT_WAY = Object.freeze({ x: 0.94, y: 0.34 });

/** Scene settings that only change how the fog looks: showFogAs and the padding fog read them as they stand. */
const LOOK_KEYS = new Set([
	"gmColorTint", "gmColorAlpha", "assistantColorAlpha", "playerColorTint", "playerFogAlpha", "matchBackground",
	"blurredMapDim", "fogImageOverlayGMAlpha", "fogImageOverlayPlayerAlpha", "cloudsColor", "cloudsStrength",
	"cloudsSize", "cloudsDrift"
]);

/** Fades in progress at once: each holds a mask-sized texture, so a quicker change finishes the oldest. */
const MAX_FADES = 2;

const ORIGIN = Object.freeze({ x: 0, y: 0 });

/** How far past the canvas Match the Background's colour reaches, in canvas pixels: past any view core allows. */
const SURROUND_REACH = 100000;

/**
 * The Scene's padding (the margin core adds around the map) as rectangles: the bands above and below the map across
 * the whole canvas, then the bands either side of it. Empty bands are left out.
 * @param {{rect: PIXI.Rectangle, sceneRect: PIXI.Rectangle}} dimensions   The canvas's dimensions
 * @returns {PIXI.Rectangle[]}
 */
function paddingBands({ rect, sceneRect: s }) {
	return [
		new PIXI.Rectangle(rect.x, rect.y, rect.width, s.y - rect.y),
		new PIXI.Rectangle(rect.x, s.bottom, rect.width, rect.bottom - s.bottom),
		new PIXI.Rectangle(rect.x, s.y, s.x - rect.x, s.height),
		new PIXI.Rectangle(s.right, s.y, rect.right - s.right, s.height)
	].filter((band) => (band.width > 0) && (band.height > 0));
}

/**
 * PIXI's blur, reaching past the edge of what it blurs only as far as the pixels just inside it, so what is solid up
 * to an edge stays solid there. PIXI's own repeatEdgePixels only drops the blur's padding: its shader goes on sampling
 * past the edge into its work texture, which is larger than what it blurs on the right and at the bottom (a power of
 * two) and empty there, so those edges faded: a pale rim at the map's edge and the window's, and a Blurred Map copy
 * fading to nothing on two sides. Each sample is held one pixel in from the edge, the outermost pixel being only partly
 * covered at a fractional scale. The blur is otherwise PIXI's own, its passes' shaders given the clamp: inputClamp
 * and inputPixel are PIXI's own uniforms for every filter (FilterSystem).
 * @param {number} [strength]  PIXI's default, 8, if not given
 * @returns {PIXI.BlurFilter}
 */
function edgeBlur(strength) {
	const blur = new PIXI.BlurFilter(strength);
	blur.repeatEdgePixels = true;
	// PIXI adds these lines to a shader's source as it builds it; a source given to it again must not carry them
	const unbuilt = (source) => source.replace(/^(precision \w+ float;|#define SHADER_NAME .*)\r?\n/gm, "");
	for (const pass of [blur.blurXFilter, blur.blurYFilter]) {
		const fragment = unbuilt(pass.program.fragmentSrc)
			.replace("uniform sampler2D uSampler;", "uniform sampler2D uSampler;\nuniform vec4 inputClamp;\nuniform vec4 inputPixel;")
			.replace(/texture2D\(uSampler, (vBlurTexCoords\[\d+\])\)/g,
				"texture2D(uSampler, clamp($1, inputClamp.xy + inputPixel.zw, inputClamp.zw - inputPixel.zw))");
		pass.program = PIXI.Program.from(unbuilt(pass.program.vertexSrc), fragment);
	}
	return blur;
}

export default class MaskLayer extends foundry.canvas.layers.InteractionLayer {
	constructor() {
		super();
		this.lock = false;
		this.historyBuffer = [];
		this.dragStart = { x: 0, y: 0 };
		this.BRUSH_TYPES = {
			ELLIPSE: 0,
			BOX: 1,
			ROUNDED_RECT: 2,
			POLYGON: 3,
		};

		this._activeLevelId = null;
		this._historyContextVersion = 0;
		/** Where the operation being drawn is saved: the Scene and level it began on. */
		this._strokeContext = null;
		/** Player View, the toolbar's toggle: this GM sees the fog as players do until it is switched off. */
		this.playerView = false;
		this.settings = game.settings.get("fog-brush", "config");
	}

	/** The ids of the history batches the mask holds, oldest first (see history.js). */
	#rendered = [];

	/** The pass-through filter that gives the layer a texture of its own while Player Tokens Over the Fog is on. */
	#ownTexture = null;

	/** How many history batches the mask holds. */
	get pointer() {
		return this.#rendered.length;
	}

	getHistoryKey() {
		const levelId = this._activeLevelId ?? canvas.level?.id ?? null;
		return levelId ? `levelHistory.${levelId}` : "history";
	}

	_getHistoryContext() {
		return {
			scene: canvas.scene, historyKey: this.getHistoryKey(),
			texture: this.maskTexture, version: this._historyContextVersion
		};
	}

	_isHistoryContextCurrent(context) {
		return canvas.scene === context.scene && this.maskTexture === context.texture
			&& this._historyContextVersion === context.version;
	}

	static get layerOptions() {
		return foundry.utils.mergeObject(super.layerOptions, {
			baseClass: MaskLayer,
		});
	}

	/**
	 * The layer's place in the interface group, from the world's setting. Core sets zIndex from this whenever the
	 * layer is activated or deactivated; the layer sets it at every draw, which a player (who never activates it)
	 * depends on, and the setting sets it when changed.
	 * @override
	 */
	getZIndex() {
		return game.settings.get("fog-brush", "zIndex");
	}

	/**
	 * Where the fog can be removed and drawn, and where the tools work: the whole canvas, margin and all, when the
	 * Scene's Tools Reach the Margin box is ticked; otherwise the map alone, the margin fogged whatever the mask holds
	 * (#drawPaddingFog). The Room Tool keeps to the map whatever it says: rooms are the map's.
	 * @returns {PIXI.Rectangle}
	 */
	reach() {
		return this.getSetting("removableMargin") ? canvas.dimensions.rect : canvas.dimensions.sceneRect;
	}

	/**
	 * The Fog Picture's file, or "" for none: Use a Fog Picture unticked draws none, though a file stays chosen. Until a
	 * GM has brought the world up to date (data version 0, see migrateSettings, which ticks the box where a file was
	 * chosen), a file chosen where the viewed Scene has no box of its own counts as ticked, as builds before the box
	 * drew it: no client loses its picture meanwhile, and the GM who does it sees the picture from the first draw.
	 * @returns {string}
	 */
	fogPicturePath() {
		const path = this.getSetting("fogImageOverlayFilePath");
		if (!path || this.getSetting("fogPicture")) return path || "";
		if (game.settings.get("fog-brush", "dataVersion") >= 1) return "";
		return (canvas.scene?.getFlag("fog-brush", "fogPicture") === undefined) ? path : "";
	}

	/* -------------------------------------------- */
	/*  Getters and setters for layer props         */
	/* -------------------------------------------- */

	/**
	 * @returns {PIXI.RenderTexture}
	 */
	static getMaskTexture() {
		// PIXI.RenderTexture requires the whole canvas' size, not just the scene's rectangle
		const { width, height } = canvas.dimensions;
		const pixels = width * height;
		let resolution = 1.0;
		if (pixels > 16000 ** 2) resolution = 0.25;
		else if (pixels > 8000 ** 2) resolution = 0.5;
		// Neither side may exceed what this GPU can hold (often 4096 or 8192 on tablets and older cards): a texture
		// past it cannot be made, and a mask that samples as empty would show the whole map.
		resolution = Math.min(resolution, MaskLayer.maxTextureSize() / Math.max(width, height));

		// Create the mask elements
		return PIXI.RenderTexture.create({ width, height, resolution });
	}

	/** The largest texture side this client's GPU supports. */
	static maxTextureSize() {
		const gl = canvas.app?.renderer?.gl;
		const size = gl?.getParameter(gl.MAX_TEXTURE_SIZE);
		return Number.isFinite(size) && (size > 0) ? size : 4096;
	}

	/**
   * Gets and sets various layer wide properties
   * Some properties have different values depending on if user is a GM or player
   */

	getSetting(name) {
		return canvas.scene?.getFlag("fog-brush", name) ?? this.settings[name];
	}

	/**
	 * A colour setting as a number: the Scene's, or the world's when the Scene's is not a colour (a Scene's flags are
	 * not checked when written, and PIXI throws on a tint it cannot read, which would stop the canvas drawing).
	 * @param {string} name
	 * @returns {number}
	 */
	colorSetting(name) {
		const { Color } = foundry.utils;
		for (const value of [this.getSetting(name), this.settings[name]]) {
			const color = Color.from(value);
			if (color.valid) return Number(color);
		}
		return 0x000000;
	}

	/**
	 * Whether this user sees the fog as players do: a player; a GM in Player View; a GM previewing a player's token,
	 * while Preview Player Vision is on and any token they control is a player's.
	 * @returns {boolean}
	 */
	seesAsPlayer() {
		if (!game.user.isGM || this.playerView) return true;
		if (!game.settings.get("fog-brush", "previewPlayerVision")) return false;
		return (canvas.tokens?.controlled ?? []).some((token) => token.actor?.hasPlayerOwner);
	}

	/**
	 * How opaque the fog colour is drawn for a user: at the Player Fog Opacity for a player; at the GM opacity for
	 * a Gamemaster; for an Assistant GM, at the Assistant GM opacity when one is set, else at the GM opacity.
	 * (User#isGM is true for both: it is hasRole(ASSISTANT).)
	 * @returns {number}  0 to 1
	 */
	fogColorAlpha() {
		const user = game.user;
		if (!user.isGM) return this.playerFogAlpha();
		const assistant = user.role === CONST.USER_ROLES.ASSISTANT ? this.getSetting("assistantColorAlpha") : null;
		return (Number.isFinite(assistant) ? assistant : this.getSetting("gmColorAlpha")) / 100;
	}

	/**
	 * How opaque the fog colour is on a player's screen, and on a GM's previewing a player's view.
	 * @returns {number}  0 to 1
	 */
	playerFogAlpha() {
		return this.getSetting("playerFogAlpha") / 100;
	}

	/**
	 * Show the fog as a player sees it, or as this user sees it as a GM: the colour's tint and opacity, the blurred
	 * map's opacity, the overlay image's, the padding's and the clouds'. A GM previewing a player's view (Preview Player
	 * Vision, or the toolbar's Player View) gets a player's. With the blurred map, the map is drawn at the fog's opacity
	 * and the colour over it at that opacity times the Darken setting; the padding, with no map under it, at the fog's
	 * opacity. The texture (never over a blurred map: Textured Fog wins) goes over the colour at the fog's opacity
	 * times its strength, map and padding alike.
	 * @param {boolean} [asPlayer]   As a player sees it; by default, as this user does (seesAsPlayer)
	 */
	showFogAs(asPlayer = this.seesAsPlayer()) {
		const alpha = asPlayer ? this.playerFogAlpha() : this.fogColorAlpha();
		const tint = this.colorSetting(asPlayer ? "playerColorTint" : "gmColorTint");
		if (this.blurredMap) this.blurredMap.alpha = alpha;
		const dim = this.blurredMap ? this.getSetting("blurredMapDim") / 100 : 1;
		this.fogColorLayer.alpha = alpha * dim;
		this.fogColorLayer.tint = tint;
		this.fogImageOverlayLayer.alpha = this.getSetting(asPlayer ? "fogImageOverlayPlayerAlpha" : "fogImageOverlayGMAlpha") / 100;
		if (this.paddingFog) {
			this.paddingFog.alpha = alpha;
			this.paddingFog.tint = tint;
		}
		this.#showClouds(alpha);
		this.showBackground();
	}

	/* -------------------------------------------- */
	/*  Match the Background                        */
	/* -------------------------------------------- */

	/**
	 * The layers the margin's fog is made of, as this user sees the fog (showFogAs's colours and opacities), bottom to
	 * top: the fog's colour (with the Blurred Map over a margin the tools reach, the blurred copy, the Level's colour
	 * away from the map, and the colour over it at the opacity times Darken), then the texture's colour as much as the
	 * Scene's own texture covers, Space's second colour and its stars. Null for none: Match the Background off, or the
	 * fog off for the Scene.
	 * @returns {{color: number, alpha: number}[]|null}
	 */
	#fogLayers() {
		if (!canvas.scene || !this.getSetting("matchBackground") || !this.getSetting("visible")) return null;
		const asPlayer = this.seesAsPlayer();
		const alpha = asPlayer ? this.playerFogAlpha() : this.fogColorAlpha();
		const tint = this.colorSetting(asPlayer ? "playerColorTint" : "gmColorTint");
		const layers = [];
		if (this.blurredMap && this.getSetting("removableMargin")) {
			layers.push({ color: Number(canvas.level?.background?.color ?? 0), alpha });
			layers.push({ color: tint, alpha: alpha * (this.getSetting("blurredMapDim") / 100) });
		} else layers.push({ color: tint, alpha });
		if (this.getSetting("clouds")) {
			const named = this.getSetting("cloudsPattern");
			const pattern = PATTERNS.includes(named) ? named : PATTERNS[0];
			const look = PATTERN_LOOKS[pattern];
			const id = canvas.scene.id;
			const strength = alpha * (this.getSetting("cloudsStrength") / 100);
			const cover = (seed) => textureCover(patternTexture(pattern, cloudSeed(seed)));
			layers.push({ color: this.colorSetting("cloudsColor"), alpha: strength * cover(id) });
			const second = look.second ? this.#cloudsColor2() : null;
			if (second !== null) layers.push({ color: second, alpha: strength * cover(`${id}:2`) });
			if (look.stars) {
				layers.push({ color: 0xffffff, alpha: alpha * textureCover(starTexture(cloudSeed(`${id}:stars`))) });
			}
		}
		return layers;
	}

	/**
	 * Match the Background's ground under the margin's fog, in place of the Scene's Background Color there: the one
	 * colour the fog's layers, drawn over it, leave as it is, so the margin shows it on the whole. Plain fog gives its
	 * own colour at any opacity: a GM's see-through margin shows the GM's fog colour, not that fog over the Scene's.
	 * The map is left alone: fog removed from a see-through map shows the Scene's colour.
	 * @returns {number|null}  null for core's own: Match the Background off, the fog off for the Scene, or no fog shown
	 */
	marginColor() {
		const layers = this.#fogLayers();
		return layers ? averageColor(layers) : null;
	}

	/**
	 * What the fog's layers make drawn over a colour: beyond the canvas, the fog over the margin's ground as core
	 * lights it (showBackground), so it matches the margin.
	 * @param {number} under   The ground's colour, lit
	 * @returns {number|null}  null for core's own: Match the Background off, or the fog off for the Scene
	 */
	backgroundColor(under) {
		const layers = this.#fogLayers();
		return layers ? averageColor([{ color: under, alpha: 1 }, ...layers]) : null;
	}

	/**
	 * Beyond the canvas, Match the Background's colour, or core's own with it off. Core sets its colour there only as
	 * it works out the Scene's colours (its initializeCanvasEnvironment hook, which calls this), so this follows each
	 * of those and each change to how the fog looks.
	 */
	showBackground() {
		const renderer = canvas.app?.renderer;
		// Core's colour there: the Scene's colour lit as the Scene is (what core gives the renderer)
		const { sceneBackground, background } = canvas.environment?.colors ?? {};
		if (!renderer || !sceneBackground || !background) return;
		const core = Number(sceneBackground.multiply(background));
		const ground = this.marginColor();
		// The margin's ground lit as core lights the Scene's colour, the fog over it: what the margin shows
		const colour = (ground === null) ? null : this.backgroundColor(multiply(ground, Number(background)));
		renderer.background.color = colour ?? core;
		if (this.marginGround && !this.marginGround.destroyed) {
			this.marginGround.visible = ground !== null;
			if (ground !== null) this.marginGround.tint = ground;
		}
		if (this.surround && !this.surround.destroyed) {
			this.surround.visible = colour !== null;
			if (colour !== null) this.surround.tint = colour;
		}
	}

	/**
	 * Match the Background's colour drawn in the layer too, in four bands around the canvas (showBackground colours
	 * them). While the canvas draws again core shows a snapshot of the last frame, taken over the Level's colour, not
	 * the renderer's: drawn, the colour is in it. They also lie over core's dark line around the canvas, so the fog
	 * runs on past it rather than ending in a frame. They take no pointer: the tools work on the canvas.
	 * @returns {PIXI.Graphics}
	 */
	#drawSurround() {
		const { x, y, width, height } = canvas.dimensions.rect;
		const far = SURROUND_REACH;
		const surround = new PIXI.Graphics();
		surround.beginFill(0xffffff);
		surround.drawRect(x - far, y - far, width + (2 * far), far);
		surround.drawRect(x - far, y + height, width + (2 * far), far);
		surround.drawRect(x - far, y, far, height);
		surround.drawRect(x + width, y, far, height);
		surround.endFill();
		surround.zIndex = SURROUND_Z;
		surround.eventMode = "none";
		surround.visible = false;
		return surround;
	}

	/**
	 * Match the Background's ground under the margin's fog: white over the margin (showBackground colours it), in core's
	 * primary group, where core draws the margin's own 2.5% shade. Core sorts that group by elevation, then sort, then
	 * zIndex; its shade has the first two at -Infinity and zIndex 0, so this lies just over it and under every Level
	 * texture, Tile, Drawing and Token placed in the margin. It takes no pointer. None on a Scene with no margin.
	 * @returns {PIXI.Graphics|null}
	 */
	#drawMarginGround() {
		const bands = paddingBands(canvas.dimensions);
		if (!bands.length) return null;
		const ground = new PIXI.Graphics();
		ground.beginFill(0xffffff);
		for (const band of bands) ground.drawShape(band);
		ground.endFill();
		ground.elevation = -Infinity;
		ground.sort = -Infinity;
		ground.zIndex = 1;
		ground.eventMode = "none";
		ground.visible = false;
		return ground;
	}

	/* -------------------------------------------- */
	/*  Textured Fog                                */
	/* -------------------------------------------- */

	/** How far the clouds have drifted, in canvas pixels: kept through canvas draws, so they drift on. */
	#cloudDrift = { x: 0, y: 0 };

	/** How fast they drift, in canvas pixels a second; 0 for still. */
	#driftSpeed = 0;

	#onCloudTick = () => this.#driftClouds();

	/** The Textured Fog pattern drawn (clouds, stone, earth or space), as the Scene's settings were at its last draw. */
	texturePattern = PATTERNS[0];

	/** How the pattern drawn is drawn (PATTERN_LOOKS). */
	#look() {
		return PATTERN_LOOKS[this.texturePattern] ?? PATTERN_LOOKS[PATTERNS[0]];
	}

	/**
	 * A texture over the fog colour (the Textured Fog setting), in its pattern, seeded from the Scene so every client
	 * draws the same, laid over the map as the colour is and cut by the same mask; and over the padding, a container of
	 * one more per band of the padding fog, so the margin matches. Clouds and Space's nebula are softened as the colour
	 * is. Stone and earth are kept sharp, as the stars are: a blur would smear their cracks and pebbles, so with Soft
	 * Fog Edges on they take their edge from the soft mask (_softenEdges). Space's second colour lays a second nebula,
	 * seeded apart, over the first in the same way. All are anchored to the canvas's origin, so they line up with each
	 * other. showFogAs gives them their colours, strength, size and drift.
	 */
	#drawClouds() {
		this.clouds = this.paddingClouds = this.clouds2 = this.paddingClouds2 = null;
		this.texturePattern = PATTERNS[0];
		if (!this.getSetting("clouds")) return;
		// A pattern the Scene's flags name that is not one (they are not checked) is clouds
		const pattern = this.getSetting("cloudsPattern");
		this.texturePattern = PATTERNS.includes(pattern) ? pattern : PATTERNS[0];
		const look = this.#look();
		const reach = this.reach();
		const texture = patternTexture(this.texturePattern, cloudSeed(canvas.scene.id));
		this.clouds = this.#fogSprite(texture, reach, CLOUDS_Z, { soft: look.soft, tiling: true });
		this.paddingClouds = this.#paddingSprites(texture, PADDING_CLOUDS_Z);
		if (!look.second || (this.#cloudsColor2() === null)) return;
		const texture2 = patternTexture(this.texturePattern, cloudSeed(`${canvas.scene.id}:2`));
		this.clouds2 = this.#fogSprite(texture2, reach, CLOUDS2_Z, { soft: look.soft, tiling: true });
		this.paddingClouds2 = this.#paddingSprites(texture2, PADDING_CLOUDS2_Z);
	}

	/**
	 * Space's stars over its nebula, seeded from the Scene as the nebula is, laid from the canvas's origin at the
	 * texture's own size, and still. Kept sharp: no filter, which would smear them, so with Soft Fog Edges on they take
	 * their edge from the soft mask the Fog Picture uses (_softenEdges). Over the padding too.
	 */
	#drawStars() {
		this.stars = this.paddingStars = null;
		if (!this.clouds || !this.#look().stars) return;
		const texture = starTexture(cloudSeed(`${canvas.scene.id}:stars`));
		this.stars = this.#fogSprite(texture, this.reach(), STARS_Z, { tiling: true });
		this.paddingStars = this.#paddingSprites(texture, PADDING_STARS_Z);
		for (const sprite of [this.stars, ...(this.paddingStars?.children ?? [])]) {
			sprite.tilePosition.set(-sprite.x, -sprite.y);
		}
	}

	/**
	 * A texture over the padding fog: a container of one repeating sprite per band of it, or none with no padding.
	 * @param {PIXI.Texture} texture
	 * @param {number} z
	 * @returns {PIXI.Container|null}
	 */
	#paddingSprites(texture, z) {
		if (!this.paddingFog) return null;
		const box = new PIXI.Container();
		box.zIndex = z;
		for (const { x, y, width, height } of paddingBands(canvas.dimensions)) {
			const band = new PIXI.TilingSprite(texture, width, height);
			band.position.set(x, y);
			box.addChild(band);
		}
		return box;
	}

	/**
	 * Space's second colour as a number, or null for none: blank, or no colour (a Scene's blank is none there, even
	 * where the world has one).
	 * @returns {number|null}
	 */
	#cloudsColor2() {
		const colour = foundry.utils.Color.from(this.getSetting("cloudsColor2"));
		return colour.valid ? Number(colour) : null;
	}

	/**
	 * The clouds in each colour: the map's sprite, the padding's container, and the colour.
	 * @returns {Array<[PIXI.TilingSprite|null, PIXI.Container|null, number|null]>}
	 */
	#cloudLayers() {
		return [
			[this.clouds, this.paddingClouds, this.colorSetting("cloudsColor")],
			[this.clouds2, this.paddingClouds2, this.#cloudsColor2()]
		];
	}

	/** Every sprite of the clouds: each colour's map sprite, then its padding's bands. */
	#cloudSprites() {
		return this.#cloudLayers()
			.flatMap(([map, padding]) => [map, ...(padding?.children ?? [])])
			.filter((sprite) => sprite && !sprite.destroyed);
	}

	/**
	 * The texture's look: each layer in its colour, at the fog's opacity times Strength, over the map and the padding
	 * alike; as large as Size makes it (stone at half the clouds' scale); clouds and Space's nebula drifting on the
	 * canvas's ticker at the Drift speed, or still, and stone and earth always still, laid from the canvas's origin.
	 * Space's stars at the fog's opacity, never drifting.
	 * @param {number} alpha   The fog's opacity for whoever is looking
	 */
	#showClouds(alpha) {
		const ticker = canvas.app?.ticker;
		ticker?.remove(this.#onCloudTick);
		for (const stars of [this.stars, this.paddingStars]) if (stars && !stars.destroyed) stars.alpha = alpha;
		if (!this.#cloudSprites().length) return;
		const strength = this.getSetting("cloudsStrength") / 100;
		const grid = canvas.dimensions.size;
		const look = this.#look();
		const size = (this.getSetting("cloudsSize") / 100) * look.scale;
		const scale = (size * CLOUD_BILLOW * BILLOWS * grid) / CLOUD_SIDE;
		for (const [map, padding, tint] of this.#cloudLayers()) {
			for (const sprite of [map, ...(padding?.children ?? [])]) {
				if (!sprite || sprite.destroyed) continue;
				sprite.tint = tint;
				sprite.tileScale.set(scale);
			}
			if (map) map.alpha = alpha * strength;
			if (padding) padding.alpha = alpha * strength;
		}
		this.#driftSpeed = look.drifts ? (this.getSetting("cloudsDrift") / 100) * CLOUD_DRIFT * grid : 0;
		this.#placeClouds();
		if (this.#driftSpeed > 0) ticker?.add(this.#onCloudTick);
	}

	/** Lay the texture from the canvas's origin, clouds moved by their drift so far. */
	#placeClouds() {
		const drift = this.#look().drifts ? this.#cloudDrift : ORIGIN;
		for (const sprite of this.#cloudSprites()) sprite.tilePosition.set(drift.x - sprite.x, drift.y - sprite.y);
	}

	/** One frame's drift, kept within one repeat of the texture so the numbers stay small. */
	#driftClouds() {
		const clouds = this.clouds;
		if (!clouds || clouds.destroyed) return;
		const step = (this.#driftSpeed * canvas.app.ticker.deltaMS) / 1000;
		const repeat = CLOUD_SIDE * clouds.tileScale.x;
		this.#cloudDrift.x = (this.#cloudDrift.x + (DRIFT_WAY.x * step)) % repeat;
		this.#cloudDrift.y = (this.#cloudDrift.y + (DRIFT_WAY.y * step)) % repeat;
		this.#placeClouds();
	}

	/**
	 * Show a change to the viewed Scene's Fog Brush settings without drawing the canvas again, when it can be: the fog
	 * switched on or off, or only how it looks (its colours and opacities). Anything else (the picture, the Blurred
	 * Map, soft edges) needs the canvas drawn again. A draw stops every animation on the canvas and drops a drag or a
	 * ruler in progress, on every screen the change reaches.
	 * @param {string[]} keys   The settings changed (a deletion's "-=" left off)
	 * @returns {boolean}       Whether it was shown
	 */
	showSettingsChange(keys) {
		if (!this.fogColorLayer || this.fogColorLayer.destroyed) return false;
		if (!keys.every((key) => (key === "visible") || LOOK_KEYS.has(key))) return false;
		this.visible = this.getSetting("visible") ?? false;
		this.showFogAs();
		return true;
	}

	/**
	 * This level's saved history record (see history.js), and where it was read from when that is the
	 * pre-Levels record.
	 * @returns {{record: object|undefined, from?: string}}
	 */
	savedHistory() {
		return readHistory(canvas.scene, this.getHistoryKey());
	}

	/**
	 * This level's history batches in force, oldest first.
	 * @returns {{id: string, ops: object[]}[]}
	 */
	activeHistory() {
		return historyBatches(this.savedHistory().record);
	}

	/**
	 * Bring the mask up to date with a history record. When the record only grew since the mask was drawn, only
	 * its new batches are drawn (faded in when asked); otherwise (an Undo, a reset, another client's batch sorted
	 * in before one already drawn) the mask is drawn again from fog.
	 * @param {object} [options]
	 * @param {object} [options.record]   The record; this level's saved one by default
	 * @param {number} [options.fade]     Fade new batches in over this many ms
	 * @param {boolean} [options.full]    Draw the whole record again from fog
	 */
	renderHistory({ record = this.savedHistory().record, fade = 0, full = false } = {}) {
		if (!this.maskTexture) return;
		const batches = historyBatches(record);
		const ids = batches.map((b) => b.id);
		const drawn = this.#rendered;
		const follows = !full && (drawn.length <= ids.length) && drawn.every((id, i) => id === ids[i]);
		const ops = batches.slice(follows ? drawn.length : 0).flatMap((b) => b.ops);
		if (!follows) {
			this.#dropFades();
			this.setFill();
			this.drawOps(ops);
			// A stroke still being drawn stays on the mask until it is saved: on the Scene and Level it is drawn on,
			// not on the next one's mask when the canvas moves on before the save is done (or after a failed one)
			const stroke = this._strokeContext;
			if (!stroke || ((stroke.scene === canvas.scene) && (stroke.historyKey === this.getHistoryKey()))) {
				this.drawOps(this.historyBuffer);
			}
		} else if (ops.length) {
			if (fade > 0) this.fadeIn(ops, fade);
			else this.drawOps(ops);
		}
		this.#rendered = ids;
	}

	/**
	 * Draw brush operations into the mask, in order, a chunk per render pass.
	 * @param {object[]} ops
	 */
	drawOps(ops) {
		for (let i = 0; i < ops.length; i += REPLAY_CHUNK) {
			const brushes = new PIXI.Container();
			for (const op of ops.slice(i, i + REPLAY_CHUNK)) brushes.addChild(new BrushPreview(op));
			this.composite(brushes);
			brushes.destroy({ children: true });
		}
	}

	/**
	 * Hold the history lock while `write` runs, so no two history writes interleave, and release it however
	 * `write` ends. Each caller checks the lock is free first and decides what busy means for it.
	 * @param {() => Promise<*>} write
	 */
	async #holdLock(write) {
		this.lock = true;
		try {
			return await write();
		} finally {
			this.lock = false;
		}
	}

	/**
	 * Save what has been drawn since the last save as one undoable batch, to the Scene and level the operation
	 * began on. The Scene update draws it (again, to the same result) and tells every other client.
	 */
	async commitHistory() {
		// Nothing drawn since the last save, or a save in flight: nothing to do yet
		if ((this.historyBuffer.length === 0) || this.lock) return;
		await this.#holdLock(async () => {
			const count = this.historyBuffer.length;
			const context = this._strokeContext ?? this._getHistoryContext();
			await appendHistory(context.scene, context.historyKey, this.historyBuffer.slice(0, count));
			this.historyBuffer.splice(0, count);
			if (!this.historyBuffer.length) this._strokeContext = null;
		});
	}

	/** Save an API batch independently of the manual drawing buffer. */
	async commitHistoryBatch(events, { scene, historyKey }, isCurrent) {
		if (this.lock) throw new Error("Fog Brush history is busy.");
		await this.#holdLock(async () => {
			await appendHistory(scene, historyKey, events);
			// The Scene update has drawn it already, unless the canvas moved on meanwhile
			if (isCurrent()) this.renderHistory();
		});
	}

	/** Reset this level's fog: its history emptied, the whole Scene fogged again. */
	async resetMask() {
		if (this.lock) return;
		await this.#holdLock(async () => {
			const context = this._getHistoryContext();
			await replaceHistory(context.scene, context.historyKey);
			if (this._isHistoryContextCurrent(context)) this.renderHistory({ full: true });
		});
	}

	/** Reveal the whole Scene: a history of one batch, a box over it (and over the margin, if the tools reach it). */
	async blankMask() {
		if (this.lock) return;
		await this.#holdLock(async () => {
			const context = this._getHistoryContext();
			const { x, y, width, height } = this.reach();
			const box = { shape: this.BRUSH_TYPES.BOX, fill: 0x000000, x, y, width, height };
			await replaceHistory(context.scene, context.historyKey, [box]);
			// In full: a replaced record's batches are named by their place (e0), which an older one had too
			if (this._isHistoryContextCurrent(context)) this.renderHistory({ full: true });
		});
	}

	async _onUndoKey() {
		if (this.lock || this.historyBuffer.length || this.op) return false;
		return this.#holdLock(async () => {
			const context = this._getHistoryContext();
			const undone = await undoHistory(context.scene, context.historyKey);
			if (undone && this._isHistoryContextCurrent(context)) this.renderHistory();
			return true;
		});
	}

	/* -------------------------------------------- */
	/*  Shapes, sprites and PIXI objs               */
	/* -------------------------------------------- */

	/**
   * Gets a brush using the given parameters, renders it to mask and saves the event to history
   * @param data {Object}       A collection of brush parameters
   * @param save {Boolean}      If true, will add the operation to the history buffer
   */
	renderBrush(data, save = true) {
		const brush = new BrushPreview(data);
		this.composite(brush);
		brush.destroy();
		if (save) this.historyBuffer.push(data);
	}

	/**
   * Renders the given brush to the layer mask
   * @param data {Object}       PIXI Object to be used as brush
   */
	composite(brush) {
		if (!this.maskTexture) return;
		// Anything drawn straight onto the mask lands on what the fades end at
		this.finishFades();
		this.#renderInto(this.maskTexture, brush);
	}

	/* -------------------------------------------- */
	/*  Fading fog changes in                       */
	/* -------------------------------------------- */

	/**
	 * Fog changes fading in, oldest first: each is a texture holding only that change's brush operations
	 * (drawn opaque on transparent), when it began and how long it takes. #fadeBase is the mask as it was
	 * before the oldest. Every frame the mask is rebuilt as the base with each change laid over it at its own
	 * progress, so a pixel goes in a straight line from its old value to its new one, and when a change ends
	 * the mask holds exactly what drawing its operations at once would have made.
	 */
	#fades = [];

	#fadeBase = null;

	#onFadeTick = () => this.#fadeTick();

	#renderInto(texture, displayObject, clear = false) {
		const opt = { renderTexture: texture, clear, transform: null, skipUpdateTransform: false };
		canvas.app.renderer.render(displayObject, opt);
		// Every change to the mask comes through here: the Fog Picture's soft mask is drawn again before the next frame
		if (texture === this.maskTexture) this.#softDirty = true;
	}

	#drawTexture(target, texture, { alpha = 1, clear = false } = {}) {
		const sprite = new PIXI.Sprite(texture);
		sprite.alpha = alpha;
		this.#renderInto(target, sprite, clear);
		sprite.destroy();
	}

	/**
	 * Fade brush operations into the mask over `duration` ms, instead of drawing them at once.
	 * @param {object[]} ops       Brush operations, in order
	 * @param {number} duration    Milliseconds
	 */
	fadeIn(ops, duration) {
		if (!ops.length) return;
		if (this.#fades.length >= MAX_FADES) {
			this.#fades[0].start = -Infinity;
			this.#fadeTick();
		}
		// The mask's own size and resolution: getMaskTexture gives the same for the same canvas
		if (!this.#fades.length) {
			this.#fadeBase = MaskLayer.getMaskTexture();
			this.#drawTexture(this.#fadeBase, this.maskTexture, { clear: true });
			canvas.app.ticker.add(this.#onFadeTick);
		}
		const texture = MaskLayer.getMaskTexture();
		const brushes = new PIXI.Container();
		for (const op of ops) brushes.addChild(new BrushPreview(op));
		this.#renderInto(texture, brushes, true);
		brushes.destroy({ children: true });
		this.#fades.push({ texture, start: performance.now(), duration });
		this.#fadeTick();
	}

	/** End every fade now: the mask becomes what they fade to. */
	finishFades() {
		if (!this.#fades.length) return;
		for (const f of this.#fades) f.start = -Infinity;
		this.#fadeTick();
	}

	#fadeTick() {
		const now = performance.now();
		// Changes that have ended go into the base
		while (this.#fades.length && ((now - this.#fades[0].start) >= this.#fades[0].duration)) {
			const done = this.#fades.shift();
			this.#drawTexture(this.#fadeBase, done.texture);
			done.texture.destroy(true);
		}
		this.#drawTexture(this.maskTexture, this.#fadeBase, { clear: true });
		for (const f of this.#fades) {
			const alpha = Math.min(1, Math.max(0, (now - f.start) / f.duration));
			this.#drawTexture(this.maskTexture, f.texture, { alpha });
		}
		if (!this.#fades.length) this.#dropFades();
	}

	/** Forget every fade without drawing anything (the mask is being replaced). */
	#dropFades() {
		canvas.app.ticker.remove(this.#onFadeTick);
		for (const f of this.#fades) f.texture.destroy(true);
		this.#fades = [];
		this.#fadeBase?.destroy(true);
		this.#fadeBase = null;
	}

	/**
	 * The fog over the Scene's padding (the margin core adds around the map), drawn whatever the mask holds, for
	 * players and GMs alike: the map's edge never shows as a hard border against a bare margin. Core shades the padding
	 * and outlines the map just outside its edge; a reveal that runs past the map's edge (a brush, a box) would uncover
	 * both, which on a light fog reads as a grey line with a soft shadow. The saved history is left as it is. Its tint
	 * and opacity are the fog colour's at the fog's opacity, as this user sees the fog (showFogAs). It is the only fog
	 * over the margin: the colour stops at the map's edge. With Tools Reach the Margin ticked there is none: the fog's
	 * own parts (its colour, texture and stars) reach over the whole canvas, masked as over the map, so the fog can
	 * be removed there, one sprite each with no seam at the map's edge.
	 * @returns {PIXI.Graphics|null}
	 */
	#drawPaddingFog() {
		const bands = paddingBands(canvas.dimensions);
		if (!bands.length || this.getSetting("removableMargin")) return null;
		const fog = new PIXI.Graphics();
		fog.beginFill(0xffffff);
		for (const band of bands) fog.drawShape(band);
		fog.endFill();
		fog.zIndex = PADDING_FOG_Z;
		return fog;
	}

	/**
	 * The viewed Level's background image, blurred, to lie under the fog colour (the Blurred Map setting). It is
	 * blurred once, as the canvas draws (a Level change draws it again), into a small texture: a blurred picture needs
	 * few pixels, so the blur costs one pass over a fraction of the map, and every frame after draws one stretched
	 * sprite. Only the background: tiles, drawings and tokens stay out of it. The copy takes core's own background
	 * mesh as placed (its fit, offset, scale and rotation) and the Level's background colour around it.
	 *
	 * Cloud Fog and the Blurred Map are one or the other (Fog Configuration unticks one when the other is ticked):
	 * patchy clouds over a map players can make out read as stains, not fog, and the padding, with no map under it,
	 * stands out dark around a pale map. A Scene that asks for both anyway (saved so before, or by a macro) gets the
	 * clouds.
	 * @returns {PIXI.Sprite|null}   None when the setting is off, Cloud Fog is on, or the Level shows no background
	 *                               image
	 */
	#drawBlurredMap() {
		if (!this.getSetting("blurredMap") || this.getSetting("clouds")) return null;
		const background = canvas.primary.background;
		const source = background?.texture;
		if (!background?.visible || !source?.valid || (source === PIXI.Texture.EMPTY)) return null;
		// The blur reaches as far as the map's size says; the copy covers the map, and the margin too when the tools
		// reach it (the Level's colour there, blurred in at the map's edge, as under the margin)
		const map = canvas.dimensions.sceneRect;
		const r = this.reach();
		const reach = Math.max(1, (this.getSetting("blurredMapStrength") / 100) * BLURRED_MAP_REACH
			* Math.max(map.width, map.height));
		// Small enough that the reach is BLURRED_MAP_BLUR pixels of the texture; never larger than what it copies
		const scale = Math.min(1, BLURRED_MAP_BLUR / reach, BLURRED_MAP_SIDE / Math.max(r.width, r.height));
		const texture = PIXI.RenderTexture.create({
			width: Math.max(1, Math.ceil(r.width * scale)),
			height: Math.max(1, Math.ceil(r.height * scale))
		});

		const copy = new PIXI.Container();
		copy.scale.set(scale);
		copy.position.set(-r.x * scale, -r.y * scale);
		const ground = copy.addChild(new PIXI.Graphics());
		ground.beginFill(Number(canvas.level?.background?.color ?? 0));
		ground.drawRect(r.x, r.y, r.width, r.height);
		ground.endFill();
		const image = copy.addChild(new PIXI.Sprite(source));
		image.anchor.copyFrom(background.anchor);
		image.position.copyFrom(background.position);
		image.scale.copyFrom(background.scale);
		image.rotation = background.rotation;
		image.tint = background.tint;
		// The map's edge repeats outwards, so the copy does not fade to nothing at its borders
		const blur = edgeBlur(Math.min(BLURRED_MAP_BLUR, reach * scale));
		copy.filters = [blur];
		canvas.app.renderer.render(copy, { renderTexture: texture, clear: true });
		// The background's texture is core's: only the copy's own objects go
		copy.destroy({ children: true });
		blur.destroy();
		return this.#fogSprite(texture, r, BLURRED_MAP_Z, { soft: true });
	}

	/* -------------------------------------------- */
	/*  The soft edge of what stays sharp           */
	/* -------------------------------------------- */

	/**
	 * Soft Fog Edges for the Fog Picture, stone, earth and the stars. The colour's soft edge comes from blurring the
	 * colour's sprite, mask and all, which on a picture would blur the picture too, and smear stone's cracks, earth's
	 * pebbles and the stars. So they keep their own pixels and take their edge from a mask of their own: the fog's shape
	 * in white, softened by the colour's own filter, drawn into a texture the size of the screen. Drawn in screen space
	 * as the colour's blur is, the edge is as soft as the colour's at any zoom.
	 *
	 * It is drawn on the canvas's ticker just before each frame renders (after core's pans, which run at LOW + 1, and
	 * before the render at LOW): a texture cannot be drawn into from inside a frame's render. Only when the mask or
	 * the view changed since it was last drawn.
	 */
	#softMask = null;

	/** The soft mask's sprite: the mask of what stays sharp, at the screen's origin (it is in no container). */
	#softMaskSprite = null;

	/** What the soft mask is drawn from: the fog's shape in white, cut and softened as the colour is. */
	#softShape = null;

	/** The layer's transform and the screen's size when the soft mask was last drawn. */
	#softView = null;

	#softDirty = true;

	/** Where the layer's origin is on the screen (the point toGlobal writes into, kept to save making one a frame). */
	#origin = null;

	#onSoftTick = () => this._updateSoftMask();

	/**
	 * What takes its edge from the soft mask: the Fog Picture when there is one, stone or earth, and the stars.
	 * @returns {PIXI.Sprite[]}
	 */
	#sharpSprites() {
		const picture = this.fogImageOverlayLayer?.texture ? this.fogImageOverlayLayer : null;
		const texture = this.#look().soft ? null : this.clouds;
		return [picture, texture, this.stars].filter((sprite) => sprite && !sprite.destroyed);
	}

	/** Give the Fog Picture, stone or earth, and the stars a soft edge (see #softMask), from the next frame. */
	_softenEdges() {
		this.#softShape = new PIXI.Container();
		this.#softShape.addChild(this.#fogSprite(PIXI.Texture.WHITE, this.reach(), 0, { soft: true }));
		this.#softView = null;
		this.#softDirty = true;
		canvas.app.ticker.add(this.#onSoftTick, undefined, PIXI.UPDATE_PRIORITY.LOW + 0.5);
	}

	/**
	 * Draw the soft mask again if the mask or the view changed since it was last drawn. Until it is first drawn the
	 * sharp sprites keep the fog's own mask.
	 */
	_updateSoftMask() {
		const sharp = this.#sharpSprites();
		if (!this.#softShape || !this.visible || !sharp.some((sprite) => sprite.visible)) return;
		const { renderer, screen } = canvas.app;
		// The layer's place on the screen this frame: the canvas may have moved since it last rendered
		this.#origin ??= new PIXI.Point();
		this.toGlobal(ORIGIN, this.#origin);
		this.maskSprite.updateTransform();
		const m = this.worldTransform;
		const view = [m.a, m.b, m.c, m.d, m.tx, m.ty, screen.width, screen.height, renderer.resolution];
		if (!this.#softDirty && this.#softView?.every((v, i) => v === view[i])) return;
		const [width, height, resolution] = view.slice(6);
		const old = this.#softMask;
		if (!old || (old.width !== width) || (old.height !== height) || (old.resolution !== resolution)) {
			// A new sprite for a new texture: a sprite in no container never works out its bounds again
			this.#softMask = PIXI.RenderTexture.create({ width, height, resolution });
			const sprite = new PIXI.Sprite(this.#softMask);
			for (const masked of sharp) masked.mask = sprite;
			this.#softMaskSprite?.destroy();
			this.#softMaskSprite = sprite;
			old?.destroy(true);
		}
		this.#softShape.transform.setFromMatrix(m);
		renderer.render(this.#softShape, { renderTexture: this.#softMask, clear: true });
		this.#softView = view;
		this.#softDirty = false;
	}

	/** Stop drawing the soft mask and free it. */
	#dropSoftMask() {
		canvas.app.ticker.remove(this.#onSoftTick);
		this.#softShape?.destroy({ children: true });
		this.#softShape = null;
		for (const sprite of this.#sharpSprites()) if (sprite.mask === this.#softMaskSprite) sprite.mask = null;
		this.#softMaskSprite?.destroy();
		this.#softMaskSprite = null;
		this.#softMask?.destroy(true);
		this.#softMask = null;
		this.#softView = null;
	}

	/* -------------------------------------------- */
	/*  The map's edge beside the padding fog       */
	/* -------------------------------------------- */

	/** The screen pixels over the map, where the soft sprites' filters stop beside the padding fog (#fitSoftFrames). */
	#softFrame = null;

	#onFrameTick = () => this.#fitSoftFrames();

	/**
	 * With Soft Fog Edges on and the padding fog beside the map, each blurred sprite over the map (the colour, the
	 * Blurred Map, the clouds) is filtered over exactly the screen pixels whose centres lie on the map, as the padding
	 * fog beside it is drawn over those whose centres lie on the padding. PIXI rounds a filter's area outward to whole
	 * pixels, and the pixel it gains, filled from the one inside it (the edge clamp), lay under the padding fog too:
	 * see-through fog twice on a line along the map's edge. On the ticker before each frame, as the soft mask.
	 */
	#fitSoftFrames() {
		const soft = [this.blurredMap, this.fogColorLayer, this.clouds, this.clouds2]
			.filter((sprite) => sprite && !sprite.destroyed && sprite.filters?.length);
		if (!soft.length) return;
		const { renderer } = canvas.app;
		const { x, y, right, bottom } = canvas.dimensions.sceneRect;
		const from = this.toGlobal({ x, y });
		const to = this.toGlobal({ x: right, y: bottom });
		// A pixel's centre on an edge belongs to the pixels right of and below it, as WebGL draws the padding fog
		const res = renderer.resolution;
		const edge = (v) => Math.ceil((v * res) - 0.5) / res;
		this.#softFrame ??= new PIXI.Rectangle();
		this.#softFrame.x = edge(from.x);
		this.#softFrame.y = edge(from.y);
		this.#softFrame.width = edge(to.x) - this.#softFrame.x;
		this.#softFrame.height = edge(to.y) - this.#softFrame.y;
		for (const sprite of soft) sprite.filterArea = this.#softFrame;
	}

	/**
	 * A sprite stretched over `rect` at `z` in the layer, shown only where the mask holds fog.
	 * @param {PIXI.Texture|null} texture
	 * @param {{x: number, y: number, width: number, height: number}} rect
	 * @param {number} z
	 * @param {object} [options]
	 * @param {boolean} [options.soft]     Soft Fog Edges softens its edges at a reveal
	 * @param {boolean} [options.tiling]   The texture repeats over `rect` at its own size (a TilingSprite)
	 * @returns {PIXI.Sprite}
	 */
	#fogSprite(texture, { x, y, width, height }, z, { soft = false, tiling = false } = {}) {
		const sprite = tiling ? new PIXI.TilingSprite(texture, width, height) : new PIXI.Sprite(texture);
		sprite.position.set(x, y);
		sprite.width = width;
		sprite.height = height;
		sprite.zIndex = z;
		sprite.mask = this.maskSprite;
		if (soft && this.getSetting("blurEnable")) sprite.filters = [this.blur];
		return sprite;
	}

	async _tearDown(options) {
		this.#dropFades();
		this.#dropSoftMask();
		// The texture's and stars' textures are kept for the Scene's next draw (keptTexture); core destroys their sprites
		canvas.app.ticker.remove(this.#onCloudTick);
		canvas.app.ticker.remove(this.#onFrameTick);
		this.clouds = this.paddingClouds = this.clouds2 = this.paddingClouds2 = this.stars = this.paddingStars = null;
		this.surround = null;
		// Core's primary group destroys its children as it is torn down, which may be before or after this layer
		if (this.marginGround && !this.marginGround.destroyed) {
			this.marginGround.parent?.removeChild(this.marginGround);
			this.marginGround.destroy();
		}
		this.marginGround = null;
		const mapTexture = this.blurredMap?.texture;
		const video = game.video?.getVideoSource(this.fogImageOverlayLayer?.texture);
		if (video) game.video.stop(video);
		await super._tearDown(options);
		// Core destroys the layer's children but not their textures, and PIXI never garbage-collects a render
		// texture: without this, every canvas draw would leave a canvas-sized texture behind on the GPU.
		this.maskTexture?.destroy(true);
		this.maskTexture = null;
		this.maskSprite = null;
		mapTexture?.destroy(true);
		this.blurredMap = null;
		this.#rendered = [];
	}

	/**
	 * Fog everywhere on the mask: the whole canvas, margin and all, for every user. Over a margin the tools cannot
	 * reach, the mask is never shown (the padding fog is drawn whatever it holds).
	 */
	setFill() {
		const fill = new PIXI.Graphics();
		fill.beginFill(0xffffff);
		const { x, y, width, height } = canvas.dimensions.rect;
		fill.drawRect(x, y, width, height);
		fill.endFill();
		this.composite(fill);
		fill.destroy();
	}

	/**
   * Toggles visibility of primary layer
   */
	async toggle() {
		const v = canvas.scene.getFlag("fog-brush", "visible") ?? false;
		this.visible = !v;
		await canvas.scene.setFlag("fog-brush", "visible", !v);
		// Core's colour beyond the canvas again with the fog off, the fog's with it on (Match the Background)
		this.showBackground();
	}

	async _draw() {
		this._historyContextVersion += 1;
		this.#dropFades();
		this.#rendered = [];
		// Core's CanvasLayer#_draw would set this; this layer draws itself
		this.zIndex = this.getZIndex();
		// Check if masklayer is flagged visible
		this.visible = this.getSetting("visible") ?? false;

		// Soft Fog Edges' filter: soft where fog meets a reveal, solid to the map's edge and the window's
		this.blur = edgeBlur();

		this.maskTexture = MaskLayer.getMaskTexture();
		this.maskSprite = new PIXI.Sprite(this.maskTexture);

		// The fog's colour over the map, or the whole canvas when the tools reach the margin; showFogAs sets its tint and
		// opacity. Otherwise the padding fog covers the margin, for every user: a colour over it too would lay a
		// see-through fog there twice, denser than over the map
		this.fogColorLayer = this.#fogSprite(PIXI.Texture.WHITE, this.reach(), FOG_COLOR_Z, { soft: true });
		this.blurredMap = this.#drawBlurredMap();
		this.paddingFog = this.#drawPaddingFog();
		this.#drawClouds();
		this.#drawStars();
		this.surround = this.#drawSurround();
		// Core's primary group is drawn before this layer's interface group
		this.marginGround = this.#drawMarginGround();
		if (this.marginGround) canvas.primary.addChild(this.marginGround);
		// Only a padding fog beside the map needs the soft sprites' filters fitted to its edge
		if (this.paddingFog && this.getSetting("blurEnable")) {
			canvas.app.ticker.add(this.#onFrameTick, undefined, PIXI.UPDATE_PRIORITY.LOW + 0.5);
		}

		// Allow zIndex prop to function for items on this layer
		this.sortableChildren = true;

		// Render entire history stack
		this.renderHistory({ full: true });

		// The Fog Picture, stretched over the map: on top of the colour and the blurred map, so a see-through picture
		// lets them show through. Made after the history is drawn, so it never shows the map before the mask does.
		// Drawn sharp: Soft Fog Edges' filter would blur the whole picture, so with it on the picture's edge (and
		// stone's, earth's and the stars') is softened by a mask of its own instead (_softenEdges).
		const picturePath = this.fogPicturePath();
		const texture = picturePath ? foundry.canvas.getTexture(picturePath) : null;
		this.fogImageOverlayLayer = this.#fogSprite(texture, canvas.dimensions.sceneRect, FOG_PICTURE_Z);
		// No picture, nothing drawn: a masked sprite costs a pass over its area every frame, empty or not
		this.fogImageOverlayLayer.visible = Boolean(texture);
		const sharpTexture = this.clouds && !this.#look().soft;
		if ((texture || sharpTexture || this.stars) && this.getSetting("blurEnable")) this._softenEdges();
		// A video: core loads media paused and starts its own (a Level's background, a Tile) by hand; muted, looped
		const video = game.video.getVideoSource(texture);
		if (video) {
			game.video.play(video, { volume: 0 })
				?.catch?.((err) => console.warn("Fog Brush | the Fog Picture's video would not play:", err));
		}
		this.showFogAs();

		// What shows over the fog: Tiles marked so (each its own choice, so always asked), and the players' tokens
		// when the Scene says so, their drag ghosts and movement rulers drawn over it. Erasing must reach only this layer's fog, so on
		// a frame with anything to cut the layer draws into a texture of its own (render), as core's interface group
		// does for its tokens' cut-outs.
		// Under token vision core goes on drawing Tiles out of sight, under its darkness: their cut is kept to what
		// the user's tokens see (core's VisionMaskFilter, made each draw as core's Regions layer makes its own), so it
		// never shows that darkness through the fog. Core stops drawing tokens out of sight itself.
		const overFogSources = [{
			shapes: () => tileShapes(canvas.primary?.tiles?.values()),
			sight: foundry.canvas.rendering.filters.VisionMaskFilter.create()
		}];
		if (this.getSetting("playerTokensOverFog")) {
			overFogSources.push(
				{ shapes: () => playerTokenShapes(canvas.tokens?.placeables) },
				{ shapes: () => playerMovementShapes(canvas.tokens, canvas.interface?.grid), over: true }
			);
		}
		overFogSources.push(...this._toolsOverFog());
		this.overFog = new OverFog(...overFogSources);
		this.overFog.zIndex = OVER_FOG_Z;
		this.overFog.filterArea = canvas.app.screen;
		this.#ownTexture ??= new foundry.canvas.rendering.filters.VoidFilter();
		this.#ownTexture.enabled = false;
		this.filters = [this.#ownTexture];
		this.filterArea = canvas.app.screen;

		this.addChild(this.surround);
		if (this.blurredMap) this.addChild(this.blurredMap);
		this.addChild(this.fogImageOverlayLayer);
		this.addChild(this.fogColorLayer);
		for (const part of [this.clouds, this.clouds2, this.stars]) if (part) this.addChild(part);
		this.addChild(this.maskSprite);
		for (const part of [this.paddingFog, this.paddingClouds, this.paddingClouds2, this.paddingStars]) {
			if (part) this.addChild(part);
		}
		this.addChild(this.overFog);
	}

	/**
	 * What the layer's own tools show over the fog, as OverFog sources: none here.
	 * @returns {object[]}
	 */
	_toolsOverFog() {
		return [];
	}

	/**
	 * Before each frame: whether anything is cut out of the fog this time decides whether the layer draws into a
	 * texture of its own, so a Scene with nothing over the fog costs no more than before.
	 * @override
	 */
	render(renderer) {
		const cuts = this.overFog;
		const any = Boolean(this.visible && cuts && !cuts.destroyed && cuts.collect());
		if (this.#ownTexture) this.#ownTexture.enabled = any;
		super.render(renderer);
	}
}
