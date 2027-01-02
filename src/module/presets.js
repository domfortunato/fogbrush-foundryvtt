import { averageColor, luminance } from "./background.js";
import { PATTERN_COVER, PATTERN_LOOKS, PATTERNS } from "./clouds.js";

/**
 * Looks for the Fog Texture section's Preset list, each for a pattern (clouds when none is named): a fog colour (the
 * GM's and the players' alike), the texture's colour and a second colour or none (Space only), that go well together
 * in that pattern. The list offers the chosen pattern's looks; choosing one fills in its colours in Fog
 * Configuration; Save keeps them. Each name is FOGBRUSH.cloudsPresets.<id> in the language file.
 */
export const CLOUD_PRESETS = Object.freeze([
	{ id: "nightSmoke", fog: "#0c0e16", clouds: "#343a4a" },
	{ id: "storm", fog: "#10151f", clouds: "#46576f" },
	{ id: "grayMist", fog: "#6a7078", clouds: "#c3c8cf" },
	{ id: "dust", fog: "#2b2219", clouds: "#85704f" },
	{ id: "miasma", fog: "#121a12", clouds: "#4a5a3a" },
	{ id: "ash", fog: "#1c1a19", clouds: "#6b6560" },
	{ id: "violetNebula", pattern: "space", fog: "#05060c", clouds: "#6a3f96", clouds2: "#18505a" },
	{ id: "crimsonNebula", pattern: "space", fog: "#0c0406", clouds: "#8c2a35", clouds2: "#b8682a" },
	{ id: "goldenNebula", pattern: "space", fog: "#0a0704", clouds: "#8a6a2e", clouds2: "#3a2a5e" },
	{ id: "deepSpace", pattern: "space", fog: "#020205", clouds: "#1a1d2c", clouds2: "#0f2230" },
	{ id: "granite", pattern: "stone", fog: "#1c1c1f", clouds: "#6b6a66" },
	{ id: "slate", pattern: "stone", fog: "#121619", clouds: "#46505a" },
	{ id: "sandstone", pattern: "stone", fog: "#2a1d12", clouds: "#8a6a45" },
	{ id: "basalt", pattern: "stone", fog: "#0c0c0e", clouds: "#3a3a40" },
	{ id: "obsidian", pattern: "stone", fog: "#050506", clouds: "#222227" },
	{ id: "loam", pattern: "earth", fog: "#1a120b", clouds: "#5e4128" },
	{ id: "clay", pattern: "earth", fog: "#2e170f", clouds: "#86482f" },
	{ id: "peat", pattern: "earth", fog: "#060403", clouds: "#2a1d13" }
].map(Object.freeze));

/**
 * The looks for a pattern, in the list's order.
 * @param {string} [pattern]   Clouds when none is given
 * @returns {object[]}
 */
export function presetsFor(pattern) {
	return CLOUD_PRESETS.filter((p) => (p.pattern ?? "clouds") === (pattern || "clouds"));
}

/** The keys that make a look, in presetFor's order: the colours it fills in, and the pattern it is for. */
export const PRESET_KEYS = Object.freeze([
	"gmColorTint", "playerColorTint", "cloudsColor", "cloudsColor2", "cloudsPattern"
]);

/**
 * The preset these settings make, or none. The second colour counts only for a pattern that draws one (Space): one
 * kept from a Space look under another pattern (greyed out there, so never saved over) changes nothing the fog shows.
 * @param {string} gm         The GM's fog colour, as CSS
 * @param {string} player     The players' fog colour, as CSS
 * @param {string} clouds     The texture's colour, as CSS
 * @param {string} [clouds2]  The second colour, as CSS; blank for none
 * @param {string} [pattern]  The pattern; clouds when none is given
 * @returns {string}          The preset's id, or "" for one's own
 */
export function presetFor(gm, player, clouds, clouds2, pattern) {
	const css = (colour) => String(colour ?? "").toLowerCase();
	const named = pattern || PATTERNS[0];
	const second = PATTERN_LOOKS[named]?.second ? css(clouds2) : "";
	const same = (p) => (css(gm) === p.fog) && (css(player) === p.fog) && (css(clouds) === p.clouds)
		&& (second === (p.clouds2 ?? "")) && (named === (p.pattern ?? PATTERNS[0]));
	return CLOUD_PRESETS.find(same)?.id ?? "";
}

/**
 * The colour a look makes on the whole, at full opacity and Strength: its fog colour, its pattern's colour over it as
 * much as the pattern's texture covers, Space's second colour the same way over that, and Space's stars.
 * @param {object} look   One of CLOUD_PRESETS
 * @returns {number}      0xRRGGBB
 */
export function lookColor({ fog, clouds, clouds2, pattern }) {
	const traits = PATTERN_LOOKS[pattern ?? PATTERNS[0]];
	const cover = PATTERN_COVER[traits.texture];
	const hex = (css) => Number.parseInt(css.slice(1), 16);
	const layers = [{ color: hex(fog), alpha: 1 }, { color: hex(clouds), alpha: cover }];
	if (traits.second && clouds2) layers.push({ color: hex(clouds2), alpha: cover });
	if (traits.stars) layers.push({ color: 0xffffff, alpha: PATTERN_COVER.stars });
	return averageColor(layers);
}

/**
 * The lightest of a pattern's looks, which the Preset list starts on when the pattern is chosen.
 * @param {string} [pattern]   Clouds when none is given
 * @returns {object}           One of CLOUD_PRESETS
 */
export function lightestLook(pattern) {
	const looks = presetsFor(pattern);
	const light = (look) => luminance(lookColor(look));
	return looks.reduce((best, look) => (light(look) > light(best) ? look : best), looks[0]);
}
