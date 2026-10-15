import test from 'node:test';
import assert from 'node:assert/strict';
import {
    GESTURES, GESTURE_NAMES, GESTURE_GLOSS, HINT_DEFAULT_GESTURES,
    isValidGesture, gesturePromptBlock, validateGesture, validateLibrary,
} from '../../src/avatar/vrm/gesture-library.js';

const SPEC_NAMES = [
    'wave', 'nod', 'shake_head', 'head_tilt', 'shrug', 'hand_to_chin', 'cover_mouth',
    'hands_behind_back', 'hug_self', 'lean_forward', 'clap', 'point', 'peace_sign', 'bow',
    'fidget_hands', 'hair_tuck', 'arms_crossed', 'hand_on_hip', 'wave_goodbye', 'facepalm',
];

test('the library contains exactly the 20 specified gestures', () => {
    assert.deepEqual([...GESTURE_NAMES].sort(), [...SPEC_NAMES].sort());
});

test('every gesture is valid (bones, masks, ordering, joint limits)', () => {
    assert.deepEqual(validateLibrary(), []);
});

test('the validator catches an unknown bone, a pose outside joint limits and a mask gap', () => {
    const bad = {
        gloss: 'x', mask: ['head'], duration: 1,
        keys: [{ t: 0, pose: { head: [0, 200, 0], notABone: [0, 0, 0], leftHand: [0, 0, 0] } }],
    };
    const errors = validateGesture('bad', bad);
    assert.ok(errors.some((e) => e.includes('notABone')), 'unknown bone');
    assert.ok(errors.some((e) => e.includes('outside limit')), 'joint limit');
    assert.ok(errors.some((e) => e.includes('not in the mask')), 'mask gap');
});

test('the validator requires every bone to appear in the first key', () => {
    const bad = {
        gloss: 'x', mask: ['head'], duration: 1,
        keys: [{ t: 0, pose: { head: [0, 0, 0] } }, { t: 1, pose: { neck: [0, 0, 0] } }],
    };
    assert.ok(validateGesture('bad', bad).some((e) => e.includes('first key')));
});

test('isValidGesture accepts library names only', () => {
    assert.equal(isValidGesture('wave'), true);
    assert.equal(isValidGesture('moonwalk'), false);
    assert.equal(isValidGesture('constructor'), false); // not an own property
    assert.equal(isValidGesture(null), false);
    assert.equal(isValidGesture(42), false);
});

test('every hint default points at a real gesture', () => {
    for (const [hint, gesture] of Object.entries(HINT_DEFAULT_GESTURES)) {
        assert.ok(isValidGesture(gesture), `${hint} -> ${gesture}`);
    }
});

test('the prompt block names every gesture, its meaning and both JSON fields', () => {
    const block = gesturePromptBlock();
    for (const name of GESTURE_NAMES) {
        assert.ok(block.includes(`${name} (${GESTURE_GLOSS[name]})`), name);
    }
    assert.ok(block.includes('"gesture"'));
    assert.ok(block.includes('"gestureAt"'));
    assert.ok(block.includes('null'));
});

test('the prompt block stays short (it is sent on every request)', () => {
    assert.ok(gesturePromptBlock().length < 1500, `length ${gesturePromptBlock().length}`);
});

test('gesture definitions are frozen against accidental mutation of the registry', () => {
    assert.throws(() => { GESTURES.extra = {}; }, TypeError);
});
