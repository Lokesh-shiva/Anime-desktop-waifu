/**
 * Per-model gesture overrides.
 *
 * A character's clothing changes how a gesture clips: a wide sleeve may need
 * the elbows moved out a few degrees that Emily's sweater did not. Instead of
 * editing the shared library, drop a file next to the model:
 *
 *   MyCharacter.vrm
 *   MyCharacter.gestures.json
 *
 *   {
 *     "hug_self":     { "poseDelta": { "rightUpperArm": [0, 6, 0], "leftUpperArm": [0, -6, 0] } },
 *     "arms_crossed": { "disabled": true }
 *   }
 *
 * poseDelta adds the given degrees to a bone in EVERY key that mentions it, so
 * oscillating gestures (wave, clap) keep their motion. "disabled" removes a
 * gesture for this model only; if the LLM asks for it anyway it is ignored.
 * An override that would break a joint limit is rejected with a warning and
 * the original gesture is kept.
 */

import { GESTURES, validateGesture } from './gesture-library.js';

/**
 * @param {Object} [library=GESTURES]
 * @param {Object|null} overrides parsed contents of the .gestures.json file
 * @returns {{library: Object, warnings: string[]}} a new library; the input is never mutated
 */
export function applyOverrides(library = GESTURES, overrides = null) {
    const warnings = [];
    const next = { ...library };
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
        if (overrides != null) warnings.push('overrides must be a JSON object keyed by gesture name');
        return { library: next, warnings };
    }

    for (const [name, patch] of Object.entries(overrides)) {
        const base = library[name];
        if (!base) { warnings.push(`${name}: no such gesture; override ignored`); continue; }
        if (!patch || typeof patch !== 'object') { warnings.push(`${name}: override must be an object`); continue; }

        if (patch.disabled === true) { delete next[name]; continue; }

        const delta = patch.poseDelta;
        if (delta == null) continue;
        if (typeof delta !== 'object' || Array.isArray(delta)) { warnings.push(`${name}: poseDelta must be an object`); continue; }

        const badDelta = Object.entries(delta).find(([, d]) =>
            !Array.isArray(d) || d.length !== 3 || d.some((n) => !Number.isFinite(n)));
        if (badDelta) { warnings.push(`${name}: poseDelta for "${badDelta[0]}" must be three finite numbers`); continue; }

        const patched = {
            ...base,
            keys: base.keys.map((k) => ({
                ...k,
                pose: Object.fromEntries(Object.entries(k.pose).map(([bone, euler]) => {
                    const d = delta[bone];
                    return [bone, d ? [euler[0] + d[0], euler[1] + d[1], euler[2] + d[2]] : euler];
                })),
            })),
        };

        const problems = validateGesture(name, patched);
        if (problems.length) {
            warnings.push(`${name}: override rejected (${problems[0]})`);
            continue;
        }
        next[name] = patched;
    }
    return { library: next, warnings };
}
