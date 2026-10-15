/**
 * Ready watchdog for the 3D avatar window (main process, CommonJS).
 *
 * Every other failure path (bad model file, WebGL failure) runs inside the
 * window's own entry module. If that module never evaluates (a missing
 * dependency, a bad import path, a syntax error) nothing would ever report,
 * and the user would be left with an empty transparent window. The main
 * process therefore expects a "ready" signal and falls back to Live2D if it
 * does not arrive, or if the page itself fails to load or crashes.
 *
 * Pure and timer-injectable so it can be unit-tested.
 */

/**
 * @param {{timeoutMs: number, onFail: (reason: string) => void,
 *          setTimer?: Function, clearTimer?: Function}} options
 * @returns {{ready: () => boolean, fail: (reason: string) => void, cancel: () => void}}
 */
function createReadyWatchdog({ timeoutMs, onFail, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let settled = false;

    const handle = setTimer(() => {
        if (settled) return;
        settled = true;
        onFail(`the 3D avatar did not report ready within ${Math.round(timeoutMs / 1000)} s`);
    }, timeoutMs);

    return {
        /** The window reported ready. @returns {boolean} false if already failed or cancelled */
        ready() {
            if (settled) return false;
            settled = true;
            clearTimer(handle);
            return true;
        },
        /** The page failed to load or crashed: report immediately, once. */
        fail(reason) {
            if (settled) return;
            settled = true;
            clearTimer(handle);
            onFail(reason);
        },
        /** The window was closed or replaced: stop without reporting. */
        cancel() {
            if (settled) return;
            settled = true;
            clearTimer(handle);
        },
    };
}

module.exports = { createReadyWatchdog };
