/**
 * Dev preview page for the VRM avatar. Uses the SAME VrmRenderer and
 * VrmAvatarCore as the Electron window, so what you see here is what the app
 * will do. Served by tools/vrm-preview-server.js.
 *
 * window.__preview exposes the same actions for scripted screenshots:
 *   await __preview.showGesture('wave')   // plays it and waits for its peak
 *   __preview.setEmotion('happy', 1)
 *   __preview.setCamera({ framing: 'full', azimuth: 35 })
 *   __preview.setFrozen(true)
 *   __preview.setCursor({ eyeX: 1 })
 */

import { VrmRenderer, FRAMINGS } from './vrm-renderer.js';
import { VrmAvatarCore } from './vrm-core.js';
import { GesturePlayer } from './gesture-player.js';
import { GESTURES, GESTURE_NAMES } from './gesture-library.js';
import { applyOverrides } from './gesture-overrides.js';
import { EMOTION_LABELS } from './vrm-emotion-map.js';
import { PARAM_IDS } from '../avatar-config.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cursorValues = { eyeX: 0, eyeY: 0, headX: 0, headY: 0, headZ: 0 };
let renderer = null;
let core = null;
let library = GESTURES;
let frozen = false;
let lastFrame = null;
let speakTimer = null;
let currentModelName = '';

function status(text) { $('status').textContent = text; }

function cursorInfluence() {
    return {
        [PARAM_IDS.EYE_BALL_X]: cursorValues.eyeX,
        [PARAM_IDS.EYE_BALL_Y]: cursorValues.eyeY,
        [PARAM_IDS.ANGLE_X]: cursorValues.headX,
        [PARAM_IDS.ANGLE_Y]: cursorValues.headY,
        [PARAM_IDS.ANGLE_Z]: cursorValues.headZ,
    };
}

function newCore() {
    core = new VrmAvatarCore({ gesturePlayer: new GesturePlayer(library, { cooldownSec: 0 }) });
}

async function loadModel(id, name) {
    status(`loading ${name}…`);
    currentModelName = name;
    const [buffer, overrides] = await Promise.all([
        fetch(`/model/${id}`).then((r) => r.arrayBuffer()),
        fetch(`/model-overrides/${id}`).then((r) => r.json()).catch(() => ({})),
    ]);
    const applied = applyOverrides(GESTURES, overrides);
    library = applied.library;
    newCore();
    await renderer.loadVrm(buffer);
    const bones = renderer.vrm.humanoid.humanBones ? Object.keys(renderer.vrm.humanoid.humanBones).length : '?';
    const lookAt = renderer.vrm.lookAt ? 'yes' : 'no';
    status([
        `model: ${name}`,
        `humanoid bones: ${bones}   lookAt: ${lookAt}`,
        applied.warnings.length ? `override warnings:\n  ${applied.warnings.join('\n  ')}` : 'no override warnings',
    ].join('\n'));
}

function buildPanel(models) {
    const select = $('model');
    models.forEach((m) => {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${m.name}  (${m.dir})`;
        select.appendChild(opt);
    });
    select.addEventListener('change', () => {
        const m = models.find((x) => String(x.id) === select.value);
        loadModel(m.id, m.name);
    });

    for (const name of Object.keys(FRAMINGS)) {
        const b = document.createElement('button');
        b.textContent = name;
        b.onclick = () => renderer.setFraming(name);
        $('framing').appendChild(b);
    }
    for (const [label, az] of [['front', 0], ['3/4', 35], ['side', 90], ['back', 180]]) {
        const b = document.createElement('button');
        b.textContent = label;
        b.onclick = () => renderer.setAzimuth(az);
        $('angles').appendChild(b);
    }
    for (const name of GESTURE_NAMES) {
        const b = document.createElement('button');
        b.textContent = name;
        b.onclick = () => api.showGesture(name);
        $('gestures').appendChild(b);
    }
    for (const label of EMOTION_LABELS) {
        const b = document.createElement('button');
        b.textContent = label;
        b.onclick = () => api.setEmotion(label, 1);
        $('emotions').appendChild(b);
    }
    $('sheetGestures').onclick = () => api.contactSheet();
    $('sheetAxes').onclick = () => api.axisSheet();
    $('sheetEmotions').onclick = () => api.emotionSheet();
    $('freeze').onchange = (e) => api.setFrozen(false, e.target.checked);
    $('speak').onchange = (e) => api.setSpeaking(e.target.checked);
    for (const key of Object.keys(cursorValues)) {
        $(key).oninput = (e) => { cursorValues[key] = Number(e.target.value); };
    }
    $('resetCursor').onclick = () => {
        for (const key of Object.keys(cursorValues)) { cursorValues[key] = 0; $(key).value = 0; }
    };
}

let freezeAfterGesture = false;

// ── QA contact sheets ────────────────────────────────────────────────────────
// Each tile is the avatar canvas cropped to a portrait window, so many poses
// can be judged in one picture.

const SHEET_DEFAULTS = { framing: 'half', azimuth: 0, perRow: 3, tileW: 320, tileH: 540 };

/** A hidden tab lays the stage out at 0x0, which would produce silently blank sheets. */
function requireVisibleStage() {
    const stage = $('avatar-container');
    if (!stage.clientWidth || !stage.clientHeight) {
        throw new Error('The preview stage has zero size (the page is hidden). Make the tab visible and try again.');
    }
    renderer.resize();
}

function newSheet(count, o) {
    requireVisibleStage();
    const sheet = document.createElement('canvas');
    sheet.width = o.perRow * o.tileW;
    sheet.height = Math.ceil(count / o.perRow) * o.tileH;
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#4a505c';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    return { sheet, ctx };
}

function drawTile(ctx, index, label, o) {
    const cv = document.querySelector('#avatar-container canvas');
    const sw = cv.height * (o.tileW / o.tileH);
    const sx = (cv.width - sw) / 2;
    const col = index % o.perRow;
    const row = Math.floor(index / o.perRow);
    ctx.drawImage(cv, sx, 0, sw, cv.height, col * o.tileW, row * o.tileH, o.tileW, o.tileH);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(label, col * o.tileW + 8, row * o.tileH + 22);
}

function showSheet(sheet) {
    let overlay = $('overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:#111;overflow:auto;z-index:10;cursor:zoom-out';
        overlay.title = 'click to close';
        overlay.onclick = () => overlay.remove();
        document.body.appendChild(overlay);
    }
    sheet.style.cssText = 'display:block;width:100%;height:auto';
    overlay.replaceChildren(sheet);
}

const api = {
    /**
     * Steps time forward deterministically (60 fps) instead of waiting for the
     * browser's animation loop, which some embedded browsers throttle.
     */
    advance(seconds) {
        const frames = Math.max(1, Math.round(seconds * 60));
        for (let i = 0; i < frames; i++) renderer.renderOnce(1 / 60, i === frames - 1); // draw only the last
    },
    /**
     * Plays a gesture and resolves once it has reached its peak pose.
     * @param {string} name
     * @param {{manual?: boolean}} [options] manual: step time with advance()
     *        instead of waiting in real time (use this for scripted screenshots)
     */
    async showGesture(name, { manual = false } = {}) {
        if (!library[name]) { status(`"${name}" is disabled for this model`); return false; }
        frozen = false;
        core.player.play(name, { force: true });
        const g = library[name];
        const peakSeconds = Math.max((g.peak ?? 0) * g.duration, g.fadeIn ?? 0.35) + 0.15;
        if (manual) api.advance(peakSeconds); else await sleep(peakSeconds * 1000);
        if (freezeAfterGesture) frozen = true;
        if (manual) renderer.renderOnce(1 / 60);
        status(`${currentModelName}\ngesture: ${name}${frozen ? ' (frozen at peak)' : ''}`);
        return true;
    },
    setEmotion(label, intensity = 1) {
        core.handleComplexIntent({ emotion: { label, intensity } });
        status(`${currentModelName}\nemotion: ${label}`);
    },
    setCamera({ framing, azimuth, zoom } = {}) {
        if (framing) renderer.setFraming(framing);
        if (azimuth !== undefined) renderer.setAzimuth(azimuth);
        if (zoom !== undefined) renderer.setZoom(zoom);
    },
    setFrozen(value, freezeAfter) {
        if (freezeAfter !== undefined) freezeAfterGesture = freezeAfter;
        frozen = value;
    },
    setCursor(values) { Object.assign(cursorValues, values); },

    /** One picture of each gesture at its signature pose. Click the sheet to close it. */
    async contactSheet(names = GESTURE_NAMES, options = {}) {
        const o = { ...SHEET_DEFAULTS, ...options };
        api.setCamera({ framing: o.framing, azimuth: o.azimuth });
        const { sheet, ctx } = newSheet(names.length, o);
        const keepFreeze = freezeAfterGesture;
        freezeAfterGesture = true;
        for (let i = 0; i < names.length; i++) {
            api.setFrozen(false);
            api.advance(0.5);
            const played = await api.showGesture(names[i], { manual: true });
            drawTile(ctx, i, played ? names[i] : `${names[i]} (disabled)`, o);
            api.setFrozen(false);
            api.advance(5); // let it finish so the next tile starts from rest
        }
        freezeAfterGesture = keepFreeze;
        showSheet(sheet);
        return `${names.length} gestures`;
    },

    /** Head and gaze axis check: each tile should match its label. */
    async axisSheet(options = {}) {
        const o = { ...SHEET_DEFAULTS, framing: 'bust', perRow: 4, ...options };
        api.setCamera({ framing: o.framing, azimuth: o.azimuth });
        const checks = [
            ['rest', {}],
            ['head yaw +25: face to screen-RIGHT', { headX: 25 }],
            ['head pitch +20: looking UP', { headY: 20 }],
            ['head roll +15', { headZ: 15 }],
            ['eye X +1: eyes to screen-RIGHT', { eyeX: 1 }],
            ['eye X -1: eyes to screen-LEFT', { eyeX: -1 }],
            ['eye Y +1: eyes UP', { eyeY: 1 }],
            ['eye Y -1: eyes DOWN', { eyeY: -1 }],
        ];
        const { sheet, ctx } = newSheet(checks.length, o);
        checks.forEach(([label, values], i) => {
            api.setCursor({ eyeX: 0, eyeY: 0, headX: 0, headY: 0, headZ: 0, ...values });
            api.advance(1.5);
            drawTile(ctx, i, label, o);
        });
        api.setCursor({ eyeX: 0, eyeY: 0, headX: 0, headY: 0, headZ: 0 });
        showSheet(sheet);
        return 'axis sheet';
    },

    /** The emotion layer: one tile per label in the list. */
    async emotionSheet(labels = ['happy', 'sad', 'surprised', 'anger', 'shy', 'love', 'smug', 'sleepy'], options = {}) {
        const o = { ...SHEET_DEFAULTS, framing: 'bust', perRow: 4, ...options };
        api.setCamera({ framing: o.framing, azimuth: o.azimuth });
        const { sheet, ctx } = newSheet(labels.length, o);
        for (let i = 0; i < labels.length; i++) {
            api.setEmotion(labels[i], 1);
            api.advance(0.9); // eased in, but short of the shortest linger (surprised, 1.2 s)
            drawTile(ctx, i, labels[i], o);
        }
        api.setEmotion('neutral', 0.5);
        showSheet(sheet);
        return `${labels.length} emotions`;
    },

    /** Holds the mouth at a fixed amplitude (0..1); 0 releases it. Use with advance(). */
    setMouth(amplitude) {
        core.handleExternalMouthControl(amplitude > 0);
        core.handleStateChange(amplitude > 0 ? 'RESPONDING' : 'IDLE');
        for (let i = 0; i < 6; i++) core.handleMouthAmplitude(amplitude); // flush MouthSync's 3-frame delay buffer
    },
    setSpeaking(on) {
        clearInterval(speakTimer);
        core.handleStateChange(on ? 'RESPONDING' : 'IDLE');
        core.handleExternalMouthControl(on);
        if (on) {
            const t0 = performance.now();
            speakTimer = setInterval(() => {
                const t = (performance.now() - t0) / 1000;
                core.handleMouthAmplitude(Math.max(0, 0.45 + 0.4 * Math.sin(t * 9) * Math.sin(t * 2.3)));
            }, 16);
        }
    },
    /** Names of expressions and humanoid bones the loaded model actually has. */
    inspect() {
        const vrm = renderer.vrm;
        return {
            expressions: vrm.expressionManager ? vrm.expressionManager.expressions.map((e) => e.expressionName) : [],
            lookAtType: vrm.lookAt?.applier?.type ?? null,
        };
    },
};
window.__preview = api;

async function main() {
    const models = await fetch('/api/models').then((r) => r.json());
    renderer = new VrmRenderer($('avatar-container'), { maxFps: 60, framing: 'full' });
    newCore();
    renderer.onFrame = (dt) => {
        if (frozen && lastFrame) return lastFrame;
        core.setCursorInfluence(cursorInfluence());
        lastFrame = core.update(dt);
        return lastFrame;
    };
    renderer.start();
    buildPanel(models);
    if (!models.length) { status('No .vrm files found. Put one in 3D_Models/ or set WAIFU_VRM_DIRS.'); return; }
    await loadModel(models[0].id, models[0].name);
}

main().catch((e) => { console.error(e); status(`error: ${e.message}`); });
