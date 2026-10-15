/**
 * Main-process helpers for the 3D (VRM) avatar: which model to load and
 * whether the 3D renderer should be used at all. CommonJS because main.js
 * require()s it; kept free of Electron imports so it can be unit-tested.
 *
 * avatar-settings.json keys (see main.js): avatarRenderer ('live2d' | 'vrm'),
 * vrmModelPath, vrmFraming ('bust' | 'half' | 'full'), vrmMaxFps (30 | 60).
 */

const fs = require('fs');
const path = require('path');

/**
 * The .vrm to show: the saved path if it still exists, otherwise the first
 * .vrm in vrmDir (alphabetical), otherwise null.
 * @param {{vrmModelPath?: string}} settings
 * @param {string} vrmDir folder scanned when no saved path works
 * @param {{existsSync: Function, readdirSync: Function}} [fsImpl]
 * @returns {string|null}
 */
function resolveVrmModelPath(settings, vrmDir, fsImpl = fs) {
    try {
        if (settings && settings.vrmModelPath && fsImpl.existsSync(settings.vrmModelPath)) {
            return settings.vrmModelPath;
        }
        if (vrmDir && fsImpl.existsSync(vrmDir)) {
            const first = fsImpl.readdirSync(vrmDir)
                .filter((f) => f.toLowerCase().endsWith('.vrm'))
                .sort()[0];
            if (first) return path.join(vrmDir, first);
        }
    } catch (e) {
        console.warn('[vrm-paths] could not resolve a VRM model:', e.message);
    }
    return null;
}

/** The 3D renderer is used only when it is selected AND a model can be found. */
function usingVrmRenderer(settings, vrmDir, fsImpl = fs) {
    return !!settings && settings.avatarRenderer === 'vrm' && resolveVrmModelPath(settings, vrmDir, fsImpl) !== null;
}

/** MyModel.vrm -> MyModel.gestures.json (next to the model). */
function vrmOverridesPath(vrmPath) {
    return vrmPath.replace(/\.vrm$/i, '.gestures.json');
}

/** @returns {Object} the parsed overrides, or {} when absent or unreadable */
function loadVrmOverrides(vrmPath, fsImpl = fs) {
    try {
        const file = vrmOverridesPath(vrmPath);
        if (fsImpl.existsSync(file)) return JSON.parse(fsImpl.readFileSync(file, 'utf-8'));
    } catch (e) {
        console.warn('[vrm-paths] bad gesture overrides file:', e.message);
    }
    return {};
}

/**
 * The avatar window may only read the configured model, never arbitrary files.
 * @returns {boolean}
 */
function isAllowedVrmRead(requestedPath, allowedPath) {
    if (!allowedPath || typeof requestedPath !== 'string' || !requestedPath) return false;
    return path.resolve(requestedPath) === path.resolve(allowedPath);
}

module.exports = { resolveVrmModelPath, usingVrmRenderer, vrmOverridesPath, loadVrmOverrides, isAllowedVrmRead };
