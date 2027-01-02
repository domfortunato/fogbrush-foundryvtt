import FogBrushConfig from "./apps/FogBrushConfig.js";
import FogBrushToolbar from "./apps/FogBrushToolbar.js";
import FogBrushLayer from "./layers/FogBrushLayer.js";
import { addTileOverFogBox } from "./layers/OverFog.js";
import { createAPI } from "./api.js";
import { controlToken, migrateSettings, registerSettings } from "./settings.js";

Hooks.once("init", async () => {
	registerSettings();
	game.modules.get("fog-brush").api = createAPI();
	CONFIG.Canvas.layers.fogBrush = { group: "interface", layerClass: FogBrushLayer };

	const isActiveControl = () => ui.controls.control?.name === "fogBrush";
	const { SHIFT } = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS;
	game.keybindings.register("fog-brush", "swap", {
		name: "FOGBRUSH.KEYBINDINGS.swap.name",
		hint: "FOGBRUSH.KEYBINDINGS.swap.hint",
		editable: [
			{
				key: "KeyS",
				modifiers: ["Control"]
			}
		],
		onDown: () => {
			// No Scene viewed, or the canvas switched off: there is no layer to swap to
			if (!canvas.ready || !canvas.fogBrush) return false;
			const layer = isActiveControl() ? "tokens" : "fogBrush";
			canvas[layer].activate();
			return true;
		},
		restricted: true,
		precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY
	});
	game.keybindings.register("fog-brush", "opacity", {
		name: "FOGBRUSH.KEYBINDINGS.opacity.name",
		hint: "FOGBRUSH.KEYBINDINGS.opacity.hint",
		uneditable: [],
		editable: [
			{
				key: "KeyT"
			}
		],
		onDown: () => {
			if (isActiveControl()) {
				canvas.fogBrush.toggleEraser(canvas.fogBrush.brushOpacityPercent === 100);
				return true;
			}
		},
		restricted: true,
	});
	// [ and ]: the brush 20% smaller or 25% larger, in steps of 10 px from 10 to 500; with Shift, straight to the end.
	for (const [action, key, grow] of [["brushReduce", "BracketLeft", false], ["brushIncrease", "BracketRight", true]]) {
		game.keybindings.register("fog-brush", action, {
			name: `FOGBRUSH.KEYBINDINGS.${action}.name`,
			hint: `FOGBRUSH.KEYBINDINGS.${action}.hint`,
			editable: [{ key }],
			onDown: (context) => {
				if (!isActiveControl() || (canvas.fogBrush.activeTool !== "brush")) return;
				const current = Number(canvas.fogBrush.brushSize);
				const size = context.isShift ? (grow ? 500 : 10) : current * (grow ? 1.25 : 0.8);
				const brushSize = grow ? Math.min(size, 500).toNearest(10, "ceil") : Math.max(size, 10).toNearest(10, "floor");
				canvas.fogBrush.setBrushSize(brushSize);
				return true;
			},
			reservedModifiers: [SHIFT],
			repeat: true,
			restricted: true,
		});
	}
	// Shift held: shown in the keybinding list only, read by the tools as the pointer moves.
	for (const action of ["forceShape", "passThroughDoors"]) {
		game.keybindings.register("fog-brush", action, {
			name: `FOGBRUSH.KEYBINDINGS.${action}.name`,
			hint: `FOGBRUSH.KEYBINDINGS.${action}.hint`,
			uneditable: [{ key: "Shift" }],
			repeat: true,
			restricted: true,
			precedence: CONST.KEYBINDING_PRECEDENCE.DEFERRED
		});
	}
});

Hooks.on("controlToken", controlToken);
// The floating toolbar follows core's toolbar: each time it renders (a control changed, a canvas draw), and each time
// it changes a tool or toggle, which it does without rendering when the tool's own switch does not ask for it.
Hooks.on("renderSceneControls", () => FogBrushToolbar.sync());
Hooks.on("activateSceneControls", () => FogBrushToolbar.sync());
// Floating Toolbar shows in Configure Settings for GMs only (players have no Fog Brush tools); the user is known
// from setup, not at init, where the setting is registered.
Hooks.once("setup", () => {
	game.settings.settings.get("fog-brush.floatingToolbar").config = game.user.isGM;
});
// A failed write (the server refusing it) is tried again at the next load: migrateSettings writes its marks last
Hooks.once("ready", () => migrateSettings()
	.catch((err) => console.error("Fog Brush | bringing the settings up to date failed:", err)));
Hooks.on("renderTileConfig", addTileOverFogBox);
Hooks.on("updateScene", (scene, changed) => FogBrushConfig.followScene(scene, changed));

// preCreate runs only on the client creating the Scene, so the flag goes in with the creation itself.
// (createScene runs on every connected client, and a player's setFlag there is refused by the server.)
// A Scene that comes with the fog already on or off (a duplicate, an import) keeps it as it is.
Hooks.on("preCreateScene", (doc) => {
	if (game.settings.get("fog-brush", "autoEnableSceneFog") && (doc.flags["fog-brush"]?.visible === undefined)) {
		doc.updateSource({ "flags.fog-brush.visible": true });
	}
});

// A deleted Level's fog goes with it: nothing draws a Level the Scene no longer has, and every client loads every
// Scene's flags. The GM who deleted it removes it.
Hooks.on("deleteLevel", (level, _options, userId) => {
	const scene = level.parent;
	if ((userId !== game.user.id) || (scene?.getFlag("fog-brush", `levelHistory.${level.id}`) === undefined)) return;
	scene.update({ flags: { "fog-brush": { levelHistory: { [level.id]: _del } } } })
		.catch((err) => console.error("Fog Brush | removing a deleted Level's fog failed:", err));
});

// A door opening reveals the room on each side of it, when the world asks for it. The active GM's client does it,
// whoever opened the door, and only on the Scene that client is viewing: the rooms are worked out from the
// canvas's walls, as the Room Tool does (open doors bound them). Nothing happens while the Scene's fog is off.
Hooks.on("updateWall", (wall, changed) => {
	if (changed.ds !== CONST.WALL_DOOR_STATES.OPEN) return;
	if (!game.settings.get("fog-brush", "revealOnDoorOpen")) return;
	if (!game.users.activeGM?.isSelf || !canvas.ready || wall.parent !== canvas.scene) return;
	revealDoor(wall);
});

/** How long a door's reveal waits for the GM to finish drawing, and how often it looks. */
const DOOR_RETRY_MS = 250;
const DOOR_RETRY_LIMIT = 240;

/**
 * Reveal the rooms either side of an open door. While the GM's fog layer is busy (a stroke or shape being drawn,
 * a save in flight) the API skips the request, so this tries again until it is idle, for up to a minute, as long
 * as the door is still open and its Scene still viewed.
 * @param {WallDocument} wall
 * @param {number} [attempt]
 */
async function revealDoor(wall, attempt = 0) {
	if ((wall.ds !== CONST.WALL_DOOR_STATES.OPEN) || !game.users.activeGM?.isSelf) return;
	if (!canvas.ready || (wall.parent !== canvas.scene)) return;
	try {
		const result = await game.modules.get("fog-brush").api.revealDoorSides({ wall });
		if ((result?.status === "skipped") && (result.reason === "busy") && (attempt < DOOR_RETRY_LIMIT)) {
			setTimeout(() => revealDoor(wall, attempt + 1), DOOR_RETRY_MS);
		}
	} catch(err) {
		// A door on another Level, or a canvas between Levels, is not this client's to reveal.
		if (!["INVALID_WALL", "NOT_READY"].includes(err?.code)) console.error("Fog Brush | revealing a door's rooms failed:", err);
	}
}

// Match the Background: beyond the canvas, the fog's colour in place of the one core has just set there
Hooks.on("initializeCanvasEnvironment", () => canvas.fogBrush?.showBackground());

Hooks.on("canvasInit", () => {
	const layer = canvas.fogBrush;
	const overlayFile = layer?.fogPicturePath() ?? "";
	if (overlayFile) {
		canvas.loadTexturesOptions.additionalSources.push(overlayFile);
	}
});
