import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
    EMOTION_EXPRESSIONS, EMOTION_LABELS, emotionToExpressions, lingerSeconds,
} from '../../src/avatar/vrm/vrm-emotion-map.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Labels the LLM is told it may use, read from the real prompt text. */
function promptLabels() {
    const text = readFileSync(join(root, 'src', 'llm', 'llm-interface.js'), 'utf8');
    const m = text.match(/Valid labels:([\s\S]*?)\n- Pick labels/);
    assert.ok(m, 'could not find the "Valid labels:" list in llm-interface.js');
    return m[1].split(/[,\s]+/).filter(Boolean);
}

test('every label the LLM prompt offers has an expression mapping', () => {
    const labels = promptLabels();
    assert.ok(labels.length >= 25, `parsed ${labels.length} labels`);
    for (const label of labels) {
        assert.ok(EMOTION_LABELS.includes(label), `missing label "${label}"`);
    }
});

test('every label yields a full, bounded weight set', () => {
    for (const label of EMOTION_LABELS) {
        const w = emotionToExpressions(label, 1);
        assert.deepEqual(Object.keys(w).sort(), [...EMOTION_EXPRESSIONS].sort(), label);
        for (const v of Object.values(w)) assert.ok(v >= 0 && v <= 0.9, `${label}: ${v}`);
    }
});

test('neutral and unknown labels are all zeros', () => {
    for (const label of ['neutral', 'not-a-label', '', null, undefined]) {
        assert.ok(Object.values(emotionToExpressions(label, 1)).every((v) => v === 0), String(label));
    }
});

test('intensity scales the weights and is clamped to 0..1', () => {
    const half = emotionToExpressions('happy', 0.5).happy;
    const full = emotionToExpressions('happy', 1).happy;
    assert.ok(half > 0 && half < full);
    assert.equal(emotionToExpressions('happy', 7).happy, full);
    assert.equal(emotionToExpressions('happy', -3).happy, 0);
    assert.equal(emotionToExpressions('happy', NaN).happy, emotionToExpressions('happy', 0.8).happy);
});

test('labels are matched case-insensitively', () => {
    assert.deepEqual(emotionToExpressions('HAPPY', 1), emotionToExpressions('happy', 1));
});

test('linger times mirror the Live2D controller and default sensibly', () => {
    assert.equal(lingerSeconds('longing'), 8);
    assert.equal(lingerSeconds('surprised'), 1.2);
    assert.equal(lingerSeconds('neutral'), 0);
    assert.equal(lingerSeconds('menacing'), 3); // not listed -> default
});
