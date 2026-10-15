/**
 * Forward-kinematics checks: at its signature pose, does each gesture put the
 * hands / head where the gesture name promises, on the real VRoid skeleton?
 * Distances are in metres. Tolerances are deliberately generous (landmarks are
 * approximate); the preview page is the final judge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, palm, faceLandmark, landmark, dist } from '../helpers/fk.mjs';
import { GESTURES } from '../../src/avatar/vrm/gesture-library.js';
import { sampleGesture } from '../../src/avatar/vrm/gesture-player.js';
import { REST_POSE, ADDITIVE_REGIONS, regionOf } from '../../src/avatar/vrm/vrm-pose-config.js';

/** Full-weight pose of a gesture at normalized time u, merged over the rest pose. */
function poseAt(name, u = GESTURES[name].peak ?? 0) {
    const bones = {};
    for (const [b, e] of Object.entries(REST_POSE)) bones[b] = e.slice();
    for (const [bone, euler] of Object.entries(sampleGesture(GESTURES[name], u))) {
        const base = bones[bone] ?? [0, 0, 0];
        bones[bone] = ADDITIVE_REGIONS.has(regionOf(bone))
            ? [base[0] + euler[0], base[1] + euler[1], base[2] + euler[2]]
            : euler;
    }
    return solve(bones);
}

const REST = solve(REST_POSE);
const restHead = REST.head.pos;
const near = (a, b, tol, msg) => assert.ok(dist(a, b) <= tol, `${msg}: ${dist(a, b).toFixed(3)} m > ${tol} m`);

test('rest pose: arms hang by the sides, palms below the hips', () => {
    assert.ok(palm(REST, 'left')[1] < REST.hips.pos[1], 'left palm below hips');
    assert.ok(palm(REST, 'right')[1] < REST.hips.pos[1], 'right palm below hips');
    assert.ok(Math.abs(palm(REST, 'left')[0]) < 0.30, 'left palm close to the body');
});

test('wave: right palm rises above the shoulder, beside the head', () => {
    const s = poseAt('wave');
    assert.ok(palm(s, 'right')[1] > s.rightUpperArm.pos[1] + 0.12, 'above shoulder');
    assert.ok(palm(s, 'right')[0] < -0.15, 'out to the right side');
});

test('wave_goodbye: right palm rises above the shoulder', () => {
    const s = poseAt('wave_goodbye');
    assert.ok(palm(s, 'right')[1] > s.rightUpperArm.pos[1] + 0.12);
});

test('hand_to_chin: right palm reaches the chin', () => {
    const s = poseAt('hand_to_chin');
    near(palm(s, 'right'), faceLandmark(s, 'chin'), 0.10, 'palm to chin');
});

test('cover_mouth: right palm reaches the mouth', () => {
    const s = poseAt('cover_mouth');
    near(palm(s, 'right'), faceLandmark(s, 'mouth'), 0.10, 'palm to mouth');
});

test('hair_tuck: right palm reaches the right ear', () => {
    const s = poseAt('hair_tuck');
    near(palm(s, 'right'), faceLandmark(s, 'rightEar'), 0.12, 'palm to right ear');
});

test('facepalm: right palm reaches the eyes', () => {
    const s = poseAt('facepalm');
    near(palm(s, 'right'), faceLandmark(s, 'eyes'), 0.12, 'palm to eyes');
});

test('hand_on_hip: right palm sits at the side of the hip', () => {
    const s = poseAt('hand_on_hip');
    near(palm(s, 'right'), [s.hips.pos[0] - 0.19, s.hips.pos[1] + 0.04, s.hips.pos[2]], 0.10, 'palm to hip');
});

test('point: the right index fingertip is well forward of the body', () => {
    const s = poseAt('point');
    const tip = landmark(s, 'rightIndexDistal', [-0.03, 0, 0]);
    assert.ok(tip[2] > 0.28, `index tip z = ${tip[2].toFixed(3)}`);
});

test('point: the arm is held out forward at about shoulder height, not hanging or flung sideways', () => {
    const s = poseAt('point');
    const shoulder = s.rightUpperArm.pos;
    const elbow = s.rightLowerArm.pos;
    const p = palm(s, 'right');
    const upper = [elbow[0] - shoulder[0], elbow[1] - shoulder[1], elbow[2] - shoulder[2]];
    const fore = [p[0] - elbow[0], p[1] - elbow[1], p[2] - elbow[2]];
    const cos = (upper[0] * fore[0] + upper[1] * fore[1] + upper[2] * fore[2]) / (Math.hypot(...upper) * Math.hypot(...fore));
    assert.ok(cos > 0.5, `arm roughly straight (cos ${cos.toFixed(2)})`);
    assert.ok(p[2] > 0.35, `hand well forward (z ${p[2].toFixed(2)})`);
    assert.ok(Math.abs(p[1] - shoulder[1]) < 0.12, `hand near shoulder height (dy ${(p[1] - shoulder[1]).toFixed(2)})`);
    assert.ok(Math.abs(p[0] - shoulder[0]) < 0.20, `not flung sideways (dx ${(p[0] - shoulder[0]).toFixed(2)})`);
});

test('peace_sign: right palm is raised beside the face', () => {
    const s = poseAt('peace_sign');
    near(palm(s, 'right'), [-0.2, 1.45, 0.2], 0.12, 'palm to cheek height');
});

test('clap: both palms meet in front of the chest', () => {
    const s = poseAt('clap');
    near(palm(s, 'left'), palm(s, 'right'), 0.08, 'palm to palm');
    assert.ok(palm(s, 'left')[2] > 0.15, 'in front of the body');
});

test('hug_self: each palm lands on the opposite upper arm', () => {
    const s = poseAt('hug_self');
    near(palm(s, 'right'), [0.16, 1.22, 0.14], 0.12, 'right palm to left arm');
    near(palm(s, 'left'), [-0.16, 1.14, 0.19], 0.12, 'left palm to right arm');
});

test('arms_crossed: palms land near the opposite elbows, in front of the chest', () => {
    const s = poseAt('arms_crossed');
    assert.ok(palm(s, 'right')[0] > 0.05, 'right palm crossed to the left side');
    assert.ok(palm(s, 'left')[0] < -0.05, 'left palm crossed to the right side');
    assert.ok(palm(s, 'right')[2] > 0.08 && palm(s, 'left')[2] > 0.08, 'in front');
});

test('hands_behind_back: both palms are behind the hips', () => {
    const s = poseAt('hands_behind_back');
    assert.ok(palm(s, 'left')[2] < -0.06, `left z ${palm(s, 'left')[2].toFixed(3)}`);
    assert.ok(palm(s, 'right')[2] < -0.06, `right z ${palm(s, 'right')[2].toFixed(3)}`);
});

test('fidget_hands: hands meet low in front of the hips', () => {
    const s = poseAt('fidget_hands');
    near(palm(s, 'left'), palm(s, 'right'), 0.12, 'hands together');
    assert.ok(palm(s, 'left')[2] > 0.08, 'in front of the body');
});

test('shrug: shoulders rise and the hands are out to the sides and forward', () => {
    const s = poseAt('shrug');
    assert.ok(s.leftUpperArm.pos[1] > REST.leftUpperArm.pos[1] + 0.02, 'left shoulder up');
    assert.ok(s.rightUpperArm.pos[1] > REST.rightUpperArm.pos[1] + 0.02, 'right shoulder up');
    assert.ok(palm(s, 'left')[0] > 0.30 && palm(s, 'right')[0] < -0.30, 'hands out to the sides');
    assert.ok(palm(s, 'left')[2] > 0.05 && palm(s, 'right')[2] > 0.05, 'hands forward');
    assert.ok(s.leftLowerArm.pos[0] < 0.25, 'elbows tucked near the body');
});

test('bow: the head drops and moves well forward', () => {
    const s = poseAt('bow');
    assert.ok(s.head.pos[1] < restHead[1] - 0.03, 'head lower');
    assert.ok(s.head.pos[2] > restHead[2] + 0.15, 'head forward');
});

test('lean_forward: the head moves toward the viewer', () => {
    const s = poseAt('lean_forward');
    assert.ok(s.head.pos[2] > restHead[2] + 0.05, `dz ${(s.head.pos[2] - restHead[2]).toFixed(3)}`);
});

test('nod, shake_head and head_tilt keep the head position (rotation only)', () => {
    for (const name of ['nod', 'shake_head', 'head_tilt']) {
        const s = poseAt(name);
        near(s.head.pos, restHead, 0.03, `${name} head moved`);
    }
});
