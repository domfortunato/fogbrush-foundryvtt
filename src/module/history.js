/*
 * The fog history: the brush operations a Scene's fog is drawn from, saved in its flags.
 *
 * Each Level keeps its own record, at flags.fog-brush.levelHistory.<levelId> (or flags.fog-brush.history on a
 * canvas with no Level). Every undoable change (a stroke, a shape, an API reveal) is one batch of operations
 * under its own key in the record's `batches`, so saving a change sends that batch alone and Undo deletes one
 * key: Foundry merges an object key by key, where it would replace an array whole, resending every stroke
 * the Scene has ever had on every commit.
 *
 * Older saves keep their batches in an `events` array, with `pointer`
 * the number of them in force. Those come first and are left as they are; Undo past the newest keyed batch steps
 * their pointer back.
 *
 *   { events: [[op, ...], ...], pointer: 3, batches: { b000000001Xy7aQ2: [op, ...], ... } }
 *
 * Before Foundry 14 a Scene had no Levels and its fog was flags.fog-brush.history. On 14 that record belongs
 * to the Scene's initial Level: it is read there until the Level has its own, and the first change moves it.
 */

const LEVEL_PREFIX = "levelHistory.";
const LEGACY_KEY = "history";
const SEQUENCE_DIGITS = 9;

/**
 * The batches in force in a record, oldest first. Each has an id that names it for as long as it is saved,
 * so a renderer can tell a record that only grew from one that changed.
 * @param {object|undefined} record
 * @returns {{id: string, ops: object[]}[]}
 */
export function historyBatches(record) {
	if (!record || (typeof record !== "object")) return [];
	const batches = [];
	const events = Array.isArray(record.events) ? record.events : [];
	const pointer = Number.isInteger(record.pointer)
		? Math.min(Math.max(record.pointer, 0), events.length)
		: events.length;
	for (let i = 0; i < pointer; i += 1) {
		if (Array.isArray(events[i])) batches.push({ id: `e${i}`, ops: events[i] });
	}
	const keyed = (record.batches && (typeof record.batches === "object")) ? record.batches : {};
	for (const key of Object.keys(keyed).sort()) {
		if (Array.isArray(keyed[key])) batches.push({ id: key, ops: keyed[key] });
	}
	return batches;
}

/**
 * A key for a new batch: after every batch in the record, unique even when two clients save at once.
 * @param {object|undefined} record
 * @returns {string}
 */
export function nextBatchKey(record) {
	let last = 0;
	for (const key of Object.keys(record?.batches ?? {})) {
		const n = Number.parseInt(key.slice(1, 1 + SEQUENCE_DIGITS), 10);
		if (Number.isFinite(n) && (n > last)) last = n;
	}
	return `b${String(last + 1).padStart(SEQUENCE_DIGITS, "0")}${foundry.utils.randomID(8)}`;
}

/**
 * Whether a level's record is where pre-Levels fog would be read from: its Scene's initial Level.
 * @param {Scene} scene
 * @param {string} historyKey
 */
function inheritsLegacy(scene, historyKey) {
	if (!historyKey.startsWith(LEVEL_PREFIX)) return false;
	const levelId = historyKey.slice(LEVEL_PREFIX.length);
	return !!levelId && (levelId === scene?.initialLevel?.id);
}

/**
 * The flag keys whose changes can change what a level's fog shows.
 * @param {Scene} scene
 * @param {string} historyKey
 * @returns {string[]}
 */
export function historySources(scene, historyKey) {
	return inheritsLegacy(scene, historyKey) ? [historyKey, LEGACY_KEY] : [historyKey];
}

/**
 * A level's record, and where it was read from when that is the pre-Levels record.
 * @param {Scene} scene
 * @param {string} historyKey
 * @returns {{record: object|undefined, from?: string}}
 */
export function readHistory(scene, historyKey) {
	const record = scene?.getFlag("fog-brush", historyKey);
	if (record !== undefined) return { record };
	if (inheritsLegacy(scene, historyKey)) {
		const legacy = scene.getFlag("fog-brush", LEGACY_KEY);
		if (legacy !== undefined) return { record: legacy, from: LEGACY_KEY };
	}
	return { record: undefined };
}

/**
 * Save changes to a Scene's Fog Brush flags in one update.
 * @param {Scene} scene
 * @param {object} changes   Keyed by flag key (a key may be a dotted path)
 * @returns {Promise<Scene|undefined>}
 */
function writeFlags(scene, changes) {
	return scene.update({ flags: { "fog-brush": changes } });
}

/**
 * The record a level is given when it takes over the pre-Levels record: that record's batches in force.
 * @param {object} legacy
 */
function inherited(legacy) {
	return { events: foundry.utils.deepClone(historyBatches({ events: legacy?.events, pointer: legacy?.pointer })
		.map((b) => b.ops)) };
}

/**
 * Append one undoable batch. The write carries the batch alone (and, once, the pre-Levels record it inherits).
 * @param {Scene} scene
 * @param {string} historyKey
 * @param {object[]} events     The batch's brush operations
 * @returns {Promise<string>}   The new batch's key
 */
export async function appendHistory(scene, historyKey, events) {
	const { record, from } = readHistory(scene, historyKey);
	const key = nextBatchKey(from ? undefined : record);
	const batch = foundry.utils.deepClone(events);
	const changes = from
		? { [from]: _del, [historyKey]: { ...inherited(record), batches: { [key]: batch } } }
		: { [historyKey]: { batches: { [key]: batch } } };
	const updated = await writeFlags(scene, changes);
	if (!updated) throw new Error("Fog Brush history update was cancelled.");
	return key;
}

/**
 * Take back the newest batch in force: delete it, or in an older record's `events` step the pointer back.
 * @param {Scene} scene
 * @param {string} historyKey
 * @returns {Promise<boolean>}  False when there was nothing to take back
 */
export async function undoHistory(scene, historyKey) {
	const { record, from } = readHistory(scene, historyKey);
	const batches = historyBatches(record);
	const newest = batches.at(-1);
	if (!newest) return false;
	let changes;
	if (from) changes = { [from]: _del, [historyKey]: inherited({ events: batches.slice(0, -1).map((b) => b.ops) }) };
	else if (newest.id.startsWith("e")) changes = { [historyKey]: { pointer: batches.length - 1 } };
	else changes = { [historyKey]: { batches: { [newest.id]: _del } } };
	const updated = await writeFlags(scene, changes);
	if (!updated) throw new Error("Fog Brush history update was cancelled.");
	return true;
}

/**
 * Replace a level's history: empty (fog everywhere), or holding one batch (Blank).
 * @param {Scene} scene
 * @param {string} historyKey
 * @param {object[]} [events]   The one batch, if any
 */
export async function replaceHistory(scene, historyKey, events) {
	const record = { events: events ? [foundry.utils.deepClone(events)] : [], pointer: events ? 1 : 0, batches: _del };
	const changes = { [historyKey]: record };
	if (inheritsLegacy(scene, historyKey) && (scene.getFlag("fog-brush", LEGACY_KEY) !== undefined)) changes[LEGACY_KEY] = _del;
	const updated = await writeFlags(scene, changes);
	if (!updated && (historyBatches(readHistory(scene, historyKey).record).length !== (events ? 1 : 0))) {
		throw new Error("Fog Brush history update was cancelled.");
	}
}

/**
 * Whether a Scene update touched only fog history (any level's), so that nothing but the fog it draws changed.
 * @param {object} fogChanges   The update's flags["fog-brush"]
 */
export function onlyHistoryChanged(fogChanges) {
	const keys = Object.keys(fogChanges ?? {});
	return keys.length > 0 && keys.every((k) => (k === LEGACY_KEY) || (k === "levelHistory"));
}

/**
 * The settings a Scene update changed, history left out: its flags["fog-brush"] keys, a deletion's "-=" dropped.
 * @param {object} fogChanges   The update's flags["fog-brush"]
 * @returns {string[]}
 */
export function settingKeys(fogChanges) {
	return Object.keys(fogChanges ?? {}).map((k) => k.replace(/^-=/, ""))
		.filter((k) => (k !== LEGACY_KEY) && (k !== "levelHistory"));
}
