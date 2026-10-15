import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFrame, resetFrameWarnings } from '../../src/avatar/vrm/vrm-frame.js';

function mockVrm({ bones = [], expressions = [], lookAt = true } = {}) {
    const rotations = {};
    const values = {};
    return {
        rotations,
        values,
        humanoid: {
            getNormalizedBoneNode: (name) => (bones.includes(name)
                ? { rotation: { set: (x, y, z) => { rotations[name] = [x, y, z]; } } }
                : null),
        },
        expressionManager: {
            getExpression: (name) => (expressions.includes(name) ? {} : null),
            setValue: (name, v) => { values[name] = v; },
        },
        lookAt: lookAt ? { yaw: 0, pitch: 0 } : null,
    };
}

const FRAME = {
    expressions: { happy: 0.5, blinkLeft: 2, aa: -1 },
    bones: { head: [90, 0, 0], leftUpperArm: [0, 0, -75] },
    lookAt: { yaw: 10, pitch: -5 },
};

test('bone rotations are written in radians', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head', 'leftUpperArm'], expressions: ['happy', 'blinkLeft', 'aa'] });
    applyFrame(vrm, FRAME);
    assert.ok(Math.abs(vrm.rotations.head[0] - Math.PI / 2) < 1e-9);
    assert.ok(Math.abs(vrm.rotations.leftUpperArm[2] + 75 * Math.PI / 180) < 1e-9);
});

test('expression weights are clamped to 0..1', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head'], expressions: ['happy', 'blinkLeft', 'aa'] });
    applyFrame(vrm, FRAME);
    assert.equal(vrm.values.happy, 0.5);
    assert.equal(vrm.values.blinkLeft, 1);
    assert.equal(vrm.values.aa, 0);
});

test('lookAt yaw and pitch are passed through', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head'], expressions: ['happy'] });
    applyFrame(vrm, FRAME);
    assert.equal(vrm.lookAt.yaw, 10);
    assert.equal(vrm.lookAt.pitch, -5);
});

test('a missing bone or expression is skipped and warned about only once', () => {
    resetFrameWarnings();
    const warnings = [];
    const original = console.warn;
    console.warn = (m) => warnings.push(m);
    try {
        const vrm = mockVrm({ bones: ['head'], expressions: ['happy'] });
        applyFrame(vrm, FRAME);
        applyFrame(vrm, FRAME);
        applyFrame(vrm, FRAME);
    } finally {
        console.warn = original;
    }
    assert.ok(warnings.some((w) => w.includes('leftUpperArm')));
    assert.ok(warnings.some((w) => w.includes('blinkLeft')));
    assert.equal(warnings.filter((w) => w.includes('leftUpperArm')).length, 1, 'warned once per name');
});

test('a model without expressions or lookAt does not crash', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head', 'leftUpperArm'], lookAt: false });
    delete vrm.expressionManager;
    assert.doesNotThrow(() => applyFrame(vrm, FRAME));
});
