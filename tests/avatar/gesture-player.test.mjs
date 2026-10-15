import test from 'node:test';
import assert from 'node:assert/strict';
import { GesturePlayer, sampleGesture } from '../../src/avatar/vrm/gesture-player.js';

const LIB = {
    arm_up: {
        gloss: 'test', mask: ['rightArm'], duration: 2, fadeIn: 0.5, fadeOut: 0.5,
        keys: [
            { t: 0, pose: { rightUpperArm: [0, 0, 0] } },
            { t: 0.5, pose: { rightUpperArm: [0, 0, -100] } },
            { t: 1, pose: { rightUpperArm: [0, 0, 0] } },
        ],
    },
    arm_wave: {
        gloss: 'test', mask: ['rightArm', 'rightHand'], duration: 1, fadeIn: 0.2, fadeOut: 0.2,
        keys: [{ t: 0, pose: { rightUpperArm: [10, 0, 0] } }, { t: 1, pose: { rightUpperArm: [10, 0, 0] } }],
    },
    head_nod: {
        gloss: 'test', mask: ['head'], duration: 1, fadeIn: 0.1, fadeOut: 0.1,
        keys: [{ t: 0, pose: { head: [5, 0, 0] } }, { t: 1, pose: { head: [5, 0, 0] } }],
    },
};

const step = (player, seconds, dt = 0.05) => {
    let out = {};
    for (let t = 0; t < seconds - 1e-9; t += dt) out = player.update(dt);
    return out;
};

test('sampleGesture interpolates between keys and holds at the ends', () => {
    const mid = sampleGesture(LIB.arm_up, 0.5).rightUpperArm;
    assert.deepEqual(mid, [0, 0, -100]);
    const quarter = sampleGesture(LIB.arm_up, 0.25).rightUpperArm;
    assert.ok(quarter[2] < -40 && quarter[2] > -60, `smoothstep midpoint, got ${quarter[2]}`);
    assert.deepEqual(sampleGesture(LIB.arm_up, 5).rightUpperArm, [0, 0, 0]); // clamped past the end
});

test('play() returns false for an unknown gesture and starts nothing', () => {
    const p = new GesturePlayer(LIB);
    assert.equal(p.play('moonwalk'), false);
    assert.deepEqual(p.update(0.1), {});
});

test('the envelope fades in, reaches full weight, then fades out to exactly 0', () => {
    const p = new GesturePlayer(LIB);
    p.play('arm_up');
    const early = step(p, 0.1).rightUpperArm.weight;
    const full = step(p, 0.9).rightUpperArm.weight;  // t = 1.0 s
    assert.ok(early > 0 && early < 0.2, `early ${early}`);
    assert.equal(full, 1);
    const last = step(p, 1.0);                       // t = 2.0 s: finished
    assert.equal(last.rightUpperArm.weight, 0);      // emitted once at weight 0 ...
    assert.deepEqual(p.update(0.05), {});            // ... then gone
    assert.equal(p.isActive('arm_up'), false);
});

test('amplitude scales the weight', () => {
    const p = new GesturePlayer(LIB);
    p.play('arm_up', { amplitude: 0.5 });
    const out = step(p, 1.0);
    assert.equal(out.rightUpperArm.weight, 0.5);
});

test('cooldown blocks a second gesture until it expires; force overrides', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 6 });
    assert.equal(p.play('head_nod'), true);
    step(p, 1.2);
    assert.equal(p.play('head_nod'), false, 'inside cooldown');
    assert.equal(p.play('head_nod', { force: true }), true, 'forced');
    step(p, 7);
    assert.equal(p.play('head_nod'), true, 'after cooldown');
});

test('gestures on different regions play together', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    p.play('head_nod');
    const out = step(p, 0.5);
    assert.ok(out.rightUpperArm && out.head);
    assert.deepEqual(p.activeNames().sort(), ['arm_up', 'head_nod']);
});

test('a gesture claiming the same region supersedes the older one quickly', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    step(p, 1.0);                                    // arm_up at full weight
    p.play('arm_wave');                              // same region
    const out = step(p, 0.3);
    assert.equal(p.isActive('arm_up'), false, 'older gesture is gone after its short fade');
    assert.ok(out.rightUpperArm.weight > 0);
    const after = step(p, 0.2);
    assert.ok(after.rightUpperArm.weight <= 1);
});

test('overlapping instances blend without the weight ever exceeding 1', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    step(p, 1.0);
    p.play('arm_wave');
    for (let i = 0; i < 20; i++) {
        const w = p.update(0.02).rightUpperArm?.weight ?? 0;
        assert.ok(w >= 0 && w <= 1, `weight ${w}`);
    }
});

test('update() is deterministic for the same inputs', () => {
    const run = () => {
        const p = new GesturePlayer(LIB);
        p.play('arm_up');
        return JSON.stringify(step(p, 1.3));
    };
    assert.equal(run(), run());
});
