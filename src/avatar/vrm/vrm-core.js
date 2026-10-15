/**
 * VrmAvatarCore — the renderer-agnostic brain of the 3D avatar.
 *
 * It receives the same signals the Live2D controller does (state, typing
 * rhythm, emotion intents, mouth amplitude, cursor influence), reuses the same
 * IdleAnimator / GazeAnimator / MotionEngine / MouthSync / MotionIntentMapper,
 * and turns them into one plain "frame" per update():
 *
 *   {
 *     expressions: { happy, angry, sad, relaxed, surprised, blinkLeft,
 *                    blinkRight, aa, ih, ou, ee, oh }   // each 0..1
 *     bones:       { [vrmHumanoidBone]: [xDeg, yDeg, zDeg] },
 *     lookAt:      { yaw, pitch }                       // degrees of input
 *   }
 *
 * It never touches three.js, so it runs (and is tested) in plain Node.
 * AvatarController is untouched: it is welded to Live2D internals.
 */

import { IdleAnimator } from '../IdleAnimator.js';
import { GazeAnimator } from '../GazeAnimator.js';
import { MotionEngine } from '../MotionEngine.js';
import { MouthSync } from '../MouthSync.js';
import { MotionIntentMapper } from '../MotionIntentMapper.js';
import { PARAM_IDS } from '../avatar-config.js';
import { VrmCapabilityRegistry } from './vrm-capabilities.js';
import { EMOTION_EXPRESSIONS, emotionToExpressions, lingerSeconds } from './vrm-emotion-map.js';
import { GesturePlayer } from './gesture-player.js';
import { HINT_DEFAULT_GESTURES } from './gesture-library.js';
import {
    REST_POSE, ADDITIVE_REGIONS, regionOf, HEAD_AXES, HEAD_NECK_SPLIT,
    LOOKAT_INPUT_DEG, LOOKAT_AXES, BREATH_PITCH_DEG,
} from './vrm-pose-config.js';

const EXPR_RATE = 6;          // 1/s: how fast emotion expressions ease to target
const HEAD_BASE_RATE = 4;     // 1/s: how fast THINKING/IDLE head targets ease
const VISEME_RATE = 14;       // 1/s: viseme accent smoothing
const HINT_GESTURE_COOLDOWN = 20; // s between gestures derived from actionHints
const ACCENT_VISEMES = ['oh', 'ee', 'ih', 'ou'];
const ALL_VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const addEuler = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export class VrmAvatarCore {
    /**
     * @param {{gesturePlayer?: GesturePlayer, rng?: () => number}} [options]
     */
    constructor({ gesturePlayer = new GesturePlayer(), rng = Math.random } = {}) {
        this.rng = rng;
        this.player = gesturePlayer;

        this.registry = new VrmCapabilityRegistry();
        this.intentMapper = new MotionIntentMapper(this.registry);
        this.idle = new IdleAnimator(this.registry);
        this.gaze = new GazeAnimator(this.registry);
        this.motion = new MotionEngine(this.registry);
        this.mouth = new MouthSync();

        this.cursor = {};
        this._clock = 0;
        this._lastHintGesture = -Infinity;
        this._lastGestureWasHint = false;

        this._expr = Object.fromEntries(EMOTION_EXPRESSIONS.map((n) => [n, 0]));
        this._exprTarget = { ...this._expr };
        this._lingerLeft = 0;

        this._headBase = { x: 0, y: 0, z: 0 };

        this._visemes = Object.fromEntries(ALL_VISEMES.map((n) => [n, 0]));
        this._accent = 'oh';
        this._accentTimer = 0;
    }

    // ── Signals (same names as AvatarController) ────────────────────────────

    /** @param {'IDLE'|'THINKING'|'RESPONDING'} state */
    handleStateChange(state) {
        this.intentMapper.setAIState(state);
        if (state === 'THINKING') {
            // A new reply is coming and will set its own emotion; don't fade to neutral mid-flight.
            this._lingerLeft = 0;
        }
        if (state === 'RESPONDING') {
            this.motion.primeForSpeech();
        } else {
            this.mouth.stop();
        }
    }

    handleTypingRhythm(rhythm) {
        this.intentMapper.setTypingRhythm(rhythm);
    }

    handleMouthAmplitude(amplitude) {
        this.mouth.setAmplitude(amplitude);
    }

    handleExternalMouthControl(active) {
        this.mouth.setExternalControl(active);
    }

    /** @param {Record<string, number>} influence keyed by PARAM_IDS (eye ball, head and body angles) */
    setCursorInfluence(influence) {
        this.cursor = influence || {};
    }

    /**
     * @param {{emotion?: {label: string, intensity?: number}, actionHints?: Object, gesture?: string}} intent
     */
    handleComplexIntent(intent) {
        if (!intent) return;
        if (intent.emotion) this._applyEmotion(intent.emotion);

        const gesture = typeof intent.gesture === 'string' ? intent.gesture : null;
        if (gesture) {
            // The app sends the emotion beat (carrying actionHints) before the LLM's gesture, so a
            // hint default may already be playing or still cooling down. The explicit choice wins
            // over it, and keeps hint defaults quiet for the rest of the reply.
            if (this.player.play(gesture, { force: this._lastGestureWasHint })) {
                this._lastGestureWasHint = false;
                this._lastHintGesture = this._clock;
            }
        } else if (!intent.suppressHintGesture && intent.actionHints
                   && this._clock - this._lastHintGesture >= HINT_GESTURE_COOLDOWN) {
            const hint = Object.keys(HINT_DEFAULT_GESTURES).find((h) => intent.actionHints[h] === true);
            if (hint && this.player.play(HINT_DEFAULT_GESTURES[hint])) {
                this._lastHintGesture = this._clock;
                this._lastGestureWasHint = true;
            }
        }
    }

    // ── Emotion ─────────────────────────────────────────────────────────────

    _applyEmotion(emotion) {
        const label = String(emotion.label ?? emotion.emotionLabel ?? 'neutral').toLowerCase();
        const intensity = typeof emotion.intensity === 'number' ? emotion.intensity : 0.8;

        this._exprTarget = emotionToExpressions(label, intensity);
        this.idle.setBlinkProfile(label);
        this.gaze.setEmotion(label, intensity);
        this.motion.setEmotionSignals(label, intensity);

        if (label === 'neutral') {
            this._returnToNeutral();
        } else {
            this._lingerLeft = lingerSeconds(label);
        }
    }

    _returnToNeutral() {
        this._lingerLeft = 0;
        this._exprTarget = emotionToExpressions('neutral');
        this.idle.setBlinkProfile(null);
        this.gaze.setEmotion(null);
        this.motion.resetToNeutral();
    }

    // ── Per-frame update ────────────────────────────────────────────────────

    /**
     * @param {number} dt seconds since the previous update
     * @returns {{expressions: Object, bones: Object, lookAt: {yaw: number, pitch: number}}}
     */
    update(dt) {
        this._clock += dt;

        if (this._lingerLeft > 0) {
            this._lingerLeft -= dt;
            if (this._lingerLeft <= 0) this._returnToNeutral();
        }

        const desired = this.intentMapper.getDesiredState();
        // MotionEngine owns sway and breath, so IdleAnimator only does blinking.
        this.idle.setOverrides({
            pauseIdleBlink: desired.pauseIdleBlink,
            pauseIdleSway: true,
            pauseIdleBreath: true,
        });

        const headK = Math.min(1, HEAD_BASE_RATE * dt);
        this._headBase.x += ((desired.parameters[PARAM_IDS.ANGLE_X] ?? 0) - this._headBase.x) * headK;
        this._headBase.y += ((desired.parameters[PARAM_IDS.ANGLE_Y] ?? 0) - this._headBase.y) * headK;
        this._headBase.z += ((desired.parameters[PARAM_IDS.ANGLE_Z] ?? 0) - this._headBase.z) * headK;

        const motion = this.motion.update(dt);
        this.idle.update(dt);
        const blink = this.idle._lastBlinkParams || {};
        const gaze = this.gaze.update(dt);
        const mouthAmp = this.mouth.update(dt).parameters[PARAM_IDS.MOUTH_OPEN_Y] ?? 0;

        return {
            expressions: this._expressions(dt, blink, mouthAmp),
            bones: this._bones(dt, motion),
            lookAt: this._lookAt(gaze),
        };
    }

    _expressions(dt, blink, mouthAmp) {
        const k = Math.min(1, EXPR_RATE * dt);
        for (const name of EMOTION_EXPRESSIONS) {
            this._expr[name] += (this._exprTarget[name] - this._expr[name]) * k;
        }

        const out = { ...this._expr };
        out.blinkLeft = clamp(1 - (blink[PARAM_IDS.EYE_L_OPEN] ?? 1), 0, 1);
        out.blinkRight = clamp(1 - (blink[PARAM_IDS.EYE_R_OPEN] ?? 1), 0, 1);

        const speaking = this.mouth.isActive() && mouthAmp > 0.02;
        const amp = speaking ? mouthAmp : 0;
        this._accentTimer -= dt;
        if (this._accentTimer <= 0) {
            this._accent = ACCENT_VISEMES[Math.floor(this.rng() * ACCENT_VISEMES.length) % ACCENT_VISEMES.length];
            this._accentTimer = 0.12 + this.rng() * 0.12;
        }
        const vk = Math.min(1, VISEME_RATE * dt);
        for (const name of ALL_VISEMES) {
            const target = name === 'aa' ? amp * 0.9 : (name === this._accent ? amp * 0.35 : 0);
            this._visemes[name] += (target - this._visemes[name]) * vk;
            out[name] = this._visemes[name];
        }
        return out;
    }

    _bones(dt, motion) {
        const add = motion.additive;
        const cur = this.cursor;
        const get = (m, id) => m[id] ?? 0;

        const bones = {};
        for (const [bone, euler] of Object.entries(REST_POSE)) bones[bone] = euler.slice();
        const addTo = (bone, euler) => { bones[bone] = addEuler(bones[bone] ?? [0, 0, 0], euler); };

        // Head and neck: intent base + procedural sway + cursor follow.
        const yaw = (this._headBase.x + get(add, PARAM_IDS.ANGLE_X) + get(cur, PARAM_IDS.ANGLE_X)) * HEAD_AXES.yawSign;
        const pitch = (this._headBase.y + get(add, PARAM_IDS.ANGLE_Y) + get(cur, PARAM_IDS.ANGLE_Y)) * HEAD_AXES.pitchSign;
        const roll = (this._headBase.z + get(add, PARAM_IDS.ANGLE_Z) + get(cur, PARAM_IDS.ANGLE_Z)) * HEAD_AXES.rollSign;
        addTo('head', [pitch * HEAD_NECK_SPLIT.head, yaw * HEAD_NECK_SPLIT.head, roll * HEAD_NECK_SPLIT.head]);
        addTo('neck', [pitch * HEAD_NECK_SPLIT.neck, yaw * HEAD_NECK_SPLIT.neck, roll * HEAD_NECK_SPLIT.neck]);

        // Body sway: spine and chest share the yaw/roll; breath lifts the chest.
        const bodyYaw = (get(add, PARAM_IDS.BODY_ANGLE_X) + get(cur, PARAM_IDS.BODY_ANGLE_X)) * HEAD_AXES.yawSign;
        const bodyPitch = get(cur, PARAM_IDS.BODY_ANGLE_Y) * HEAD_AXES.pitchSign;
        const bodyRoll = (get(add, PARAM_IDS.BODY_ANGLE_Z) + get(cur, PARAM_IDS.BODY_ANGLE_Z)) * HEAD_AXES.rollSign;
        const breath = motion.absolute[PARAM_IDS.BREATH] ?? 0.5;
        addTo('spine', [bodyPitch * 0.3, bodyYaw * 0.4, bodyRoll * 0.4]);
        addTo('chest', [bodyPitch * 0.3 - (breath - 0.5) * BREATH_PITCH_DEG.chest, bodyYaw * 0.4, bodyRoll * 0.3]);
        addTo('upperChest', [-(breath - 0.5) * BREATH_PITCH_DEG.upperChest, 0, 0]);

        // Gestures: additive on head/torso, absolute elsewhere.
        for (const [bone, { euler, weight }] of Object.entries(this.player.update(dt))) {
            const base = bones[bone] ?? [0, 0, 0];
            if (ADDITIVE_REGIONS.has(regionOf(bone))) {
                bones[bone] = [
                    base[0] + euler[0] * weight,
                    base[1] + euler[1] * weight,
                    base[2] + euler[2] * weight,
                ];
            } else {
                bones[bone] = [
                    base[0] * (1 - weight) + euler[0] * weight,
                    base[1] * (1 - weight) + euler[1] * weight,
                    base[2] * (1 - weight) + euler[2] * weight,
                ];
            }
        }
        return bones;
    }

    _lookAt(gaze) {
        const x = clamp((gaze[PARAM_IDS.EYE_BALL_X] ?? 0) + (this.cursor[PARAM_IDS.EYE_BALL_X] ?? 0), -1, 1);
        const y = clamp((gaze[PARAM_IDS.EYE_BALL_Y] ?? 0) + (this.cursor[PARAM_IDS.EYE_BALL_Y] ?? 0), -1, 1);
        return {
            yaw: x * LOOKAT_INPUT_DEG * LOOKAT_AXES.yawSign,
            pitch: y * LOOKAT_INPUT_DEG * LOOKAT_AXES.pitchSign,
        };
    }
}
