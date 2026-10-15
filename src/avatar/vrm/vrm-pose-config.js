/**
 * VRM pose configuration — the single place that knows about bone names,
 * body regions, the arms-down rest pose, joint limits and axis conventions.
 *
 * Conventions (all angles in DEGREES):
 * - Poses are local Euler angles [x, y, z] (three.js 'XYZ' order) on the VRM
 *   *normalized* humanoid rig, where the T-pose is all zeros.
 * - VRM 1.0 characters face +Z. The character's LEFT side is +X.
 * - Left arm in T-pose points +X. Z rotation lowers/raises it (negative Z =
 *   down on the left arm, positive Z = down on the right arm).
 */

const FINGER_SEGMENTS = {
    Thumb:  ['Metacarpal', 'Proximal', 'Distal'],
    Index:  ['Proximal', 'Intermediate', 'Distal'],
    Middle: ['Proximal', 'Intermediate', 'Distal'],
    Ring:   ['Proximal', 'Intermediate', 'Distal'],
    Little: ['Proximal', 'Intermediate', 'Distal'],
};

function fingerBones(side) {
    const out = [];
    for (const [finger, segs] of Object.entries(FINGER_SEGMENTS)) {
        for (const seg of segs) out.push(`${side}${finger}${seg}`);
    }
    return out;
}

const LEFT_FINGERS = fingerBones('left');
const RIGHT_FINGERS = fingerBones('right');

/** Body regions. A gesture declares which regions it owns (its mask). */
export const REGIONS = Object.freeze({
    head:      ['neck', 'head', 'leftEye', 'rightEye', 'jaw'],
    torso:     ['hips', 'spine', 'chest', 'upperChest'],
    leftArm:   ['leftShoulder', 'leftUpperArm', 'leftLowerArm'],
    rightArm:  ['rightShoulder', 'rightUpperArm', 'rightLowerArm'],
    leftHand:  ['leftHand', ...LEFT_FINGERS],
    rightHand: ['rightHand', ...RIGHT_FINGERS],
    legs: [
        'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
        'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
    ],
});

export const REGION_NAMES = Object.freeze(Object.keys(REGIONS));

export const HUMANOID_BONES = Object.freeze(Object.values(REGIONS).flat());

const BONE_TO_REGION = new Map();
for (const [region, bones] of Object.entries(REGIONS)) {
    for (const bone of bones) BONE_TO_REGION.set(bone, region);
}

/** @returns {string|null} region that owns this bone, or null for unknown bones */
export function regionOf(bone) {
    return BONE_TO_REGION.get(bone) ?? null;
}

/**
 * Gesture poses for these regions are ADDED on top of the procedural base
 * (sway, breath, cursor follow) so a nod still nods while the head tracks.
 * All other regions are ABSOLUTE: the gesture pose replaces the base.
 */
export const ADDITIVE_REGIONS = Object.freeze(new Set(['head', 'torso']));

// How far the arms hang from the T-pose in the idle rest pose.
const ARM_DOWN_DEG = 75;
const ELBOW_BEND_DEG = 10;

function relaxedFingers(side, sign) {
    // Curl toward the palm: negative Z on the left hand, positive on the right.
    const pose = {};
    for (const finger of ['Index', 'Middle', 'Ring', 'Little']) {
        pose[`${side}${finger}Proximal`]     = [0, 0, sign * 12];
        pose[`${side}${finger}Intermediate`] = [0, 0, sign * 16];
        pose[`${side}${finger}Distal`]       = [0, 0, sign * 8];
    }
    pose[`${side}ThumbProximal`] = [0, 0, sign * 6];
    return pose;
}

/**
 * Idle rest pose: arms down, slightly bent elbows, relaxed hands.
 * Every bone listed here is written every frame; gestures blend away from it
 * and back.
 */
export const REST_POSE = Object.freeze({
    leftUpperArm:  [0, 0, -ARM_DOWN_DEG],
    rightUpperArm: [0, 0,  ARM_DOWN_DEG],
    leftLowerArm:  [0, -ELBOW_BEND_DEG, 0],
    rightLowerArm: [0,  ELBOW_BEND_DEG, 0],
    ...relaxedFingers('left', -1),
    ...relaxedFingers('right', 1),
});

/** Mirror a [min, max] range across zero. */
const mirror = ([min, max]) => [-max, -min];

function sided(leftLimits) {
    const rightLimits = {
        x: leftLimits.x,
        y: mirror(leftLimits.y),
        z: mirror(leftLimits.z),
    };
    return [leftLimits, rightLimits];
}

const [LEFT_UPPER_ARM, RIGHT_UPPER_ARM] = sided({ x: [-100, 100], y: [-100, 100], z: [-110, 150] });
const [LEFT_LOWER_ARM, RIGHT_LOWER_ARM] = sided({ x: [-90, 90],  y: [-150, 10],  z: [-10, 10] });
const [LEFT_HAND, RIGHT_HAND]           = sided({ x: [-80, 80],  y: [-40, 40],   z: [-70, 70] });
const [LEFT_SHOULDER, RIGHT_SHOULDER]   = sided({ x: [-15, 15],  y: [-15, 15],   z: [-10, 25] });
const FINGER_LIMIT = { x: [-10, 10], y: [-20, 20], z: [-110, 110] };

/**
 * Per-bone joint limits [min, max] degrees per axis. Used by tests (and by
 * the gesture validator) to catch anatomically impossible poses.
 * Bones not listed here are validated against DEFAULT_LIMIT.
 */
export const JOINT_LIMITS = Object.freeze({
    head:       { x: [-40, 40], y: [-70, 70], z: [-35, 35] },
    neck:       { x: [-30, 30], y: [-50, 50], z: [-25, 25] },
    spine:      { x: [-25, 35], y: [-30, 30], z: [-20, 20] },
    chest:      { x: [-20, 25], y: [-25, 25], z: [-15, 15] },
    upperChest: { x: [-15, 20], y: [-20, 20], z: [-12, 12] },
    hips:       { x: [-20, 20], y: [-30, 30], z: [-15, 15] },
    leftShoulder: LEFT_SHOULDER,   rightShoulder: RIGHT_SHOULDER,
    leftUpperArm: LEFT_UPPER_ARM,  rightUpperArm: RIGHT_UPPER_ARM,
    leftLowerArm: LEFT_LOWER_ARM,  rightLowerArm: RIGHT_LOWER_ARM,
    leftHand: LEFT_HAND,           rightHand: RIGHT_HAND,
    ...Object.fromEntries([...LEFT_FINGERS, ...RIGHT_FINGERS].map((b) => [b, FINGER_LIMIT])),
});

export const DEFAULT_LIMIT = Object.freeze({ x: [-180, 180], y: [-180, 180], z: [-180, 180] });

/**
 * Conversion from the existing Live2D-style head parameters (degrees, the
 * numbers MotionEngine / cursor tracking already produce) to bone Euler
 * degrees. If a head turn looks mirrored in the preview, flip the sign here.
 *   ANGLE_X (yaw)   -> rotation about Y
 *   ANGLE_Y (pitch) -> rotation about X (looking up is negative X)
 *   ANGLE_Z (roll)  -> rotation about Z
 */
export const HEAD_AXES = Object.freeze({ yawSign: 1, pitchSign: -1, rollSign: 1 });

/** Share of head motion given to the head bone vs. the neck bone. */
export const HEAD_NECK_SPLIT = Object.freeze({ head: 0.6, neck: 0.4 });

/**
 * three-vrm's bone lookAt maps degrees of yaw/pitch input to a much smaller
 * eye rotation (default 90 deg in -> ~10 deg out), so gaze values in [-1, 1]
 * are scaled to this many degrees of INPUT. The signs say which way positive
 * gaze (look screen-right / look up) turns the eyes. Calibrated against
 * Emily.vrm in the preview page: three-vrm's positive yaw looks toward
 * screen-left, so the yaw sign is -1. Flip if a model shows the opposite.
 */
export const LOOKAT_INPUT_DEG = 90;
export const LOOKAT_AXES = Object.freeze({ yawSign: -1, pitchSign: 1 });

/** Chest/spine pitch swing (degrees) from one full breath. */
export const BREATH_PITCH_DEG = Object.freeze({ chest: 3.2, upperChest: 2.0 });
