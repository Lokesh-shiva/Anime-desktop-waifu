/**
 * Minimal forward kinematics on the VRM normalized humanoid rig, used by tests
 * to check gesture geometry (does the hand actually reach the chin?) without a
 * renderer. Rest positions come from tests/fixtures/rest-skeleton.json, which
 * was extracted from the VRoid base model (Emily.vrm; Miko_v009 is identical).
 *
 * In the normalized rig the T-pose has identity rotations, so a child's rest
 * offset from its parent is simply (restPos[child] - restPos[parent]).
 */
import skeleton from '../fixtures/rest-skeleton.json' with { type: 'json' };

const DEG = Math.PI / 180;

function buildParents() {
    const p = {
        spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest',
        head: 'neck', leftEye: 'head', rightEye: 'head', jaw: 'head',
    };
    for (const side of ['left', 'right']) {
        p[`${side}Shoulder`] = 'upperChest';
        p[`${side}UpperArm`] = `${side}Shoulder`;
        p[`${side}LowerArm`] = `${side}UpperArm`;
        p[`${side}Hand`] = `${side}LowerArm`;
        p[`${side}UpperLeg`] = 'hips';
        p[`${side}LowerLeg`] = `${side}UpperLeg`;
        p[`${side}Foot`] = `${side}LowerLeg`;
        p[`${side}Toes`] = `${side}Foot`;
        p[`${side}ThumbMetacarpal`] = `${side}Hand`;
        p[`${side}ThumbProximal`] = `${side}ThumbMetacarpal`;
        p[`${side}ThumbDistal`] = `${side}ThumbProximal`;
        for (const f of ['Index', 'Middle', 'Ring', 'Little']) {
            p[`${side}${f}Proximal`] = `${side}Hand`;
            p[`${side}${f}Intermediate`] = `${side}${f}Proximal`;
            p[`${side}${f}Distal`] = `${side}${f}Intermediate`;
        }
    }
    return p;
}

const PARENT = buildParents();

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function mulVec(m, v) {
    return [
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    ];
}

function mulMat(a, b) {
    const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
        }
    }
    return out;
}

/** three.js Euler 'XYZ': R = Rx * Ry * Rz. */
function eulerMatrix([xd, yd, zd]) {
    const [x, y, z] = [xd * DEG, yd * DEG, zd * DEG];
    const rx = [[1, 0, 0], [0, Math.cos(x), -Math.sin(x)], [0, Math.sin(x), Math.cos(x)]];
    const ry = [[Math.cos(y), 0, Math.sin(y)], [0, 1, 0], [-Math.sin(y), 0, Math.cos(y)]];
    const rz = [[Math.cos(z), -Math.sin(z), 0], [Math.sin(z), Math.cos(z), 0], [0, 0, 1]];
    return mulMat(rx, mulMat(ry, rz));
}

/**
 * @param {Record<string, number[]>} pose bone -> [x, y, z] degrees
 * @returns {Record<string, {pos:number[], rot:number[][]}>}
 */
export function solve(pose) {
    const out = {};
    const resolve = (name) => {
        if (out[name]) return out[name];
        const local = eulerMatrix(pose[name] ?? [0, 0, 0]);
        const parent = PARENT[name];
        if (!parent) {
            out[name] = { pos: skeleton[name], rot: local };
            return out[name];
        }
        const p = resolve(parent);
        const offset = sub(skeleton[name], skeleton[parent]);
        out[name] = { pos: add(p.pos, mulVec(p.rot, offset)), rot: mulMat(p.rot, local) };
        return out[name];
    };
    for (const name of Object.keys(skeleton)) resolve(name);
    return out;
}

/** World position of a point defined in a bone's local (rest-aligned) frame. */
export function landmark(solved, bone, localOffset = [0, 0, 0]) {
    const b = solved[bone];
    return add(b.pos, mulVec(b.rot, localOffset));
}

/**
 * Approximate palm centre: hand bone plus a short offset along the hand's
 * outward axis (+X for the left hand, -X for the right).
 */
export function palm(solved, side) {
    return landmark(solved, `${side}Hand`, [side === 'left' ? 0.07 : -0.07, 0, 0]);
}

/** Fixed face landmarks measured relative to the head bone at rest. */
export function faceLandmark(solved, name) {
    const offsets = {
        chin:  [0, 0.035, 0.085],
        mouth: [0, 0.065, 0.095],
        eyes:  [0, 0.115, 0.09],
        leftEar:  [0.085, 0.09, -0.01],
        rightEar: [-0.085, 0.09, -0.01],
    };
    return landmark(solved, 'head', offsets[name]);
}

export { skeleton, dist, sub, add, eulerMatrix, mulVec };
