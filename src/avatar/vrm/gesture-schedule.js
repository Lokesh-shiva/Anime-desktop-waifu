/**
 * Schedules one gesture against the speech timeline, using the same rule as
 * the emotion-arc beats in renderer.js: a beat that is clearly in the past
 * (more than 150 ms) is skipped, one that is within the grace window fires
 * immediately, and any other fires after the remaining delay.
 *
 * Kept as a pure function so it can be tested without a DOM or real timers.
 *
 * @param {{name: string, at: number}|null} gesture  `at` is a fraction of the duration
 * @param {number} durationMs   speech duration the fraction is measured against
 * @param {number} elapsedMs    time already elapsed on that timeline
 * @param {(name: string) => void} send
 * @param {(fn: Function, ms: number) => any} [setTimer=setTimeout]
 * @returns {any} the timer handle, or null when nothing was scheduled
 */
/**
 * Reading-speed estimate of how long a reply takes to say, used to time
 * gestures when voice is off and no real audio duration will ever arrive.
 * @param {string} text
 * @returns {number} milliseconds, clamped to 1.5 s .. 12 s
 */
export function estimateSpeechMs(text) {
    const length = typeof text === 'string' ? text.length : 0;
    return Math.min(12000, Math.max(1500, length * 55));
}

export function scheduleGesture(gesture, durationMs, elapsedMs, send, setTimer = setTimeout) {
    if (!gesture || typeof gesture.name !== 'string') return null;
    const delay = gesture.at * durationMs - elapsedMs;
    if (!Number.isFinite(delay) || delay < -150) return null;
    if (delay <= 0) {
        send(gesture.name);
        return null;
    }
    return setTimer(() => send(gesture.name), delay);
}
