/**
 * VRM capability registry — the same duck-typed interface as
 * CapabilityRegistry (used by IdleAnimator, GazeAnimator, MotionEngine and
 * MotionIntentMapper), but with a fixed answer instead of probing a Live2D
 * model: every VRM humanoid supports head, body, gaze and blink.
 *
 * hasBreath is false on purpose: IdleAnimator's simple breath is not used.
 * MotionEngine produces a more organic breath, and VrmAvatarCore applies that.
 */
export class VrmCapabilityRegistry {
    constructor() {
        this.capabilities = {
            hasBlink: true,
            hasMouth: true,
            hasHeadAngle: true,
            hasBodyAngle: true,
            hasPhysics: true,
            hasEyeBallXY: true,
            hasAngleX: true,
            hasAngleY: true,
            hasAngleZ: true,
            hasBodyAngleX: true,
            hasBodyAngleY: true,
            hasBreath: false,
            hasCheek: false,
            hasBrowAngle: false,
            hasEyeSmile: false,
            modelFamily: 'vrm',
            expressions: [],
            motionGroups: {},
        };
    }

    getCapabilities() {
        return this.capabilities;
    }

    /** Live2D-only parameters (ears, blush, sweat...) never exist on a VRM. */
    hasParam() {
        return false;
    }

    hasExpression() {
        return false;
    }
}
