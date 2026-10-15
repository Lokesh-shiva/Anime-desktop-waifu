import test from 'node:test';
import assert from 'node:assert/strict';
import { VrmAvatarCore } from '../../src/avatar/vrm/vrm-core.js';
import { GesturePlayer } from '../../src/avatar/vrm/gesture-player.js';
import { GESTURES } from '../../src/avatar/vrm/gesture-library.js';
import { REST_POSE } from '../../src/avatar/vrm/vrm-pose-config.js';
import { PARAM_IDS } from '../../src/avatar/avatar-config.js';

const DT = 1 / 60;

/** MotionEngine seeds its phases from Math.random; pin it so two cores match. */
function seeded(fn) {
    const original = Math.random;
    let s = 42;
    Math.random = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
    try { return fn(); } finally { Math.random = original; }
}

const makeCore = () => seeded(() => new VrmAvatarCore({ rng: () => 0.5 }));

function run(core, seconds) {
    let frame;
    for (let t = 0; t < seconds - 1e-9; t += DT) frame = core.update(DT);
    return frame;
}

const allFinite = (frame) => {
    const nums = [
        ...Object.values(frame.expressions),
        ...Object.values(frame.bones).flat(),
        frame.lookAt.yaw, frame.lookAt.pitch,
    ];
    return nums.every(Number.isFinite);
};

test('a frame has expressions, bones and lookAt, and the arms start at the rest pose', () => {
    const core = makeCore();
    const f = run(core, 0.2);
    for (const name of ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'blinkLeft', 'blinkRight', 'aa', 'ih', 'ou', 'ee', 'oh']) {
        assert.ok(name in f.expressions, name);
    }
    assert.deepEqual(f.bones.leftUpperArm, REST_POSE.leftUpperArm);
    assert.deepEqual(f.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.ok(allFinite(f));
});

test('an emotion intent eases the matching expression in', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 1 } });
    const f = run(core, 1.0);
    assert.ok(f.expressions.happy > 0.6, `happy ${f.expressions.happy}`);
    assert.ok(f.expressions.sad < 0.05);
});

test('the emotion lingers, then eases back to neutral', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'surprised', intensity: 1 } }); // linger 1.2 s
    assert.ok(run(core, 0.8).expressions.surprised > 0.4, 'still showing');
    assert.ok(run(core, 6).expressions.surprised < 0.05, 'faded');
});

test('THINKING cancels the pending fade so a coming reply is not wiped', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'surprised', intensity: 1 } });
    core.handleStateChange('THINKING');
    assert.ok(run(core, 10).expressions.surprised > 0.4);
});

test('an explicit neutral beat clears the emotion immediately', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 1 } });
    run(core, 1);
    core.handleComplexIntent({ emotion: { label: 'neutral', intensity: 0.5 } });
    assert.ok(run(core, 2).expressions.happy < 0.05);
});

test('blinking closes and reopens the eyes', () => {
    const core = makeCore();
    let max = 0;
    let last = 1;
    for (let t = 0; t < 9; t += DT) {
        const f = core.update(DT);
        max = Math.max(max, f.expressions.blinkLeft);
        last = f.expressions.blinkLeft;
    }
    assert.ok(max > 0.8, `blink peak ${max}`);   // frames rarely land exactly on the peak
    assert.ok(last <= 1);
});

test('mouth amplitude drives the aa viseme; going IDLE (stop) releases it to zero', () => {
    const core = makeCore();
    core.handleStateChange('RESPONDING');
    core.handleExternalMouthControl(true);
    let f;
    for (let i = 0; i < 90; i++) { core.handleMouthAmplitude(0.8); f = core.update(DT); }
    assert.ok(f.expressions.aa > 0.3, `aa ${f.expressions.aa}`);
    core.handleExternalMouthControl(false);
    core.handleStateChange('IDLE');                // MouthSync.stop(): the real end-of-speech path
    f = run(core, 1);
    assert.ok(f.expressions.aa < 0.02 && f.expressions.ih < 0.02, `aa ${f.expressions.aa}`);
});

test('a stream of zero amplitudes also releases the mouth', () => {
    const core = makeCore();
    core.handleExternalMouthControl(true);
    for (let i = 0; i < 60; i++) { core.handleMouthAmplitude(0.8); core.update(DT); }
    core.handleExternalMouthControl(false);
    let f;
    for (let i = 0; i < 90; i++) { core.handleMouthAmplitude(0); f = core.update(DT); }
    assert.ok(f.expressions.aa < 0.02, `aa ${f.expressions.aa}`);
});

test('an LLM gesture moves the arm, then returns it exactly to rest', () => {
    const core = makeCore();
    run(core, 0.1);
    core.handleComplexIntent({ gesture: 'wave' });
    const mid = run(core, 1.5);
    assert.notDeepEqual(mid.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.ok(mid.bones.rightUpperArm[2] < 40, 'arm raised from hanging');
    const after = run(core, 4);
    assert.deepEqual(after.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.deepEqual(after.bones.rightLowerArm, REST_POSE.rightLowerArm);
});

test('an unknown gesture name is ignored without throwing', () => {
    const core = makeCore();
    assert.doesNotThrow(() => core.handleComplexIntent({ gesture: 'moonwalk' }));
    assert.deepEqual(run(core, 0.5).bones.rightUpperArm, REST_POSE.rightUpperArm);
});

test('head gestures add to the sway instead of replacing it', () => {
    const a = makeCore();
    const b = makeCore();
    run(a, 0.3); run(b, 0.3);
    b.handleComplexIntent({ gesture: 'nod' });
    const fa = run(a, 0.35);
    const fb = run(b, 0.35);
    assert.ok(fb.bones.head[0] - fa.bones.head[0] > 3, `nod added ${fb.bones.head[0] - fa.bones.head[0]} deg`);
});

test('actionHints fall back to a default gesture, at most once per 20 s', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), true);
    run(core, 5);   // gesture finished, player cooldown (6 s) also passed soon after
    run(core, 2);
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), false, 'hint cooldown still running');
    run(core, 14);
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), true, 'allowed again after 20 s');
});

test('an explicit gesture wins over the hint default', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true }, gesture: 'nod' });
    assert.equal(core.player.isActive('nod'), true);
    assert.equal(core.player.isActive('fidget_hands'), false);
});

test('false hints and intents without hints do nothing', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 0.8 }, actionHints: { shy: false } });
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 0.8 } });
    core.handleComplexIntent(null);
    core.handleComplexIntent({});
    assert.deepEqual(core.player.activeNames(), []);
});

test('cursor influence turns the head and the eyes', () => {
    const a = makeCore();
    const b = makeCore();
    b.setCursorInfluence({ [PARAM_IDS.ANGLE_X]: 10, [PARAM_IDS.EYE_BALL_X]: 0.5 });
    const fa = run(a, 0.5);
    const fb = run(b, 0.5);
    assert.ok(Math.abs(fb.bones.head[1] - fa.bones.head[1]) > 4, 'head yaw changed');
    assert.ok(Math.abs(fb.lookAt.yaw - fa.lookAt.yaw) > 30, 'eyes moved');
});

test('gaze is clamped to the lookAt input range', () => {
    const core = makeCore();
    core.setCursorInfluence({ [PARAM_IDS.EYE_BALL_X]: 5, [PARAM_IDS.EYE_BALL_Y]: -5 });
    const f = run(core, 0.5);
    assert.ok(Math.abs(f.lookAt.yaw) <= 90 && Math.abs(f.lookAt.pitch) <= 90);
});

test('zero and huge time steps never produce NaN or Infinity', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'excited', intensity: 1 }, gesture: 'clap' });
    assert.ok(allFinite(core.update(0)));
    assert.ok(allFinite(core.update(5)));
    assert.ok(allFinite(core.update(0.0001)));
});

test('an unknown emotion label is treated as neutral, not an error', () => {
    const core = makeCore();
    assert.doesNotThrow(() => core.handleComplexIntent({ emotion: { label: 'zzz', intensity: 'high' } }));
    assert.ok(allFinite(run(core, 0.5)));
});

test('a gesture this model has disabled is ignored, even though the LLM may still ask for it', () => {
    const { wave: _removed, ...withoutWave } = GESTURES;
    const core = seeded(() => new VrmAvatarCore({ gesturePlayer: new GesturePlayer(withoutWave) }));
    assert.doesNotThrow(() => core.handleComplexIntent({ gesture: 'wave' }));
    assert.deepEqual(core.player.activeNames(), []);
    assert.deepEqual(run(core, 3).bones.rightUpperArm, REST_POSE.rightUpperArm);
});

test('a custom gesture player (e.g. a different cooldown) can be injected', () => {
    const core = seeded(() => new VrmAvatarCore({ gesturePlayer: new GesturePlayer(undefined, { cooldownSec: 0 }) }));
    core.handleComplexIntent({ gesture: 'nod' });
    core.handleComplexIntent({ gesture: 'wave' });
    assert.equal(core.player.isActive('wave'), true);
});

// ── Review fix: the app delivers the emotion beat (with actionHints) and the LLM's
// gesture as two separate intents; the explicit gesture must win. ──────────────

test('the real two-intent sequence: the LLM gesture replaces a hint-started one', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } }); // zero beat
    assert.equal(core.player.isActive('fidget_hands'), true, 'the hint default started first');
    core.handleComplexIntent({ gesture: 'wave' });                                                       // then the LLM gesture
    assert.equal(core.player.isActive('wave'), true, 'the explicit gesture plays');
    run(core, 0.6);
    assert.equal(core.player.isActive('fidget_hands'), false, 'the hint gesture was replaced');
});

test('an explicit gesture is not rejected by the cooldown of a hint-started gesture, even seconds later', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    run(core, 2.4);                                                    // gestureAt 0.4 of a 6 s reply
    core.handleComplexIntent({ gesture: 'wave' });
    assert.equal(core.player.isActive('wave'), true);

    const late = makeCore();
    late.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    run(late, 4.5);                                                    // hint gesture (3.6 s) finished; player cooldown (6 s) still running
    assert.equal(late.player.isActive('fidget_hands'), false);
    late.handleComplexIntent({ gesture: 'wave' });
    assert.equal(late.player.isActive('wave'), true, 'a late explicit gesture is not blocked by the cooldown of the hint gesture');
});

test('after an explicit gesture, hint defaults stay quiet for the next 20 s (one gesture per reply)', () => {
    const core = makeCore();
    core.handleComplexIntent({ gesture: 'nod' });
    run(core, 8); // past the 6 s player cooldown, inside the 20 s hint window
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), false);
});

test('suppressHintGesture on an intent skips the hint default', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true }, suppressHintGesture: true });
    assert.deepEqual(core.player.activeNames(), []);
});
