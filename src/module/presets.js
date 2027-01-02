/**
 * Looks for the Clouds section's Preset list: a fog colour (the GM's and the players' alike) and a cloud colour that
 * go well together. Choosing one only fills in the three colours in Fog Configuration; Save keeps them. Each name is
 * FOGBRUSH.cloudsPresets.<id> in the language file.
 */
export const CLOUD_PRESETS = Object.freeze([
	{ id: "nightSmoke", fog: "#0c0e16", clouds: "#343a4a" },
	{ id: "storm", fog: "#10151f", clouds: "#46576f" },
	{ id: "grayMist", fog: "#6a7078", clouds: "#c3c8cf" },
	{ id: "dust", fog: "#2b2219", clouds: "#85704f" },
	{ id: "miasma", fog: "#121a12", clouds: "#4a5a3a" },
	{ id: "ash", fog: "#1c1a19", clouds: "#6b6560" }
].map(Object.freeze));

/** The keys a preset fills in. */
export const PRESET_KEYS = Object.freeze(["gmColorTint", "playerColorTint", "cloudsColor"]);

/**
 * The preset these colours make, or none.
 * @param {string} gm       The GM's fog colour, as CSS
 * @param {string} player   The players' fog colour, as CSS
 * @param {string} clouds   The cloud colour, as CSS
 * @returns {string}        The preset's id, or "" for colours of one's own
 */
export function presetFor(gm, player, clouds) {
	const css = (colour) => String(colour ?? "").toLowerCase();
	const same = (p) => (css(gm) === p.fog) && (css(player) === p.fog) && (css(clouds) === p.clouds);
	return CLOUD_PRESETS.find(same)?.id ?? "";
}
