/**
 * Gesture library — pure data plus a validator and the LLM prompt block.
 *
 * A gesture is:
 *   gloss    one-line meaning shown to the LLM
 *   mask     body regions it owns (see REGIONS in vrm-pose-config.js)
 *   duration seconds
 *   fadeIn / fadeOut  envelope seconds (optional, defaults below)
 *   peak     0..1 time of the signature pose (used by tests and the preview page)
 *   keys     [{ t, pose }] — t is a fraction of duration; pose is
 *            { boneName: [xDeg, yDeg, zDeg] }. The first key (t = 0) must list
 *            every bone the gesture uses; later keys may list only the bones
 *            that change. Between keys values ease smoothly; before a bone's
 *            first key and after its last key the value holds.
 *
 * Pose values are ABSOLUTE for arms, hands and legs (T-pose = zeros) and are
 * ADDED to the procedural base for head and torso (see ADDITIVE_REGIONS).
 * Arm numbers below were solved with the forward-kinematics helper in
 * tests/helpers/fk.mjs so the hands really reach their targets on the VRoid
 * skeleton; tune them visually in the preview page if a model differs.
 */

import { REGIONS, REGION_NAMES, HUMANOID_BONES, regionOf, JOINT_LIMITS, DEFAULT_LIMIT } from './vrm-pose-config.js';

export const DEFAULT_FADE_IN = 0.35;
export const DEFAULT_FADE_OUT = 0.45;

/** Mirror a right-side [x, y, z] to the left side. */
const mirror = ([x, y, z]) => [x, -y, -z];

/**
 * Finger pose. Amounts run 0 (straight) to 1 (fully curled).
 * Curl is negative Z on the left hand and positive Z on the right.
 */
function hand(side, { thumb = 0.15, index = 0.2, middle = 0.2, ring = 0.2, little = 0.2 } = {}) {
    const sign = side === 'left' ? -1 : 1;
    const MAX = { Proximal: 75, Intermediate: 95, Distal: 60 };
    const pose = {};
    const amounts = { Index: index, Middle: middle, Ring: ring, Little: little };
    for (const [finger, a] of Object.entries(amounts)) {
        pose[`${side}${finger}Proximal`] = [0, 0, Math.round(sign * MAX.Proximal * a)];
        pose[`${side}${finger}Intermediate`] = [0, 0, Math.round(sign * MAX.Intermediate * a)];
        pose[`${side}${finger}Distal`] = [0, 0, Math.round(sign * MAX.Distal * a)];
    }
    pose[`${side}ThumbProximal`] = [0, 0, Math.round(sign * 30 * thumb)];
    pose[`${side}ThumbDistal`] = [0, 0, Math.round(sign * 30 * thumb)];
    return pose;
}

const OPEN = (side) => hand(side, { thumb: 0, index: 0, middle: 0, ring: 0, little: 0 });
const SOFT = (side) => hand(side, { thumb: 0.2, index: 0.25, middle: 0.3, ring: 0.35, little: 0.4 });

/** Arm pose entries for one side. */
function arm(side, upper, lower, wrist) {
    return {
        [`${side}UpperArm`]: upper,
        [`${side}LowerArm`]: lower,
        [`${side}Hand`]: wrist,
    };
}

const key = (t, pose) => ({ t, pose });

// ── Right-arm signature poses ────────────────────────────────────────────────
const WAVE_ARM = arm('right', [-52, 4, -20], [0, 84, 0], [-37, 15, 20]);
const WAVE = (uy, hz) => ({ rightUpperArm: [-52, uy, -20], rightHand: [-37, 15, hz] });

export const GESTURES = Object.freeze({
    // ── Phase 3 starter set ──────────────────────────────────────────────────
    wave: {
        gloss: 'greet',
        mask: ['rightArm', 'rightHand'],
        duration: 2.6, fadeIn: 0.4, fadeOut: 0.5, peak: 0,
        keys: [
            key(0.00, { ...WAVE_ARM, ...OPEN('right') }),
            key(0.15, WAVE(16, 45)),
            key(0.30, WAVE(-8, -5)),
            key(0.45, WAVE(16, 45)),
            key(0.60, WAVE(-8, -5)),
            key(0.75, WAVE(16, 45)),
            key(0.90, WAVE(4, 20)),
            key(1.00, WAVE(4, 20)),
        ],
    },
    nod: {
        gloss: 'agree',
        mask: ['head'],
        duration: 1.4, fadeIn: 0.15, fadeOut: 0.2, peak: 0.25,
        keys: [
            key(0.00, { head: [0, 0, 0], neck: [0, 0, 0] }),
            key(0.25, { head: [14, 0, 0], neck: [4, 0, 0] }),
            key(0.50, { head: [0, 0, 0], neck: [0, 0, 0] }),
            key(0.75, { head: [11, 0, 0], neck: [3, 0, 0] }),
            key(1.00, { head: [0, 0, 0], neck: [0, 0, 0] }),
        ],
    },
    head_tilt: {
        gloss: 'curious or soft',
        mask: ['head'],
        duration: 3.0, fadeIn: 0.6, fadeOut: 0.8, peak: 0.6,
        keys: [
            key(0.00, { head: [0, 0, 0], neck: [0, 0, 0] }),
            key(0.30, { head: [0, 4, 14], neck: [0, 0, 6] }),
            key(1.00, { head: [0, 4, 14], neck: [0, 0, 6] }),
        ],
    },
    hand_to_chin: {
        gloss: 'thinking',
        mask: ['head', 'rightArm', 'rightHand'],
        duration: 3.4, fadeIn: 0.6, fadeOut: 0.7, peak: 0.5,
        keys: [
            key(0.00, {
                ...arm('right', [-23, 34, 7], [-6, 136, -5], [-6, 14, -24]),
                ...hand('right', { thumb: 0.2, index: 0.1, middle: 0.5, ring: 0.6, little: 0.6 }),
                head: [0, 0, 0],
            }),
            key(0.50, { head: [6, 0, -6] }),
            key(1.00, { head: [3, 0, -4] }),
        ],
    },
    cover_mouth: {
        gloss: 'giggle or embarrassed',
        mask: ['head', 'torso', 'rightArm', 'rightHand'],
        duration: 2.4, fadeIn: 0.4, fadeOut: 0.5, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [-62, 29, 72], [0, 123, -2], [-42, 6, 7]),
                ...SOFT('right'),
                head: [6, 0, 5],
                spine: [0, 0, 0],
            }),
            key(0.20, { spine: [2.5, 0, 0] }),
            key(0.35, { spine: [-0.5, 0, 0] }),
            key(0.50, { spine: [2.5, 0, 0] }),
            key(0.65, { spine: [-0.5, 0, 0] }),
            key(0.80, { spine: [2, 0, 0] }),
            key(1.00, { spine: [0, 0, 0] }),
        ],
    },
    lean_forward: {
        gloss: 'interested, closer',
        mask: ['head', 'torso'],
        duration: 4.0, fadeIn: 0.8, fadeOut: 1.0, peak: 0.5,
        keys: [
            key(0.00, { spine: [0, 0, 0], chest: [0, 0, 0], upperChest: [0, 0, 0], head: [0, 0, 0] }),
            key(0.40, { spine: [9, 0, 0], chest: [6, 0, 0], upperChest: [3, 0, 0], head: [-7, 0, 0] }),
            key(1.00, { spine: [9, 0, 0], chest: [6, 0, 0], upperChest: [3, 0, 0], head: [-7, 0, 0] }),
        ],
    },

    // ── Phase 4 set ──────────────────────────────────────────────────────────
    shake_head: {
        gloss: 'no or disbelief',
        mask: ['head'],
        duration: 1.6, fadeIn: 0.15, fadeOut: 0.25, peak: 0.2,
        keys: [
            key(0.00, { head: [0, 0, 0], neck: [0, 0, 0] }),
            key(0.20, { head: [0, 18, 0], neck: [0, 6, 0] }),
            key(0.45, { head: [0, -18, 0], neck: [0, -6, 0] }),
            key(0.70, { head: [0, 14, 0], neck: [0, 5, 0] }),
            key(0.90, { head: [0, -6, 0], neck: [0, -2, 0] }),
            key(1.00, { head: [0, 0, 0], neck: [0, 0, 0] }),
        ],
    },
    shrug: {
        gloss: 'unsure, whatever',
        mask: ['head', 'leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 2.2, fadeIn: 0.3, fadeOut: 0.5, peak: 0.5,
        keys: [
            // Shoulders up, elbows tucked at the sides, forearms out and forward.
            key(0.00, {
                leftShoulder: [0, 0, 16], rightShoulder: [0, 0, -16],
                ...arm('right', [-1, -27, 89], [-18, 80, -5], [-8, 23, -20]),
                ...arm('left', mirror([-1, -27, 89]), mirror([-18, 80, -5]), mirror([-8, 23, -20])),
                head: [-2, 0, 6],
            }),
            key(1.00, {}),
        ],
    },
    hands_behind_back: {
        gloss: 'bashful or coy',
        mask: ['torso', 'leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 5.0, fadeIn: 0.8, fadeOut: 0.9, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [60, 0, 70], [8, 80, 5], [13, 17, 35]),
                ...arm('left', mirror([60, 0, 70]), mirror([8, 80, 5]), mirror([13, 17, 35])),
                ...SOFT('right'), ...SOFT('left'),
                chest: [0, 0, 0],
            }),
            key(0.50, { chest: [-3, 0, 0] }),
            key(1.00, { chest: [0, 0, 0] }),
        ],
    },
    hug_self: {
        gloss: 'comfort, vulnerable',
        mask: ['head', 'torso', 'leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 4.5, fadeIn: 0.8, fadeOut: 1.0, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [-40, 55, 100], [3, 103, 5], [-26, -6, 8]),
                ...arm('left', [-29, -43, -100], [12, -84, -6], [6, -7, 10]),
                ...SOFT('right'), ...SOFT('left'),
                head: [8, 0, -4], spine: [5, 0, 0],
            }),
            key(1.00, { head: [8, 0, -4], spine: [5, 0, 0] }),
        ],
    },
    clap: {
        gloss: 'delighted',
        mask: ['leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 2.0, fadeIn: 0.3, fadeOut: 0.4, peak: 0,
        keys: [
            // Elbows low and close; the swing is the forearms yawing apart and together.
            key(0.00, {
                ...arm('right', [-17, 23, 82], [0, 93, 0], [-10, -1, -1]),
                ...arm('left', [-17, -23, -81], [0, -92, 0], [0, 0, -1]),
                ...OPEN('right'), ...OPEN('left'),
            }),
            key(0.12, { rightUpperArm: [-17, 6, 82], leftUpperArm: [-17, -6, -81] }),
            key(0.24, { rightUpperArm: [-17, 23, 82], leftUpperArm: [-17, -23, -81] }),
            key(0.36, { rightUpperArm: [-17, 6, 82], leftUpperArm: [-17, -6, -81] }),
            key(0.48, { rightUpperArm: [-17, 23, 82], leftUpperArm: [-17, -23, -81] }),
            key(0.60, { rightUpperArm: [-17, 6, 82], leftUpperArm: [-17, -6, -81] }),
            key(0.72, { rightUpperArm: [-17, 23, 82], leftUpperArm: [-17, -23, -81] }),
            key(1.00, { rightUpperArm: [-17, 23, 82], leftUpperArm: [-17, -23, -81] }),
        ],
    },
    point: {
        gloss: 'look at that',
        mask: ['rightArm', 'rightHand'],
        duration: 2.6, fadeIn: 0.4, fadeOut: 0.5, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [27, 33, -46], [0, 76, -1], [-1, 11, 31]),
                ...hand('right', { thumb: 0.5, index: 0, middle: 1, ring: 1, little: 1 }),
            }),
            key(1.00, {}),
        ],
    },
    peace_sign: {
        gloss: 'playful, cheerful',
        mask: ['head', 'rightArm', 'rightHand'],
        duration: 2.6, fadeIn: 0.4, fadeOut: 0.5, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [-50, 8, 36], [-4, 100, 2], [38, 14, -27]),
                ...hand('right', { thumb: 0.6, index: 0, middle: 0, ring: 1, little: 1 }),
                head: [0, 0, 6],
            }),
            key(1.00, { head: [0, 0, 6] }),
        ],
    },
    bow: {
        gloss: 'thanks or respect',
        mask: ['head', 'torso'],
        duration: 2.6, fadeIn: 0.4, fadeOut: 0.6, peak: 0.5,
        keys: [
            key(0.00, { spine: [0, 0, 0], chest: [0, 0, 0], upperChest: [0, 0, 0], head: [0, 0, 0] }),
            key(0.35, { spine: [22, 0, 0], chest: [12, 0, 0], upperChest: [6, 0, 0], head: [8, 0, 0] }),
            key(0.65, { spine: [22, 0, 0], chest: [12, 0, 0], upperChest: [6, 0, 0], head: [8, 0, 0] }),
            key(1.00, { spine: [0, 0, 0], chest: [0, 0, 0], upperChest: [0, 0, 0], head: [0, 0, 0] }),
        ],
    },
    fidget_hands: {
        gloss: 'nervous, shy',
        mask: ['head', 'leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 3.6, fadeIn: 0.6, fadeOut: 0.7, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [26, 37, 68], [0, 82, 0], [18, 3, -29]),
                ...arm('left', [11, -19, -91], [0, -73, 5], [-23, 5, 0]),
                ...SOFT('right'), ...SOFT('left'),
                head: [7, 0, -4],
            }),
            key(0.25, { rightHand: [18, 3, -15], leftHand: [-23, 5, 10] }),
            key(0.50, { rightHand: [18, 3, -29], leftHand: [-23, 5, 0] }),
            key(0.75, { rightHand: [18, 3, -15], leftHand: [-23, 5, 10] }),
            key(1.00, { rightHand: [18, 3, -29], leftHand: [-23, 5, 0] }),
        ],
    },
    hair_tuck: {
        gloss: 'bashful, tucking hair',
        mask: ['head', 'rightArm', 'rightHand'],
        duration: 2.8, fadeIn: 0.5, fadeOut: 0.6, peak: 0.3,
        keys: [
            key(0.00, {
                ...arm('right', [-68, 6, 5], [-9, 134, -8], [-41, -1, 9]),
                ...SOFT('right'),
                head: [0, 0, 0],
            }),
            key(0.30, { rightHand: [-41, 12, 9], head: [0, 0, 6] }),
            key(0.55, { rightHand: [-41, -1, 9] }),
            key(1.00, { head: [0, 0, 4] }),
        ],
    },
    arms_crossed: {
        gloss: 'defensive or unimpressed',
        mask: ['leftArm', 'rightArm', 'leftHand', 'rightHand'],
        duration: 5.0, fadeIn: 0.8, fadeOut: 0.9, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [-46, 57, 100], [14, 83, 6], [35, 10, -2]),
                ...arm('left', [-48, -48, -100], [19, -70, -8], [-10, 0, -7]),
                ...SOFT('right'), ...SOFT('left'),
            }),
            key(1.00, {}),
        ],
    },
    hand_on_hip: {
        gloss: 'sassy, confident',
        mask: ['head', 'torso', 'rightArm', 'rightHand'],
        duration: 4.0, fadeIn: 0.7, fadeOut: 0.8, peak: 0,
        keys: [
            key(0.00, {
                ...arm('right', [51, -9, 85], [1, 97, -1], [-2, 0, -20]),
                ...hand('right', { thumb: 0.3, index: 0.5, middle: 0.5, ring: 0.5, little: 0.5 }),
                head: [0, 0, -5], chest: [0, 0, -3],
            }),
            key(1.00, { head: [0, 0, -5], chest: [0, 0, -3] }),
        ],
    },
    facepalm: {
        gloss: 'exasperated',
        mask: ['head', 'torso', 'rightArm', 'rightHand'],
        duration: 2.8, fadeIn: 0.4, fadeOut: 0.6, peak: 0.5,
        keys: [
            key(0.00, {
                ...arm('right', [-51, 56, 33], [-15, 108, -4], [-14, 13, -15]),
                ...OPEN('right'),
                head: [0, 0, 0], spine: [0, 0, 0],
            }),
            key(0.50, { head: [14, 0, 0], spine: [6, 0, 0] }),
            key(1.00, { head: [14, 0, 0], spine: [6, 0, 0] }),
        ],
    },
    wave_goodbye: {
        gloss: 'farewell',
        mask: ['head', 'rightArm', 'rightHand'],
        duration: 3.6, fadeIn: 0.5, fadeOut: 0.7, peak: 0.1,
        keys: [
            key(0.00, { ...WAVE_ARM, ...OPEN('right'), head: [0, 0, 0] }),
            key(0.10, { ...WAVE(14, 40), head: [8, 0, 0] }),
            key(0.22, { ...WAVE(-8, -5), head: [2, 0, 0] }),
            key(0.34, WAVE(14, 40)),
            key(0.46, WAVE(-8, -5)),
            key(0.58, WAVE(14, 40)),
            key(0.70, WAVE(-8, -5)),
            key(0.82, WAVE(10, 30)),
            key(1.00, WAVE(4, 20)),
        ],
    },
});

export const GESTURE_NAMES = Object.freeze(Object.keys(GESTURES));

export const GESTURE_GLOSS = Object.freeze(
    Object.fromEntries(GESTURE_NAMES.map((n) => [n, GESTURES[n].gloss]))
);

/** @returns {boolean} true when name is a known gesture. */
export function isValidGesture(name) {
    return typeof name === 'string' && Object.prototype.hasOwnProperty.call(GESTURES, name);
}

/**
 * Default gesture for an actionHints boolean, used when the LLM did not name a
 * gesture itself (small local models often ignore optional fields).
 */
export const HINT_DEFAULT_GESTURES = Object.freeze({
    shy: 'fidget_hands',
    embarrassed: 'cover_mouth',
    flustered: 'fidget_hands',
    grateful: 'bow',
    kind: 'head_tilt',
    hesitant: 'hair_tuck',
    peerForward: 'lean_forward',
});

/**
 * Prompt text appended to the system prompt. Tells the LLM about the two
 * optional JSON fields. Kept short: it is sent on every request.
 */
export function gesturePromptBlock() {
    const list = GESTURE_NAMES.map((n) => `${n} (${GESTURE_GLOSS[n]})`).join(', ');
    return [
        '',
        '',
        '━━ BODY LANGUAGE (optional) ━━',
        'Your JSON may also include two optional fields next to "actionHints":',
        `- "gesture": null, or exactly one of: ${list}.`,
        '  Use null most of the time. Pick a gesture only when it adds real meaning to what you are saying, never more than one.',
        '- "gestureAt": a number from 0.0 to 0.8 — when in your reply the gesture happens (0 = as you start speaking).',
    ].join('\n');
}

/**
 * Validate one gesture definition.
 * @returns {string[]} human-readable problems; empty when valid
 */
export function validateGesture(name, def) {
    const errors = [];
    const err = (msg) => errors.push(`${name}: ${msg}`);

    if (typeof def.gloss !== 'string' || !def.gloss) err('missing gloss');
    if (!Array.isArray(def.mask) || def.mask.length === 0) {
        err('mask must be a non-empty array');
    } else {
        for (const region of def.mask) {
            if (!REGION_NAMES.includes(region)) err(`unknown region "${region}" in mask`);
        }
    }
    if (!(def.duration > 0)) err('duration must be > 0');
    if (def.peak !== undefined && !(def.peak >= 0 && def.peak <= 1)) err('peak must be within 0..1');
    if (!Array.isArray(def.keys) || def.keys.length === 0) {
        err('keys must be a non-empty array');
        return errors;
    }
    if (def.keys[0].t !== 0) err('first key must be at t = 0');

    const firstKeyBones = new Set(Object.keys(def.keys[0].pose ?? {}));
    let prevT = -1;
    for (const k of def.keys) {
        if (!(k.t >= 0 && k.t <= 1)) err(`key t=${k.t} outside 0..1`);
        if (k.t < prevT) err(`keys out of order at t=${k.t}`);
        prevT = k.t;
        for (const [bone, euler] of Object.entries(k.pose ?? {})) {
            if (!HUMANOID_BONES.includes(bone)) { err(`unknown bone "${bone}"`); continue; }
            if (!firstKeyBones.has(bone)) err(`bone "${bone}" appears after t=0 but not in the first key`);
            const region = regionOf(bone);
            if (Array.isArray(def.mask) && !def.mask.includes(region)) {
                err(`bone "${bone}" is in region "${region}" which is not in the mask`);
            }
            if (!Array.isArray(euler) || euler.length !== 3 || euler.some((n) => !Number.isFinite(n))) {
                err(`bone "${bone}" pose must be three finite numbers`);
                continue;
            }
            const limits = JOINT_LIMITS[bone] ?? DEFAULT_LIMIT;
            ['x', 'y', 'z'].forEach((axis, i) => {
                const [lo, hi] = limits[axis];
                if (euler[i] < lo || euler[i] > hi) {
                    err(`bone "${bone}" ${axis}=${euler[i]} outside limit [${lo}, ${hi}]`);
                }
            });
        }
    }
    return errors;
}

/** @returns {string[]} problems across the whole library; empty when valid */
export function validateLibrary(library = GESTURES) {
    return Object.entries(library).flatMap(([name, def]) => validateGesture(name, def));
}

export { REGIONS };
