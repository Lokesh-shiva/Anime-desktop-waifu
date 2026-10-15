/**
 * Avatar window entry for the 3D (VRM) renderer — the counterpart of
 * ../avatar-renderer-browser.js for Live2D.
 *
 * Rules (same as the Live2D entry):
 * - Only receives signals; never sends data back (except a one-way failure
 *   report so the main process can fall back to Live2D).
 * - Graceful failure if the model is missing or broken.
 *
 * Not included in this first version: click/boop reactions.
 */

import { VrmRenderer } from './vrm-renderer.js';
import { VrmAvatarCore } from './vrm-core.js';
import { GesturePlayer } from './gesture-player.js';
import { GESTURES } from './gesture-library.js';
import { applyOverrides } from './gesture-overrides.js';
import { PARAM_IDS } from '../avatar-config.js';

// Cursor follow — same feel as the Live2D window.
const CURSOR_IDLE_DECAY_AFTER_MS = 3000;
// Face-approach ("creep") animation, independent of user zoom.
const CREEP_IN = 1.18;
const CREEP_OUT = 1.0;

const container = document.getElementById('avatar-container');

let renderer = null;
let core = null;

const cursorPos = { x: 0.5, y: 0.5 };
let cursorLastMove = Date.now();
const cursor = { eyeX: 0, eyeY: 0, headX: 0, headY: 0 };

const zoomState = { enabled: false, current: 1, min: 0.3, max: 3, step: 0.08 };
let creepMul = 1;
let creepTarget = 1;
let zoomSaveTimer = null;

function toArrayBuffer(bytes) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function init() {
    const config = await window.avatarAPI.getVrmConfig();
    if (!config?.path) {
        window.avatarAPI.reportVrmFailure('No 3D model is configured');
        return;
    }

    try {
        renderer = new VrmRenderer(container, { maxFps: config.maxFps, framing: config.framing });
        renderer.onFatal = () => window.avatarAPI.reportVrmFailure('WebGL context could not be recovered');

        const { library, warnings } = applyOverrides(GESTURES, config.overrides);
        warnings.forEach((w) => console.warn('[AvatarVRM] gesture override:', w));
        core = new VrmAvatarCore({ gesturePlayer: new GesturePlayer(library) });
        wireSignals(); // before the (slow) model load, so early state/emotion signals are not dropped

        const bytes = await window.avatarAPI.readVrmFile(config.path);
        await renderer.loadVrm(toArrayBuffer(bytes));
    } catch (e) {
        console.error('[AvatarVRM] failed to start the 3D avatar:', e);
        window.avatarAPI.reportVrmFailure(String(e?.message || e));
        return;
    }

    try {
        const saved = await window.avatarAPI.loadTransform();
        if (typeof saved?.scale === 'number') zoomState.current = saved.scale;
    } catch (e) { /* default zoom */ }
    renderer.setZoom(zoomState.current);

    renderer.onFrame = (dt) => {
        updateCursor(dt);
        updateCreep(dt);
        return core.update(dt);
    };
    renderer.start();

    wireUi();
    window.avatarAPI.reportVrmReady(); // lets the main process cancel its load watchdog
    console.log('[AvatarVRM] ready:', config.path);
}

function wireSignals() {
    const api = window.avatarAPI;
    api.onStateChange((state) => core.handleStateChange(state));
    api.onTypingRhythm((rhythm) => core.handleTypingRhythm(rhythm));
    api.onMouthAmplitude((amp) => core.handleMouthAmplitude(amp));
    api.onExternalMouthControl((active) => core.handleExternalMouthControl(active));
    api.onComplexIntent((intent) => {
        if (intent?.creepIn) { creepTarget = CREEP_IN; return; }
        if (intent?.creepOut) { creepTarget = CREEP_OUT; return; }
        if (intent?.gesture) console.log('[AvatarVRM] gesture intent:', intent.gesture);
        core.handleComplexIntent(intent);
    });
}

function updateCursor(dt) {
    const idle = Date.now() - cursorLastMove > CURSOR_IDLE_DECAY_AFTER_MS;
    if (idle) {
        const k = Math.min(1, 1.5 * dt);
        for (const key of Object.keys(cursor)) cursor[key] += (0 - cursor[key]) * k;
    } else {
        const nx = (cursorPos.x - 0.5) * 2;
        const ny = (cursorPos.y - 0.5) * 2;
        const k = Math.min(1, 3.5 * dt);
        cursor.eyeX += (nx * 0.7 - cursor.eyeX) * k;
        cursor.eyeY += (-ny * 0.6 - cursor.eyeY) * k;
        cursor.headX += (nx * 7 - cursor.headX) * k;
        cursor.headY += (-ny * 5 - cursor.headY) * k;
    }
    core.setCursorInfluence({
        [PARAM_IDS.EYE_BALL_X]: cursor.eyeX,
        [PARAM_IDS.EYE_BALL_Y]: cursor.eyeY,
        [PARAM_IDS.ANGLE_X]: cursor.headX,
        [PARAM_IDS.ANGLE_Y]: cursor.headY,
        [PARAM_IDS.BODY_ANGLE_X]: cursor.headX * 0.5,
        [PARAM_IDS.BODY_ANGLE_Y]: cursor.headY * 0.5,
        [PARAM_IDS.BODY_ANGLE_Z]: cursor.headX * 0.2,
    });
}

function updateCreep(dt) {
    if (Math.abs(creepMul - creepTarget) < 0.001) return;
    creepMul += (creepTarget - creepMul) * Math.min(1, 1.8 * dt);
    renderer.setZoom(zoomState.current * creepMul);
}

function wireUi() {
    const modeToggle = document.getElementById('mode-toggle');
    const zoomToggle = document.getElementById('zoom-toggle');
    const resetBtn = document.getElementById('reset-btn');
    let dragEnabled = false;

    if (modeToggle) {
        modeToggle.textContent = 'Drag Mode: OFF';
        modeToggle.addEventListener('click', () => {
            dragEnabled = !dragEnabled;
            modeToggle.textContent = `Drag Mode: ${dragEnabled ? 'ON' : 'OFF'}`;
            container.className = dragEnabled ? 'drag-mode' : '';
        });
    }
    if (zoomToggle) {
        zoomToggle.textContent = 'Zoom Mode: OFF';
        zoomToggle.addEventListener('click', () => {
            zoomState.enabled = !zoomState.enabled;
            zoomToggle.textContent = `Zoom Mode: ${zoomState.enabled ? 'ON' : 'OFF'}`;
        });
    }
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            zoomState.current = 1;
            renderer.setZoom(creepMul);
            window.avatarAPI.saveTransform({ scale: 1 });
        });
    }

    document.addEventListener('wheel', (e) => {
        if (!zoomState.enabled) return;
        e.preventDefault();
        const delta = e.deltaY > 0 ? -zoomState.step : zoomState.step;
        zoomState.current = Math.max(zoomState.min, Math.min(zoomState.max, zoomState.current + delta));
        renderer.setZoom(zoomState.current * creepMul);
        clearTimeout(zoomSaveTimer);
        zoomSaveTimer = setTimeout(() => window.avatarAPI.saveTransform({ scale: zoomState.current }), 500);
    }, { passive: false });

    document.addEventListener('mousemove', (e) => {
        const rect = container.getBoundingClientRect();
        cursorPos.x = (e.clientX - rect.left) / rect.width;
        cursorPos.y = (e.clientY - rect.top) / rect.height;
        cursorLastMove = Date.now();
    });
    document.addEventListener('mouseleave', () => { cursorLastMove = 0; });
}

document.addEventListener('DOMContentLoaded', () => {
    init().catch((err) => {
        console.error('[AvatarVRM] init failed:', err);
        window.avatarAPI?.reportVrmFailure?.(String(err?.message || err));
    });
});
