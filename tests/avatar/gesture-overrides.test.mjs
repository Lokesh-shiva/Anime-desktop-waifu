import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOverrides } from '../../src/avatar/vrm/gesture-overrides.js';
import { GESTURES, validateLibrary } from '../../src/avatar/vrm/gesture-library.js';

test('no overrides returns an equivalent copy of the library', () => {
    const { library, warnings } = applyOverrides(GESTURES, null);
    assert.deepEqual(Object.keys(library), Object.keys(GESTURES));
    assert.deepEqual(warnings, []);
    assert.notEqual(library, GESTURES);
});

test('poseDelta is added to every key that mentions the bone', () => {
    const { library, warnings } = applyOverrides(GESTURES, { wave: { poseDelta: { rightUpperArm: [0, 5, 0] } } });
    assert.deepEqual(warnings, []);
    GESTURES.wave.keys.forEach((k, i) => {
        const before = k.pose.rightUpperArm;
        const after = library.wave.keys[i].pose.rightUpperArm;
        if (before) assert.deepEqual(after, [before[0], before[1] + 5, before[2]], `key ${i}`);
    });
});

test('bones without a delta are untouched and the original library is never mutated', () => {
    const snapshot = JSON.stringify(GESTURES);
    const { library } = applyOverrides(GESTURES, { wave: { poseDelta: { rightUpperArm: [0, 5, 0] } } });
    assert.deepEqual(library.wave.keys[0].pose.rightLowerArm, GESTURES.wave.keys[0].pose.rightLowerArm);
    assert.equal(JSON.stringify(GESTURES), snapshot);
});

test('a patched library still validates', () => {
    const { library } = applyOverrides(GESTURES, { hug_self: { poseDelta: { rightUpperArm: [0, 4, 0], leftUpperArm: [0, -4, 0] } } });
    assert.deepEqual(validateLibrary(library), []);
});

test('disabled removes the gesture for this model only', () => {
    const { library } = applyOverrides(GESTURES, { arms_crossed: { disabled: true } });
    assert.equal('arms_crossed' in library, false);
    assert.equal('arms_crossed' in GESTURES, true);
});

test('an override that breaks a joint limit is rejected with a warning', () => {
    const { library, warnings } = applyOverrides(GESTURES, { nod: { poseDelta: { head: [90, 0, 0] } } });
    assert.deepEqual(library.nod, GESTURES.nod);
    assert.ok(warnings.some((w) => w.includes('nod') && w.includes('rejected')));
});

test('unknown gestures and malformed overrides warn but never throw', () => {
    const { library, warnings } = applyOverrides(GESTURES, {
        moonwalk: { poseDelta: {} },
        wave: 'oops',
        nod: { poseDelta: { head: 'tilt' } },
        point: { poseDelta: { rightHand: [1, 2] } },
        clap: { poseDelta: [] },
    });
    assert.equal(warnings.length, 5);
    assert.deepEqual(library.nod, GESTURES.nod);
});

test('non-object override files warn and change nothing', () => {
    for (const bad of ['text', 42, [1, 2]]) {
        const { library, warnings } = applyOverrides(GESTURES, bad);
        assert.equal(warnings.length, 1, String(bad));
        assert.deepEqual(Object.keys(library), Object.keys(GESTURES));
    }
});
