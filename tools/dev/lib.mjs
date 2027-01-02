// Helpers for the browser probes in tools/dev (e2e-*.mjs): each is a `dev:<name>` script in
// package.json, run against a Foundry world with this module enabled:
//
//   FOUNDRY_URL=http://<host>:<port> npm run dev:setup
//
// A probe prints one line per check and a summary line last, and exits 0 only when everything passed:
//
//   "  ok    <what>"  a check that passed     "  FAIL  <what>"  a check that failed
//   "PASS 7/7 checks on <url>" or "FAIL 6/7 checks on <url>"
//
// A probe that hangs is stopped by its watchdog, which says "exceeded <n>ms: treating as a hang".
// MB_TIME_SCALE (a number, default 1) stretches every wait and the watchdog, for slow machines.
// MB_SHOTS is where screenshots of a failure go (default tools/dev/out).
//
// The rules every probe keeps:
// - It never activates a Scene. It makes its own, named with PROBE_TAG, views it, draws only while
//   that Scene is on the canvas (onProbeScene), and deletes it from a cleanup.
// - It leaves the world as it found it: whatever it makes carries PROBE_TAG in its name, so `sweep`
//   removes what a probe that died left behind.
//
// How Fog Brush keeps its fog, which the helpers below read:
// - A Scene's fog is a history of brush operations in its flags (flags["fog-brush"].levelHistory.<levelId>, or
//   flags["fog-brush"].history on a canvas with no Level). Each event (a stroke, a shape, an API reveal) is one
//   batch of operations under its own key in `batches`; Undo deletes the newest. Saves older than that keep
//   theirs in an `events` array, with a `pointer` counting those in force. canvas.fogBrush.activeHistory()
//   reads both, oldest first: the helpers below count and read events through it.
// - The layer replays that history into a mask texture the size of the canvas. White is fog, black is
//   revealed; the fog colour sprite is masked by it. maskAt reads the mask's red channel at canvas points.

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import zlib from "node:zlib";

export const FOUNDRY_URL = (process.env.FOUNDRY_URL ?? "").replace(/\/$/, "");
if (!FOUNDRY_URL) {
	console.error("FOUNDRY_URL is required: the Foundry server to probe, e.g. FOUNDRY_URL=http://<host>:30000");
	process.exit(2);
}
export const MODULE_ID = "fog-brush";
/** Foundry's minimum supported resolution; below it, it logs a console error. */
export const VIEWPORT = { width: 1600, height: 1000 };
export const TIME_SCALE = Math.max(1, Number(process.env.MB_TIME_SCALE) || 1);
export const SHOTS = process.env.MB_SHOTS ?? path.resolve("tools/dev/out");
/**
 * How the probes start Chromium. Playwright's default headless shell draws WebGL in software (SwiftShader), which
 * on a workstation is slow enough to fail timed checks. MB_GPU=1, on Windows: Chromium's new headless mode, drawing
 * on the machine's GPU through ANGLE's Direct3D 11. Unset, the default, as the farm runs.
 */
export const GPU = process.env.MB_GPU === "1";
export const LAUNCH = GPU
	? { channel: "chromium", args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"] }
	: {};
/** In the name of everything a probe creates. */
export const PROBE_TAG = "[fog-brush-probe]";
/** The temporary player most probes make (gmAndPlayer). */
export const PLAYER = `${PROBE_TAG} Player`;
/** The mask's red channel: 255 where there is fog, 0 where it is revealed. */
export const FOG = 255;
export const CLEAR = 0;

export const scaled = (ms) => Math.round(ms * TIME_SCALE);

/**
 * Whether two numbers, or two colours ([r, g, b]) channel by channel, are within `tol` of each other (by default
 * 0.01, for opacities).
 */
export const near = (a, b, tol = 0.01) => (Array.isArray(a)
	? Array.isArray(b) && (a.length === b.length) && a.every((x, i) => Math.abs(x - b[i]) <= tol)
	: Math.abs(a - b) <= tol);

/** The WebGL renderer a browser draws with, read on a blank page (SwiftShader means software). */
async function webglRenderer(browser) {
	const page = await browser.newPage();
	try {
		return await page.evaluate(() => {
			const gl = document.createElement("canvas").getContext("webgl2");
			const ext = gl?.getExtension("WEBGL_debug_renderer_info");
			return gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : "no WebGL2";
		});
	} finally {
		await page.close();
	}
}

/**
 * One probe's checks and summary line.
 *
 *   const p = probe("dev:setup")
 *   p.check(cond, "what was expected", "what was seen instead")
 *   await p.finish()   // runs the cleanups, prints the summary, closes the browser, exits
 */
export function probe(label, { watchdogMs = 300000 } = {}) {
	let passed = 0;
	let total = 0;
	const errors = [];
	let browser = null;
	const pages = [];
	const cleanups = [];

	const check = (cond, what, seen) => {
		total++;
		if (cond) {
			passed++;
			console.log(`  ok    ${what}`);
		} else {
			const saw = seen === undefined ? "" : ` (saw: ${typeof seen === "string" ? seen : JSON.stringify(seen)})`;
			console.log(`  FAIL  ${what}${saw}`);
		}
		return Boolean(cond);
	};

	const summary = () => {
		const good = passed === total && total > 0;
		console.log(`\n${good ? "PASS" : "FAIL"} ${passed}/${total} checks on ${FOUNDRY_URL} (${label})`);
		return good;
	};

	async function runCleanups() {
		while (cleanups.length) {
			const fn = cleanups.pop();
			try {
				await fn();
			} catch(err) {
				console.log(`  note  cleanup: ${String(err?.message ?? err).split("\n")[0]}`);
			}
		}
	}

	// A hang is the worst failure: it costs the run its time and says nothing. Undo what can be undone,
	// close the browser (a parked GM session would disturb the next probe) and exit with what was seen.
	const ms = scaled(watchdogMs);
	const timer = setTimeout(async () => {
		console.log(`  FAIL  ${label} exceeded ${ms}ms: treating as a hang`);
		total++;
		await Promise.race([runCleanups(), sleep(5000)]).catch(() => {});
		await Promise.race([browser?.close(), sleep(2000)]).catch(() => {});
		summary();
		process.exit(1);
	}, ms);
	timer.unref();

	async function newPage(pageErrors = errors, contextOptions = {}) {
		if (!browser) {
			browser = await chromium.launch(LAUNCH);
			if (GPU) console.log(`  note  MB_GPU: WebGL on ${await webglRenderer(browser)}`);
		}
		const page = await (await browser.newContext({ viewport: VIEWPORT, ...contextOptions })).newPage();
		await page.addInitScript(armCompatibility, `/modules/${MODULE_ID}/`);
		watchPage(page, pageErrors);
		pages.push(page);
		return page;
	}

	return {
		check,
		/** Something to undo however the probe ends; run last-registered first. */
		cleanup: (fn) => cleanups.push(fn),
		/**
		 * A browser page joined to the world as the Gamemaster, watched for errors. `context` goes to the
		 * page's browser context: { hasTouch: true } is a touch screen, the way Chrome on Android runs.
		 */
		async gmPage({ context } = {}) {
			const page = await newPage(errors, context);
			await joinAs(page);
			return page;
		},
		/**
		 * Another page, in its own browser context (its own session), joined as the named user. Its console
		 * errors go to `errorsOut` when given (a probe that checks them itself), else to the probe's own list.
		 */
		async pageAs(name, { errorsOut } = {}) {
			const page = await newPage(errorsOut ?? errors);
			await joinAs(page, name);
			// Log this user out before anything deletes it. A probe's temporary user is deleted by a cleanup
			// registered before this page opened, and cleanups run last-first, so this runs ahead of it: close
			// the page, then wait until another page sees the user go inactive. Foundry 14.371's server keeps a
			// user deleted while connected in its active-user list until it restarts, and every /join after that
			// throws (seen 2026-11-27 in another module's probes).
			cleanups.push(async () => {
				await page.context().close().catch(() => {});
				const other = pages.find((pg) => pg !== page && !pg.isClosed());
				if (!other) return;
				const gone = await until(other, (n) => game.users.getName(n)?.active !== true, name).catch(() => true);
				if (!gone) console.log(`  note  cleanup: ${name} still shows as active after its page closed`);
			});
			return page;
		},
		/**
		 * Users made for this probe by the GM's page, deleted however it ends; returns their ids. Make them before
		 * opening a page as one: pageAs's logout cleanup is then registered after this delete, so it runs first.
		 * @param {Page} gm
		 * @param {{name: string, role: number}[]} users
		 */
		async tempUsers(gm, users) {
			const ids = await gm.evaluate(async (data) => {
				return (await foundry.documents.User.create(data)).map((u) => u.id);
			}, users);
			cleanups.push(() => gm.evaluate(async (names) => {
				for (const n of names) await game.users.getName(n)?.delete();
			}, users.map((u) => u.name)));
			return ids;
		},
		/**
		 * How most probes begin: the Gamemaster's page, the world swept of what a probe that died left behind, a
		 * temporary player (`name`, PLAYER by default) and any `more` users made, and a page as the player.
		 * @returns {Promise<{gm: Page, pl: Page, playerId: string, ids: string[]}>}   ids: every user made, in order
		 */
		async gmAndPlayer({ name = PLAYER, more = [], errorsOut } = {}) {
			const gm = await this.gmPage();
			await sweep(gm);
			const ids = await this.tempUsers(gm, [{ name, role: 1 }, ...more]);
			const pl = await this.pageAs(name, { errorsOut });
			return { gm, pl, playerId: ids[0], ids };
		},
		/**
		 * Actors made for this probe, deleted however it ends, each with a token on the viewed Scene at a fraction
		 * of the Scene's rectangle; returns the tokens' ids, in order.
		 * @param {Page} gm
		 * @param {{name: string, fx: number, fy: number, owner?: string, img?: string, token?: object}[]} list
		 *   owner: a user id made the actor's owner; img: the actor's and the token's image; token: more token data
		 */
		async actorTokens(gm, list) {
			cleanups.push(() => gm.evaluate(async (names) => {
				for (const n of names) await game.actors.getName(n)?.delete();
			}, list.map((a) => a.name)));
			return gm.evaluate(async (list) => {
				const type = game.documentTypes.Actor.find((t) => t !== CONST.BASE_DOCUMENT_TYPE);
				const r = canvas.dimensions.sceneRect;
				const actors = await foundry.documents.Actor.create(list.map(({ name, owner, img }) => ({
					name, type, ...(img ? { img } : {}),
					...(owner ? { ownership: { [owner]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER } } : {})
				})));
				// Paired by name and actor, never by place: the answer's order is the server's
				const actorId = (name) => actors.find((a) => a.name === name).id;
				const tokens = await canvas.scene.createEmbeddedDocuments("Token", list.map(({ name, fx, fy, img, token }) => ({
					actorId: actorId(name), name, x: r.x + (r.width * fx), y: r.y + (r.height * fy),
					...(img ? { texture: { src: img } } : {}), ...token
				})));
				return list.map(({ name }) => tokens.find((t) => t.actorId === actorId(name)).id);
			}, list);
		},
		/** A screenshot into SHOTS, named for the probe; never fails the probe. */
		async shot(page, name) {
			try {
				fs.mkdirSync(SHOTS, { recursive: true });
				const file = path.join(SHOTS, `${label.replace(/[^a-z0-9-]+/gi, "_")}-${name}.png`);
				await page.screenshot({ path: file });
				console.log(`  note  screenshot ${file}`);
			} catch(err) {
				console.log(`  note  no screenshot: ${String(err?.message ?? err).split("\n")[0]}`);
			}
		},
		/** Record a thrown error as a failed check, with a screenshot of every page. */
		async threw(err) {
			const lines = String(err?.message ?? err).split("\n");
			check(false, `the probe ran to the end without throwing: ${err?.name ?? "Error"}: ${lines[0]}`);
			// Playwright's call log (what it waited for, what was in the way) follows the first line
			for (const l of lines.slice(1, 12)) if (l.trim()) console.log(`        ${l.trim()}`);
			for (const [i, page] of pages.entries()) if (!page.isClosed()) await this.shot(page, `threw-${i}`);
		},
		async finish() {
			clearTimeout(timer);
			await runCleanups();
			if (errors.length) {
				console.log("\nconsole errors:");
				for (const e of errors.slice(0, 10)) console.log(`  ${e}`);
			}
			check(errors.length === 0, "no console errors, page errors or missing module files", `${errors.length}, listed above`);
			await browser?.close().catch(() => {});
			process.exit(summary() ? 0 : 1);
		}
	};
}

/** Console errors, page errors and any of this module's files that 404, minus what headless Chromium and core always raise. */
export function watchPage(page, errors = []) {
	const ignore = [
		/requires a screen resolution/i,
		/hardware acceleration/i,
		// A race inside core's notification UI (it re-queries its own card after an animation).
		/Cannot set properties of null \(setting 'hidden'\)[\s\S]*#postNotification/
	];
	const keep = (t) => !ignore.some((re) => re.test(t));
	page.on("console", (m) => {
		const where = m.location()?.url ? ` [${m.location().url.replace(FOUNDRY_URL, "")}]` : "";
		if (m.type() === "error" && keep(m.text())) errors.push(`${m.text()}${where}`);
	});
	page.on("pageerror", (e) => {
		const frames = String(e.stack ?? "").split("\n").slice(1, 5).map((s) => s.trim()).join(" <- ");
		const t = `pageerror: ${e.message}${frames ? `\n    at ${frames}` : ""}`;
		if (keep(t)) errors.push(t);
	});
	page.on("response", (r) => {
		if (r.status() === 404 && r.url().includes(`/modules/${MODULE_ID}/`)) {
			errors.push(`404 ${r.url().replace(FOUNDRY_URL, "")}`);
		}
	});
	return { errors };
}

/**
 * Run in every probe page before Foundry loads (page.addInitScript): Foundry's compatibility warnings
 * whose message or stack names this module's folder are logged as errors, not warnings, so any
 * deprecated API this module calls fails the probe that reached it (the finish check counts console
 * errors). What is deprecated now is what a later major version (15) removes. Foundry 14's
 * logCompatibilityWarning reads CONFIG.compatibility on every call: mode ERROR logs through logger.error,
 * and includePatterns is a filter tested against the message and the stack, so core's, the system's and
 * other packages' compatibility warnings are not logged at all in a probe page (no probe counts them).
 */
export function armCompatibility(folder) {
	const pattern = new RegExp(folder.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
	const arm = () => {
		const c = globalThis.CONFIG?.compatibility;
		const modes = globalThis.CONST?.COMPATIBILITY_MODES;
		if (!c || !modes) return false;
		c.mode = modes.ERROR;
		if (!c.includePatterns.some((r) => String(r) === String(pattern))) c.includePatterns.push(pattern);
		return true;
	};
	// Until the world is ready, in case anything sets CONFIG.compatibility again while it loads.
	const timer = setInterval(() => {
		if (arm() && globalThis.game?.ready) clearInterval(timer);
	}, 5);
}

/**
 * Join as the Gamemaster (the role-4 user), or as the user named, whichever join form this build
 * draws: a typed `username` on 14.367 and 14.368, a `userId` dropdown from 14.369 (which disables a
 * user already in the world: that is waited out, since a parked session would skew the probe).
 */
export async function joinAs(page, name = null) {
	await page.goto(`${FOUNDRY_URL}/join`, { waitUntil: "networkidle", timeout: scaled(60000) });
	const deadline = Date.now() + scaled(20000);
	for (;;) {
		await page.waitForSelector("select[name=\"userid\" i] option[value]:not([value=\"\"]), input[name=\"username\"]",
			{ state: "attached", timeout: scaled(30000) });
		const r = await page.evaluate((name) => {
			const raw = globalThis.game?.users;
			const users = raw?.contents ?? (Array.isArray(raw) ? raw : []);
			const user = name ? users.find((u) => u.name === name) : users.find((u) => u.role === 4);
			if (!user) return { picked: null };
			const id = user.id ?? user._id;
			const select = document.querySelector("select[name=\"userid\" i]");
			if (select) {
				const opt = [...select.options].find((o) => o.value === id);
				if (!opt) return { picked: null };
				if (opt.disabled || user.active === true) return { busy: user.name };
				select.value = id;
				select.dispatchEvent(new Event("change", { bubbles: true }));
				return { picked: user.name };
			}
			const field = document.querySelector("input[name=\"username\"]");
			if (!field) return { picked: null };
			if (user.active === true) return { busy: user.name };
			field.value = user.name;
			field.dispatchEvent(new Event("input", { bubbles: true }));
			field.dispatchEvent(new Event("change", { bubbles: true }));
			return { picked: user.name };
		}, name);
		if (r.picked) break;
		if (!r.busy) throw new Error(`join: the world has no ${name ? `user "${name}"` : "Gamemaster user"} to join as`);
		if (Date.now() > deadline) throw new Error(`join: "${r.busy}" already holds a session in this world (a parked tab or an orphaned probe browser)`);
		await page.waitForTimeout(2000);
		await page.goto(`${FOUNDRY_URL}/join`, { waitUntil: "networkidle", timeout: scaled(60000) });
	}
	await page.locator("button[type=\"submit\"][name=\"join\"], form#join-game button[type=\"submit\"]").first().click({ timeout: scaled(15000) });
	await waitReady(page, "after the join");
}

/**
 * Wait for game.ready and, when there is a Scene to show (the one this user views, else the active
 * one), a drawn canvas; on a timeout, say what the page showed instead.
 */
export async function waitReady(page, when) {
	try {
		const ready = () => globalThis.game?.ready === true && (!game.scenes.current || canvas.ready === true);
		await page.waitForFunction(ready, null, { timeout: scaled(90000) });
	} catch(err) {
		const shown = await page.evaluate(() => `${location.pathname}: ${document.title}: ${document.body?.innerText?.replace(/\s+/g, " ").slice(0, 300)}`).catch(() => "?");
		throw new Error(`the world never became ready ${when}; the page showed ${shown}`, { cause: err });
	}
	await dismissChrome(page);
}

export async function reload(page) {
	await page.reload({ waitUntil: "networkidle", timeout: scaled(60000) });
	await waitReady(page, "after a reload");
}

/** Tours, notifications and framed windows (the host system's welcome) cover the canvas; clear them. */
export async function dismissChrome(page) {
	await page.evaluate(async () => {
		try {
			for (const t of globalThis.game?.tours?.contents ?? []) if (t.status === "in-progress") t.exit();
		} catch{ /* no tours */ }
		document.querySelectorAll(".tour-overlay, .tour.active").forEach((e) => e.remove());
		try {
			globalThis.ui?.notifications?.clear?.();
		} catch{ /* pre-ready */ }
		document.querySelectorAll("#notifications > li").forEach((e) => e.remove());
		for (const app of [...(globalThis.foundry?.applications?.instances?.values() ?? [])]) {
			if (app.hasFrame && app.rendered) await app.close({ animate: false }).catch(() => {});
		}
	}).catch(() => {});
}

/** Poll in the page until fn(arg) returns a truthy value, or give up and return it falsy. */
export async function until(page, fn, arg, { timeout = 15000 } = {}) {
	const end = Date.now() + scaled(timeout);
	let v;
	do {
		v = await page.evaluate(fn, arg);
		if (v) return v;
		await page.waitForTimeout(150);
	} while (Date.now() < end);
	return v;
}

/** Delete every Scene and User a probe made (PROBE_TAG in its name). Returns how many went. */
export async function sweep(page) {
	return page.evaluate(async (tag) => {
		let n = 0;
		for (const coll of [game.scenes, game.users]) {
			const mine = (d) => d.name?.includes(tag) && !(coll === game.users && d.id === game.user.id);
			const ids = coll.filter(mine).map((d) => d.id);
			if (ids.length) {
				await coll.documentClass.deleteDocuments(ids);
				n += ids.length;
			}
		}
		return n;
	}, PROBE_TAG);
}

/**
 * Make this probe's own Scene (gridless by default, 2000 x 1500, no padding unless asked, players may observe
 * it), view it unless `view` is false, and delete it when the probe ends. Never activated: a world's active Scene
 * is not a probe's.
 */
export async function probeScene(p, page, name, { grid = { type: 0 }, padding = 0, flags = {}, view = true } = {}) {
	const id = await page.evaluate(async ({ name, grid, padding, flags }) => {
		const scene = await foundry.documents.Scene.create({
			name, width: 2000, height: 1500, padding, grid, flags, navigation: false, ownership: { default: 2 }
		});
		return scene.id;
	}, { name: `${PROBE_TAG} ${name}`, grid, padding, flags });
	p.cleanup(() => page.evaluate(async (id) => {
		await game.scenes.get(id)?.delete();
	}, id));
	if (view) await viewScene(page, id);
	return id;
}

export async function viewScene(page, sceneId) {
	await page.evaluate(async (sceneId) => {
		const scene = game.scenes.get(sceneId);
		if (scene && canvas.scene?.id !== sceneId) await scene.view();
	}, sceneId);
	const ok = await until(page, (id) => canvas.ready && canvas.scene?.id === id, sceneId, { timeout: 60000 });
	if (!ok) throw new Error(`the Scene ${sceneId} never came onto the canvas`);
	await page.waitForTimeout(scaled(600));
	await dismissChrome(page);
}

/** Refuse to touch the canvas unless a probe's own Scene is on it. */
export async function onProbeScene(page) {
	const name = await page.evaluate(() => canvas.scene?.name ?? null);
	if (!name?.startsWith(PROBE_TAG)) throw new Error(`refusing to draw: the canvas shows "${name}", not a probe's Scene`);
}

/** Open Fog Brush's scene control (the layer comes active with it), and pick a tool when one is named. */
export async function fogControl(page, tool = null) {
	await page.evaluate(({ tool }) => ui.controls.activate(tool ? { control: "fogBrush", tool } : { control: "fogBrush" }), { tool });
	await page.waitForTimeout(scaled(400));
	const r = await page.evaluate(() => ({
		active: canvas.activeLayer?.options?.name ?? null, tool: canvas.fogBrush?.activeTool ?? null
	}));
	if (r.active !== "fogBrush") throw new Error(`Fog Brush's control did not activate its layer (active layer: ${r.active})`);
	if (tool && r.tool !== tool) throw new Error(`Fog Brush's ${tool} tool did not take (active tool: ${r.tool})`);
}

/** Click one of the scene controls' tool buttons (a toggle or a button tool) the way a user does. */
export async function clickTool(page, name) {
	await page.locator(`#scene-controls [data-tool="${name}"]`).first().click({ timeout: scaled(10000) });
	await page.waitForTimeout(scaled(400));
}

/** Click a button in the newest dialog window (DialogV2), by its data-action. */
export async function dialogButton(page, action) {
	const button = page.locator(`.application.dialog button[data-action="${action}"]`).last();
	await button.waitFor({ state: "visible", timeout: scaled(10000) });
	await button.click();
	await page.waitForTimeout(scaled(600));
}

/** Pan the view (scale 1) so a canvas point is on screen, and hand back where it is. */
export async function screenAt(page, point) {
	await page.evaluate((p) => canvas.pan({ x: p.x, y: p.y, scale: 1 }), point);
	await page.waitForTimeout(scaled(250));
	return page.evaluate((p) => canvas.clientCoordinatesFromCanvas(p), point);
}

export async function clickAt(page, point, { button = "left", clicks = 1 } = {}) {
	await onProbeScene(page);
	const c = await screenAt(page, point);
	await page.mouse.move(c.x - 6, c.y - 6);
	await page.mouse.move(c.x, c.y, { steps: 3 });
	await page.waitForTimeout(80);
	for (let i = 0; i < clicks; i++) {
		await page.mouse.down({ button });
		await page.waitForTimeout(clicks > 1 ? 30 : 60);
		await page.mouse.up({ button });
		if (i < clicks - 1) await page.waitForTimeout(60);
	}
	await page.waitForTimeout(scaled(300));
}

/** Canvas points on screen: the view panned (scale 1) to their middle, and where each one is. All must fit. */
async function onScreen(page, points) {
	await onProbeScene(page);
	const mean = (k) => points.reduce((sum, pt) => sum + pt[k], 0) / points.length;
	await screenAt(page, { x: mean("x"), y: mean("y") });
	return page.evaluate((list) => list.map((pt) => canvas.clientCoordinatesFromCanvas(pt)), points);
}

/** Drag through canvas points, in small steps so core sees one move a frame. All points must fit on screen. */
export async function dragThrough(page, points) {
	const screen = await onScreen(page, points);
	await page.mouse.move(screen[0].x, screen[0].y, { steps: 3 });
	await page.waitForTimeout(120);
	await page.mouse.down();
	for (const point of screen.slice(1)) {
		await page.mouse.move(point.x, point.y, { steps: 12 });
		await page.waitForTimeout(140);
	}
	await page.waitForTimeout(120);
	await page.mouse.up();
	await page.waitForTimeout(scaled(600));
}

/**
 * Touch input the way a tablet's browser gets it, through Chrome DevTools' Input.dispatchTouchEvent: the
 * browser turns it into pointer events of pointerType "touch", with no pointer move ahead of the
 * pointerdown (a finger does not hover). The page's context needs { hasTouch: true }.
 */
async function touch(page, type, point) {
	page.__cdp ??= await page.context().newCDPSession(page);
	await page.__cdp.send("Input.dispatchTouchEvent", {
		type, touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(point.x), y: Math.round(point.y), id: 1 }]
	});
}

/** A finger's tap at a canvas point. */
export async function tapAt(page, point) {
	await onProbeScene(page);
	const c = await screenAt(page, point);
	await touch(page, "touchStart", c);
	await page.waitForTimeout(60);
	await touch(page, "touchEnd");
	await page.waitForTimeout(scaled(300));
}

/** A finger dragged through canvas points, in small steps. All points must fit on screen. */
export async function touchThrough(page, points) {
	const screen = await onScreen(page, points);
	await touch(page, "touchStart", screen[0]);
	await page.waitForTimeout(80);
	let last = screen[0];
	for (const point of screen.slice(1)) {
		for (let i = 1; i <= 12; i++) {
			const f = i / 12;
			await touch(page, "touchMove", { x: last.x + ((point.x - last.x) * f), y: last.y + ((point.y - last.y) * f) });
			await page.waitForTimeout(16);
		}
		last = point;
		await page.waitForTimeout(100);
	}
	await touch(page, "touchEnd");
	await page.waitForTimeout(scaled(600));
}

/**
 * The colour on screen at a canvas point, [r, g, b]: a 1x1 screenshot, so it is what the user is shown
 * after everything is composited (the map, lighting, Fog Brush's layer). Does not pan.
 */
export async function screenPixel(page, point) {
	const c = await page.evaluate((p) => canvas.clientCoordinatesFromCanvas(p), point);
	const png = await page.screenshot({ clip: { x: Math.round(c.x), y: Math.round(c.y), width: 1, height: 1 } });
	return pngFirstPixel(png);
}

/**
 * A square of the screen centred on a canvas point, from one screenshot: rows of [r, g, b], `size` CSS pixels a side
 * (more rows and columns on a screen that draws several device pixels to one).
 */
export async function screenBlock(page, point, size) {
	const c = await page.evaluate((p) => canvas.clientCoordinatesFromCanvas(p), point);
	const clip = { x: Math.round(c.x - (size / 2)), y: Math.round(c.y - (size / 2)), width: size, height: size };
	return pngPixels(await page.screenshot({ clip }));
}

/**
 * Every pixel of an 8-bit RGB or RGBA PNG (what Chromium writes), as rows of [r, g, b]: each row's filter undone
 * against the row above (PNG filters 0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth).
 */
export function pngPixels(buf) {
	let off = 8;
	let width = 0;
	let height = 0;
	let colorType = 0;
	const idat = [];
	while (off < buf.length) {
		const len = buf.readUInt32BE(off);
		const type = buf.toString("ascii", off + 4, off + 8);
		const data = buf.subarray(off + 8, off + 8 + len);
		if (type === "IHDR") {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			colorType = data[9];
		} else if (type === "IDAT") idat.push(data);
		else if (type === "IEND") break;
		off += 12 + len;
	}
	const bpp = (colorType === 6) ? 4 : 3;
	const stride = width * bpp;
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const rows = [];
	let prev = new Uint8Array(stride);
	for (let r = 0; r < height; r++) {
		const start = r * (stride + 1);
		const filter = raw[start];
		const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
		for (let i = 0; i < stride; i++) {
			const a = (i >= bpp) ? line[i - bpp] : 0;
			const b = prev[i];
			const c = (i >= bpp) ? prev[i - bpp] : 0;
			let add = 0;
			if (filter === 1) add = a;
			else if (filter === 2) add = b;
			else if (filter === 3) add = (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c;
				const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
				add = ((pa <= pb) && (pa <= pc)) ? a : ((pb <= pc) ? b : c);
			}
			line[i] = (line[i] + add) & 255;
		}
		rows.push(Array.from({ length: width }, (_, x) => [line[x * bpp], line[(x * bpp) + 1], line[(x * bpp) + 2]]));
		prev = line;
	}
	return rows;
}

/**
 * Hide core's Game Paused banner (`#pause`, a spinning emblem over a dark band across the middle of the screen) on
 * this page, so screenPixel reads the canvas's own colours there. A world comes up paused. Lasts until a reload.
 */
export async function hidePause(page) {
	await page.evaluate(() => {
		if (document.getElementById("probe-no-pause")) return;
		const style = document.createElement("style");
		style.id = "probe-no-pause";
		style.textContent = "#pause { display: none !important; }";
		document.head.append(style);
	});
}

/**
 * The colours at canvas points, with the view centred on `centre` at scale 1. `hidePause` hides the Game Paused
 * banner first, for a probe that reads points under it.
 */
export async function pixels(page, centre, points, { hidePause: hide = false } = {}) {
	if (hide) await hidePause(page);
	await screenAt(page, centre);
	await page.waitForTimeout(scaled(400));
	const out = [];
	for (const pt of points) out.push(await screenPixel(page, pt));
	return out;
}

/** The colours at canvas points with Fog Brush's layer shown, then hidden (on this client only). */
export async function shownAndBare(page, centre, points, options) {
	const shown = await pixels(page, centre, points, options);
	await page.evaluate(() => canvas.fogBrush.visible = false);
	await page.waitForTimeout(scaled(400));
	const bare = await pixels(page, centre, points, options);
	await page.evaluate(() => canvas.fogBrush.visible = true);
	await page.waitForTimeout(scaled(200));
	return { shown, bare };
}

/**
 * The first pixel of a PNG, [r, g, b]. The first pixel of the first row has nothing above or to the left, so
 * every PNG row filter leaves it as stored: no unfiltering is needed. 8-bit RGB or RGBA (what Chromium writes).
 */
export function pngFirstPixel(buf) {
	let off = 8;
	let colorType = null;
	const idat = [];
	while (off < buf.length) {
		const len = buf.readUInt32BE(off);
		const type = buf.toString("ascii", off + 4, off + 8);
		const data = buf.subarray(off + 8, off + 8 + len);
		if (type === "IHDR") {
			if (data[8] !== 8) throw new Error(`a ${data[8]}-bit PNG: expected 8-bit`);
			colorType = data[9];
		} else if (type === "IDAT") idat.push(data);
		else if (type === "IEND") break;
		off += 12 + len;
	}
	if (colorType !== 2 && colorType !== 6) throw new Error(`PNG colour type ${colorType}: expected RGB or RGBA`);
	const raw = zlib.inflateSync(Buffer.concat(idat));
	return [raw[1], raw[2], raw[3]];
}

/** The canvas point at a fraction of the Scene's rectangle: at(0.5, 0.5) is its centre. */
export const at = (page, fx, fy) => page.evaluate(({ fx, fy }) => {
	const r = canvas.dimensions.sceneRect;
	return { x: Math.round(r.x + (r.width * fx)), y: Math.round(r.y + (r.height * fy)) };
}, { fx, fy });

/** Reveal a rectangle given as fractions of the Scene, through the module's API; returns the API's result. */
export const revealFrac = (page, fx, fy, fw, fh) => page.evaluate(async ({ fx, fy, fw, fh }) => {
	const r = canvas.dimensions.sceneRect;
	return game.modules.get("fog-brush").api.revealArea({
		shape: "rectangle", x: r.x + (r.width * fx), y: r.y + (r.height * fy), width: r.width * fw, height: r.height * fh
	});
}, { fx, fy, fw, fh });

/**
 * What the layer and the Scene hold: the fog switched on (flag and layer), which history key is in use,
 * how many events are in force (`events`, and `pointer` the same count) and how many are stored at all
 * (`stored`: in force or undone but kept), how many the layer has drawn (`localPointer`), and the shape codes
 * and fills of the newest event.
 */
export const fogState = (page) => page.evaluate(() => {
	const L = canvas.fogBrush;
	const key = L.getHistoryKey();
	const record = canvas.scene.getFlag("fog-brush", key);
	const batches = L.activeHistory();
	const last = batches.at(-1)?.ops ?? [];
	return {
		flagVisible: canvas.scene.getFlag("fog-brush", "visible") ?? null,
		layerVisible: L.visible,
		key,
		events: batches.length,
		pointer: batches.length,
		stored: (record?.events?.length ?? 0) + Object.keys(record?.batches ?? {}).length,
		localPointer: L.pointer,
		buffer: L.historyBuffer.length,
		lastShapes: [...new Set(last.map((op) => op.shape))],
		lastFills: [...new Set(last.map((op) => String(op.fill)))],
		lastOps: last.length
	};
});

/**
 * The mask's red channel at canvas points (FOG 255 where fogged, CLEAR 0 where revealed), read back from
 * the GPU. Returns null when the layer has no mask texture.
 */
export const maskAt = (page, points) => page.evaluate((pts) => {
	const tex = canvas.fogBrush?.maskTexture;
	if (!tex || tex.destroyed) return null;
	return pts.map((p) => {
		const px = canvas.app.renderer.extract.pixels(tex, new PIXI.Rectangle(Math.round(p.x), Math.round(p.y), 1, 1));
		return px[0];
	});
}, points);

/** Poll a page's mask at one canvas point until it reads `want` (FOG or CLEAR); returns what it read last. */
export async function untilMask(page, point, want, { timeout = 15000 } = {}) {
	const end = Date.now() + scaled(timeout);
	let v;
	do {
		v = (await maskAt(page, [point]))?.[0];
		if (v === want) return v;
		await page.waitForTimeout(150);
	} while (Date.now() < end);
	return v;
}

/** Wait until the Scene's saved history has `n` events in force, all saved; returns the state. */
export async function untilEvents(page, n) {
	await until(page, (n) => {
		const L = canvas.fogBrush;
		return L.activeHistory().length === n && L.historyBuffer.length === 0 && !L.lock;
	}, n);
	return fogState(page);
}

/**
 * Wait until a page's canvas is ready with the fog colour drawn at opacity `want` (to within 0.01); returns that
 * opacity (true for 0), or false.
 */
export const untilFogAlpha = (page, want) => until(page, (want) => {
	const alpha = canvas.fogBrush?.fogColorLayer?.alpha;
	return canvas.ready && (Math.abs((alpha ?? 0) - want) < 0.01) && (alpha || true);
}, want, { timeout: 20000 });

/** The newest event's operations, as saved (none when the history is empty). */
export const lastEventOps = (page) => page.evaluate(() => canvas.fogBrush.activeHistory().at(-1)?.ops ?? []);

/**
 * How often Soft Fog Edges' blur ran over frames the layer drew: first with nothing moving (after a few frames to
 * settle), then while the view pans a little each frame (put back after). Each blurred part runs it once a frame it
 * is drawn; the soft mask runs it only when the fog or the view changes.
 */
export const blurPasses = (page) => page.evaluate(async () => {
	const L = canvas.fogBrush;
	const blur = L.blur;
	const counts = { frames: 0, blurs: 0 };
	const apply = blur.apply;
	const render = L.render;
	blur.apply = function (...args) {
		counts.blurs += 1;
		return apply.apply(this, args);
	};
	L.render = function (...args) {
		counts.frames += 1;
		return render.apply(this, args);
	};
	const frames = (n) => new Promise((resolve) => {
		let left = n;
		const next = () => ((--left <= 0) ? resolve() : requestAnimationFrame(next));
		requestAnimationFrame(next);
	});
	try {
		await frames(10);
		counts.frames = counts.blurs = 0;
		await frames(40);
		const still = { ...counts };
		counts.frames = counts.blurs = 0;
		const { x, y } = canvas.stage.pivot;
		for (let i = 1; i <= 20; i++) {
			canvas.pan({ x: x + (i * 4), y });
			await frames(1);
		}
		const moving = { ...counts };
		canvas.pan({ x, y });
		return { still, moving };
	} finally {
		delete blur.apply;
		delete L.render;
	}
});

/** Wait two frames on a page, so what the canvas's ticker does before a frame (the soft mask) has run. */
export const twoFrames = (page) => page.evaluate(() => new Promise((resolve) => {
	requestAnimationFrame(() => requestAnimationFrame(resolve));
}));
