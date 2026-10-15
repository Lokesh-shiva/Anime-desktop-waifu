import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleGesture, estimateSpeechMs } from '../../src/avatar/vrm/gesture-schedule.js';

test('speech estimate: 55 ms per character, clamped to 1.5 s .. 12 s', () => {
    assert.equal(estimateSpeechMs(''), 1500);
    assert.equal(estimateSpeechMs('hi'), 1500);
    assert.equal(estimateSpeechMs('x'.repeat(100)), 5500);
    assert.equal(estimateSpeechMs('x'.repeat(5000)), 12000);
    assert.equal(estimateSpeechMs(null), 1500);
    assert.equal(estimateSpeechMs(undefined), 1500);
});

function harness() {
    const sent = [];
    const timers = [];
    return {
        sent,
        timers,
        send: (name) => sent.push(name),
        setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    };
}

test('a future gesture is scheduled after at * duration', () => {
    const h = harness();
    const id = scheduleGesture({ name: 'wave', at: 0.5 }, 4000, 0, h.send, h.setTimer);
    assert.equal(id, 1);
    assert.equal(h.timers[0].ms, 2000);
    assert.deepEqual(h.sent, []);
    h.timers[0].fn();
    assert.deepEqual(h.sent, ['wave']);
});

test('elapsed time is subtracted when rescheduling against real audio', () => {
    const h = harness();
    scheduleGesture({ name: 'nod', at: 0.5 }, 4000, 500, h.send, h.setTimer);
    assert.equal(h.timers[0].ms, 1500);
});

test('a gesture just inside the 150 ms grace window fires immediately', () => {
    const h = harness();
    const id = scheduleGesture({ name: 'nod', at: 0.5 }, 4000, 2100, h.send, h.setTimer);
    assert.equal(id, null);
    assert.deepEqual(h.sent, ['nod']);
    assert.equal(h.timers.length, 0);
});

test('a gesture clearly in the past is dropped', () => {
    const h = harness();
    assert.equal(scheduleGesture({ name: 'nod', at: 0.1 }, 4000, 3000, h.send, h.setTimer), null);
    assert.deepEqual(h.sent, []);
    assert.equal(h.timers.length, 0);
});

test('no gesture, a malformed gesture or a bad duration schedules nothing', () => {
    const h = harness();
    assert.equal(scheduleGesture(null, 4000, 0, h.send, h.setTimer), null);
    assert.equal(scheduleGesture({ at: 0.5 }, 4000, 0, h.send, h.setTimer), null);
    assert.equal(scheduleGesture({ name: 'wave', at: 0.5 }, NaN, 0, h.send, h.setTimer), null);
    assert.deepEqual(h.sent, []);
    assert.equal(h.timers.length, 0);
});
