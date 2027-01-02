import { PATTERN_LOOKS, PATTERNS } from "./clouds.js";

/** The Textured Fog pattern's traits for the window's values (one it does not know is clouds, as the layer takes it). */
const lookOf = (values) => PATTERN_LOOKS[values.cloudsPattern] ?? PATTERN_LOOKS[PATTERNS[0]];

/**
 * What each setting in Fog Configuration needs before it does anything, from the values the window shows; the window
 * greys out a setting whose need is not met. "preset" is the Fog Texture section's Preset list. "padding" is the
 * Scene's own (its margin), given by a Scene's window only: the world's window, for every Scene, greys nothing for it.
 */
const NEEDS = Object.freeze({
	removableMargin: (values) => values.padding !== 0,
	blurredMapStrength: (values) => values.blurredMap,
	blurredMapDim: (values) => values.blurredMap,
	cloudsPattern: (values) => values.clouds,
	preset: (values) => values.clouds,
	cloudsColor: (values) => values.clouds,
	cloudsColor2: (values) => values.clouds && lookOf(values).second,
	cloudsStrength: (values) => values.clouds,
	cloudsSize: (values) => values.clouds,
	cloudsDrift: (values) => values.clouds && lookOf(values).drifts,
	fogImageOverlayFilePath: (values) => values.fogPicture,
	fogImageOverlayGMAlpha: (values) => values.fogPicture,
	fogImageOverlayPlayerAlpha: (values) => values.fogPicture
});

/** Every setting that can be greyed out. */
export const NEEDY_SETTINGS = Object.freeze(Object.keys(NEEDS));

/** The values the needs are read from: each section's switch, and the pattern. */
export const NEED_SOURCES = Object.freeze(["blurredMap", "clouds", "fogPicture", "cloudsPattern"]);

/**
 * The settings that do nothing with these values.
 * @param {object} values   The window's values of NEED_SOURCES
 * @returns {string[]}      In NEEDY_SETTINGS' order
 */
export function unusedSettings(values) {
	return NEEDY_SETTINGS.filter((key) => !NEEDS[key](values));
}
