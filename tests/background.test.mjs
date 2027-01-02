import assert from "node:assert/strict";
import { test } from "node:test";

import { averageColor, luminance, multiply } from "../src/module/background.js";

/** One layer drawn over a colour, channel by channel. */
const over = (ground, { color, alpha }) => {
	const channel = (shift) => Math.round((((ground >> shift) & 0xff) * (1 - alpha))
		+ (((color >> shift) & 0xff) * alpha));
	return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};

test("layers over a solid first one: plain compositing", () => {
	const layers = [{ color: 0x000000, alpha: 1 }, { color: 0xffffff, alpha: 0.25 }];
	assert.equal(averageColor(layers), over(0x000000, layers[1]));
	assert.equal(averageColor([{ color: 0x123456, alpha: 1 }]), 0x123456);
});

test("a lone see-through layer is its own colour, whatever its alpha", () => {
	for (const alpha of [0.05, 0.4, 0.6, 1]) assert.equal(averageColor([{ color: 0x6a7078, alpha }]), 0x6a7078);
});

test("the colour stays itself with the layers drawn over it: see-through fog and a texture", () => {
	const layers = [
		{ color: 0x2e170f, alpha: 0.6 }, { color: 0x86482f, alpha: 0.6 * 0.45 }, { color: 0xb8682a, alpha: 0.2 }
	];
	const ground = averageColor(layers);
	const drawn = layers.reduce(over, ground);
	for (const shift of [16, 8, 0]) assert.ok(Math.abs(((drawn >> shift) & 0xff) - ((ground >> shift) & 0xff)) <= 1);
});

test("nothing showing: no colour", () => {
	assert.equal(averageColor([]), null);
	assert.equal(averageColor([{ color: 0xffffff, alpha: 0 }]), null);
});

test("luminance: black 0, white 1, green lighter than blue", () => {
	assert.equal(luminance(0x000000), 0);
	assert.ok(Math.abs(luminance(0xffffff) - 1) < 1e-9);
	assert.ok(luminance(0x00ff00) > luminance(0x0000ff));
});

test("multiply: channel by channel, white leaving a colour as it is and black making black", () => {
	assert.equal(multiply(0x402010, 0xffffff), 0x402010);
	assert.equal(multiply(0x402010, 0x000000), 0x000000);
	assert.equal(multiply(0xffffff, 0x336699), 0x336699);
	assert.equal(multiply(0x808080, 0x804020), 0x402010);
	assert.equal(multiply(0xff0000, 0x00ff00), 0x000000, "each channel on its own");
});
