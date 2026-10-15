import test from 'node:test';
import assert from 'node:assert/strict';

// brain-router imports settings.js, which reads localStorage at call time.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { default: BrainRouter } = await import('../../src/llm/brain-router.js');
const { buildSystemPrompt } = await import('../../src/memory/prompt-builder.js');
const { GESTURE_NAMES } = await import('../../src/avatar/vrm/gesture-library.js');

const reply = (extra = {}, hints = {}) => JSON.stringify({
    text: 'hello there',
    emotionArc: [{ label: 'happy', intensity: 0.8, at: 0 }],
    actionHints: hints,
    ...extra,
});

const parse = (raw) => BrainRouter._parseLLMResponse(raw);

test('a valid gesture and gestureAt are returned as { name, at }', () => {
    const r = parse(reply({ gesture: 'wave', gestureAt: 0.4 }));
    assert.deepEqual(r.gesture, { name: 'wave', at: 0.4 });
});

test('no gesture, null, or an unknown name all give null (never an error)', () => {
    assert.equal(parse(reply()).gesture, null);
    assert.equal(parse(reply({ gesture: null })).gesture, null);
    assert.equal(parse(reply({ gesture: 'moonwalk' })).gesture, null);
    assert.equal(parse(reply({ gesture: 42 })).gesture, null);
    assert.equal(parse(reply({ gesture: { name: 'wave' } })).gesture, null);
    assert.equal(parse(reply({ gesture: 'constructor' })).gesture, null);
});

test('names are normalized: case, spaces and hyphens', () => {
    assert.equal(parse(reply({ gesture: 'Hand To Chin' })).gesture.name, 'hand_to_chin');
    assert.equal(parse(reply({ gesture: ' HEAD-TILT ' })).gesture.name, 'head_tilt');
});

test('gestureAt is clamped to 0..0.8 and defaults to 0', () => {
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: 5 })).gesture.at, 0.8);
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: -2 })).gesture.at, 0);
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: 'late' })).gesture.at, 0);
    assert.equal(parse(reply({ gesture: 'nod' })).gesture.at, 0);
});

test('small models that nest the gesture inside actionHints still work, and it is stripped from the hints', () => {
    const r = parse(reply({}, { shy: true, gesture: 'head_tilt', gestureAt: 0.2 }));
    assert.deepEqual(r.gesture, { name: 'head_tilt', at: 0.2 });
    assert.deepEqual(r.actionHints, { shy: true });
});

test('the existing fields are unchanged', () => {
    const r = parse(reply({ gesture: 'wave' }, { shy: true }));
    assert.equal(r.text, 'hello there');
    assert.equal(r.emotionArc[0].label, 'happy');
    assert.deepEqual(r.actionHints, { shy: true });
});

test('a truncated reply (text-field salvage path) still returns gesture: null', () => {
    const r = parse('{"text": "this got cut off mid-sent');
    assert.equal(r.gesture, null);
    assert.ok(r.text.length > 0);
});

test('the system prompt lists every gesture, with and without memory context', () => {
    const bare = buildSystemPrompt(null, null, [], null);
    const withMemory = buildSystemPrompt({ facts: [{ content: 'likes tea', confidence: 0.9 }] }, null, [], null);
    for (const name of GESTURE_NAMES) {
        assert.ok(bare.includes(name), `bare prompt missing ${name}`);
        assert.ok(withMemory.includes(name), `memory prompt missing ${name}`);
    }
    assert.ok(withMemory.includes('=== CONTEXT'), 'memory context still appended after the gesture block');
});
