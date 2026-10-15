import test from 'node:test';
import assert from 'node:assert/strict';
import {
    REGIONS, REGION_NAMES, HUMANOID_BONES, regionOf, ADDITIVE_REGIONS,
    REST_POSE, JOINT_LIMITS, DEFAULT_LIMIT, HEAD_AXES, HEAD_NECK_SPLIT, LOOKAT_AXES, LOOKAT_INPUT_DEG,
} from '../../src/avatar/vrm/vrm-pose-config.js';
import { VrmCapabilityRegistry } from '../../src/avatar/vrm/vrm-capabilities.js';
import { skeleton } from '../helpers/fk.mjs';

test('the humanoid has 55 unique bones and every bone belongs to exactly one region', () => {
    assert.equal(HUMANOID_BONES.length, 55);
    assert.equal(new Set(HUMANOID_BONES).size, 55);
    for (const bone of HUMANOID_BONES) assert.ok(regionOf(bone), bone);
    const regionCount = Object.values(REGIONS).reduce((n, bones) => n + bones.length, 0);
    assert.equal(regionCount, 55);
});

test('regionOf returns null for unknown bones', () => {
    assert.equal(regionOf('tail'), null);
    assert.equal(regionOf(undefined), null);
});

test('only head and torso gestures are additive', () => {
    assert.deepEqual([...ADDITIVE_REGIONS].sort(), ['head', 'torso']);
    assert.ok(REGION_NAMES.includes('head') && REGION_NAMES.includes('torso'));
});

test('the rest pose only names real bones, stays inside joint limits, and lowers both arms', () => {
    for (const [bone, euler] of Object.entries(REST_POSE)) {
        assert.ok(HUMANOID_BONES.includes(bone), `unknown rest bone ${bone}`);
        const limits = JOINT_LIMITS[bone] ?? DEFAULT_LIMIT;
        ['x', 'y', 'z'].forEach((axis, i) => {
            assert.ok(euler[i] >= limits[axis][0] && euler[i] <= limits[axis][1], `${bone} ${axis}=${euler[i]}`);
        });
    }
    assert.ok(REST_POSE.leftUpperArm[2] < -45, 'left arm hangs down (negative Z)');
    assert.ok(REST_POSE.rightUpperArm[2] > 45, 'right arm hangs down (positive Z)');
});

test('right-side limits mirror the left side', () => {
    for (const bone of ['UpperArm', 'LowerArm', 'Hand', 'Shoulder']) {
        const l = JOINT_LIMITS[`left${bone}`];
        const r = JOINT_LIMITS[`right${bone}`];
        assert.deepEqual(r.x, l.x, `${bone} x`);
        assert.deepEqual(r.y, [-l.y[1], -l.y[0]], `${bone} y`);
        assert.deepEqual(r.z, [-l.z[1], -l.z[0]], `${bone} z`);
    }
});

test('the skeleton fixture contains every bone the rest pose uses', () => {
    for (const bone of Object.keys(REST_POSE)) assert.ok(skeleton[bone], `fixture missing ${bone}`);
});

test('axis conventions are explicit signs and the head/neck split sums to 1', () => {
    for (const v of [...Object.values(HEAD_AXES), ...Object.values(LOOKAT_AXES)]) assert.ok(v === 1 || v === -1);
    assert.equal(HEAD_NECK_SPLIT.head + HEAD_NECK_SPLIT.neck, 1);
    assert.ok(LOOKAT_INPUT_DEG > 0);
});

test('the VRM capability registry matches the duck-typed interface the animators use', () => {
    const registry = new VrmCapabilityRegistry();
    const caps = registry.getCapabilities();
    for (const flag of ['hasBlink', 'hasEyeBallXY', 'hasAngleX', 'hasAngleY', 'hasAngleZ', 'hasBodyAngleX', 'hasHeadAngle']) {
        assert.equal(caps[flag], true, flag);
    }
    assert.equal(caps.hasBreath, false, 'MotionEngine owns breathing');
    assert.equal(registry.hasParam('Param20'), false, 'Live2D-only params never exist');
    assert.equal(registry.hasExpression('anything'), false);
});
