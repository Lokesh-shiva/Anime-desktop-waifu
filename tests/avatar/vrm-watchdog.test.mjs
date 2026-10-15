import test from 'node:test';
import assert from 'node:assert/strict';
import watchdogModule from '../../src/avatar/vrm/vrm-watchdog.js';

const { createReadyWatchdog } = watchdogModule;

/** Fake timers: nothing fires until the test calls fire(). */
function fakeTimers() {
    let next = 1;
    const timers = new Map();
    return {
        setTimer: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; },
        clearTimer: (id) => { timers.delete(id); },
        fire: () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } },
        pending: () => timers.size,
        lastMs: () => [...timers.values()].pop()?.ms,
    };
}

test('a timeout with no ready signal reports one failure', () => {
    const t = fakeTimers();
    const failures = [];
    createReadyWatchdog({ timeoutMs: 20000, onFail: (why) => failures.push(why), ...t });
    assert.equal(t.lastMs(), 20000);
    t.fire();
    t.fire();
    assert.equal(failures.length, 1);
    assert.match(failures[0], /20 s/);
});

test('ready() before the timeout cancels it: no failure ever', () => {
    const t = fakeTimers();
    const failures = [];
    const dog = createReadyWatchdog({ timeoutMs: 20000, onFail: (why) => failures.push(why), ...t });
    assert.equal(dog.ready(), true);
    assert.equal(t.pending(), 0, 'timer cleared');
    t.fire();
    assert.deepEqual(failures, []);
});

test('fail(reason) reports immediately, once, and stops the timer', () => {
    const t = fakeTimers();
    const failures = [];
    const dog = createReadyWatchdog({ timeoutMs: 20000, onFail: (why) => failures.push(why), ...t });
    dog.fail('page failed to load');
    dog.fail('again');
    t.fire();
    assert.deepEqual(failures, ['page failed to load']);
    assert.equal(t.pending(), 0);
});

test('ready() after a failure does nothing; fail() after ready does nothing', () => {
    const t = fakeTimers();
    const failures = [];
    const failed = createReadyWatchdog({ timeoutMs: 1, onFail: (w) => failures.push(w), ...t });
    failed.fail('x');
    assert.equal(failed.ready(), false);
    const ok = createReadyWatchdog({ timeoutMs: 1, onFail: (w) => failures.push(w), ...t });
    ok.ready();
    ok.fail('late');
    assert.deepEqual(failures, ['x']);
});

test('cancel() stops the watchdog without reporting', () => {
    const t = fakeTimers();
    const failures = [];
    const dog = createReadyWatchdog({ timeoutMs: 20000, onFail: (why) => failures.push(why), ...t });
    dog.cancel();
    dog.fail('too late');
    t.fire();
    assert.deepEqual(failures, []);
    assert.equal(t.pending(), 0);
});
