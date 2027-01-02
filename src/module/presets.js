/**
 * Looks for the Fog Texture section's Preset list: a pattern (clouds when none is named), a fog colour (the GM's and
 * the players' alike), the texture's colour and a second colour or none (clouds only), that go well together.
 * Choosing one fills those in in Fog Configuration (and Space switches Stars on); Save keeps them. Each name is
 * FOGBRUSH.cloudsPresets.<id> in the language file.
 */
export const CLOUD_PRESETS = Object.freeze([
	{ id: "nightSmoke", fog: "#0c0e16", clouds: "#343a4a" },
	{ id: "storm", fog: "#10151f", clouds: "#46576f" },
	{ id: "grayMist", fog: "#6a7078", clouds: "#c3c8cf" },
	{ id: "dust", fog: "#2b2219", clouds: "#85704f" },
	{ id: "miasma", fog: "#121a12", clouds: "#4a5a3a" },
	{ id: "ash", fog: "#1c1a19", clouds: "#6b6560" },
	{ id: "space", fog: "#05060c", clouds: "#6a3f96", clouds2: "#18505a", stars: true },
	{ id: "granite", pattern: "stone", fog: "#1c1c1f", clouds: "#6b6a66" },
	{ id: "slate", pattern: "stone", fog: "#121619", clouds: "#46505a" },
	{ id: "sandstone", pattern: "stone", fog: "#2a1d12", clouds: "#8a6a45" },
	{ id: "basalt", pattern: "stone", fog: "#0c0c0e", clouds: "#3a3a40" },
	{ id: "loam", pattern: "earth", fog: "#1a120b", clouds: "#5e4128" },
	{ id: "clay", pattern: "earth", fog: "#2e170f", clouds: "#86482f" }
].map(Object.freeze));

/** The keys a preset fills in, in presetFor's order. */
export const PRESET_KEYS = Object.freeze([
	"gmColorTint", "playerColorTint", "cloudsColor", "cloudsColor2", "cloudsPattern"
]);

/**
 * The preset these settings make, or none.
 * @param {string} gm         The GM's fog colour, as CSS
 * @param {string} player     The players' fog colour, as CSS
 * @param {string} clouds     The texture's colour, as CSS
 * @param {string} [clouds2]  The second colour, as CSS; blank for none
 * @param {string} [pattern]  The pattern; clouds when none is given
 * @returns {string}          The preset's id, or "" for one's own
 */
export function presetFor(gm, player, clouds, clouds2, pattern) {
	const css = (colour) => String(colour ?? "").toLowerCase();
	const same = (p) => (css(gm) === p.fog) && (css(player) === p.fog) && (css(clouds) === p.clouds)
		&& (css(clouds2) === (p.clouds2 ?? "")) && ((pattern || "clouds") === (p.pattern ?? "clouds"));
	return CLOUD_PRESETS.find(same)?.id ?? "";
}
