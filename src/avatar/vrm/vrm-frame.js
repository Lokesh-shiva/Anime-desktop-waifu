/**
 * Applies one VrmAvatarCore frame to a loaded three-vrm VRM instance.
 * Kept free of three.js imports so it can be unit-tested with plain mocks.
 *
 * Call order each tick: applyFrame(vrm, frame) THEN vrm.update(dt) — update()
 * copies the normalized pose to the real skeleton, runs lookAt, expressions
 * and the spring bones (hair, bust, skirt).
 */

const DEG = Math.PI / 180;
const warned = new Set();

function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`[VrmFrame] ${message}`);
}

/** Forget which warnings were shown (used when a new model loads). */
export function resetFrameWarnings() {
    warned.clear();
}

/**
 * @param {Object} vrm three-vrm VRM (humanoid, expressionManager, lookAt)
 * @param {{expressions: Object, bones: Object, lookAt: {yaw: number, pitch: number}}} frame
 */
export function applyFrame(vrm, frame) {
    for (const [name, euler] of Object.entries(frame.bones)) {
        const node = vrm.humanoid?.getNormalizedBoneNode(name);
        if (!node) {
            warnOnce(`bone:${name}`, `model has no humanoid bone "${name}"; skipping`);
            continue;
        }
        node.rotation.set(euler[0] * DEG, euler[1] * DEG, euler[2] * DEG);
    }

    const manager = vrm.expressionManager;
    if (manager) {
        for (const [name, weight] of Object.entries(frame.expressions)) {
            if (!manager.getExpression(name)) {
                warnOnce(`expr:${name}`, `model has no expression "${name}"; skipping`);
                continue;
            }
            manager.setValue(name, Math.min(1, Math.max(0, weight)));
        }
    }

    if (vrm.lookAt) {
        vrm.lookAt.yaw = frame.lookAt.yaw;
        vrm.lookAt.pitch = frame.lookAt.pitch;
    }
}
