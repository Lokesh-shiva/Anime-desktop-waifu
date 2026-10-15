/**
 * Gesture player — pure math, no rendering, no timers.
 *
 * Call play(name) to start a gesture and update(dt) once per frame. update()
 * returns, for every bone currently owned by a gesture:
 *   { [bone]: { euler: [x, y, z] degrees, weight: 0..1 } }
 * The caller blends:  final = base * (1 - weight) + euler * weight   (absolute)
 * or                  final = base + euler * weight                  (additive)
 * (see ADDITIVE_REGIONS in vrm-pose-config.js).
 *
 * Rules:
 * - A gesture that claims a body region another gesture holds fades that older
 *   gesture out quickly (SUPERSEDE_FADE seconds) while the new one fades in.
 * - A cooldown stops gestures from stacking back to back.
 * - The clock is advanced only by update(dt), so behaviour is deterministic.
 */

import { GESTURES, DEFAULT_FADE_IN, DEFAULT_FADE_OUT } from './gesture-library.js';

const SUPERSEDE_FADE = 0.25;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const c = clamp01(x); return c * c * (3 - 2 * c); };

/** Interpolate one bone's euler through the keys that mention it. */
function sampleBone(keys, bone, u) {
    let prev = null;
    let next = null;
    for (const k of keys) {
        const pose = k.pose[bone];
        if (!pose) continue;
        if (k.t <= u) prev = { t: k.t, pose };
        if (k.t >= u && !next) next = { t: k.t, pose };
    }
    if (!prev) return next.pose.slice();
    if (!next || next.t === prev.t) return prev.pose.slice();
    const s = smooth((u - prev.t) / (next.t - prev.t));
    return [
        prev.pose[0] + (next.pose[0] - prev.pose[0]) * s,
        prev.pose[1] + (next.pose[1] - prev.pose[1]) * s,
        prev.pose[2] + (next.pose[2] - prev.pose[2]) * s,
    ];
}

/** Sample every bone of a gesture at normalized time u (0..1). */
export function sampleGesture(def, u) {
    const bones = new Set();
    for (const k of def.keys) for (const b of Object.keys(k.pose)) bones.add(b);
    const out = {};
    for (const b of bones) out[b] = sampleBone(def.keys, b, clamp01(u));
    return out;
}

export class GesturePlayer {
    /**
     * @param {Object} [library=GESTURES]
     * @param {{cooldownSec?: number}} [options]
     */
    constructor(library = GESTURES, { cooldownSec = 6 } = {}) {
        this.library = library;
        this.cooldownSec = cooldownSec;
        this._clock = 0;
        this._lastStart = -Infinity;
        this._active = [];
    }

    /**
     * Start a gesture.
     * @param {string} name
     * @param {{amplitude?: number, force?: boolean}} [options]
     * @returns {boolean} true when the gesture started
     */
    play(name, { amplitude = 1, force = false } = {}) {
        const def = this.library[name];
        if (!def) return false;
        if (!force && this._clock - this._lastStart < this.cooldownSec) return false;

        for (const other of this._active) {
            if (other.def.mask.some((r) => def.mask.includes(r))) {
                const shortened = other.age + SUPERSEDE_FADE;
                if (shortened < other.endAge) {
                    other.endAge = shortened;
                    other.fadeOut = Math.min(other.fadeOut, SUPERSEDE_FADE);
                }
            }
        }

        this._active.push({
            name,
            def,
            age: 0,
            amplitude: clamp01(amplitude),
            fadeIn: def.fadeIn ?? DEFAULT_FADE_IN,
            fadeOut: def.fadeOut ?? DEFAULT_FADE_OUT,
            endAge: def.duration,
        });
        this._lastStart = this._clock;
        return true;
    }

    /** @returns {boolean} true while the named gesture is playing. */
    isActive(name) {
        return this._active.some((a) => a.name === name);
    }

    /** @returns {string[]} names of gestures currently playing. */
    activeNames() {
        return this._active.map((a) => a.name);
    }

    /**
     * Advance time and compute the per-bone output.
     * @param {number} dt seconds
     * @returns {Object<string, {euler: number[], weight: number}>}
     */
    update(dt) {
        this._clock += dt;
        const out = {};
        const finished = [];

        for (const inst of this._active) {
            inst.age += dt;
            const age = Math.min(inst.age, inst.endAge);
            const wIn = inst.fadeIn > 0 ? smooth(age / inst.fadeIn) : 1;
            const wOut = inst.fadeOut > 0 ? smooth((inst.endAge - age) / inst.fadeOut) : 1;
            const weight = Math.min(wIn, wOut) * inst.amplitude;
            const u = inst.def.duration > 0 ? inst.age / inst.def.duration : 1;
            const sampled = sampleGesture(inst.def, u);

            for (const [bone, euler] of Object.entries(sampled)) {
                const prev = out[bone];
                if (!prev) {
                    out[bone] = { euler, weight };
                } else {
                    // Newer instance layered over an older one still fading out.
                    const w = 1 - (1 - prev.weight) * (1 - weight);
                    const mix = (a, b) => (w > 0 ? (a * prev.weight * (1 - weight) + b * weight) / w : 0);
                    out[bone] = {
                        euler: [mix(prev.euler[0], euler[0]), mix(prev.euler[1], euler[1]), mix(prev.euler[2], euler[2])],
                        weight: w,
                    };
                }
            }
            if (inst.age >= inst.endAge) finished.push(inst);
        }

        // Finished gestures were emitted once at weight 0 above, so the caller
        // returns those bones exactly to base before they disappear.
        if (finished.length) this._active = this._active.filter((a) => !finished.includes(a));
        return out;
    }
}
