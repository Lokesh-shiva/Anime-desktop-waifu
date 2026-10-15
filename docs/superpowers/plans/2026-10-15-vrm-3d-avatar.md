# VRM 3D Avatar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 3D avatar renderer that loads a standard `.vrm` character and lets the LLM drive its body language through a library of named gestures, with Live2D kept as the default and the fallback.

**Architecture:** A new avatar window page (`avatar-window-vrm.html`) runs `VrmRenderer` (three.js + three-vrm) fed by `VrmAvatarCore`, a renderer-agnostic brain that reuses the existing pure animators and the existing IPC signals, and adds a data-driven gesture player. `main.js` picks which window page to load from `avatar-settings.json`. The LLM gains two optional JSON fields (`gesture`, `gestureAt`) that are validated, timed on the same speech timeline as the emotion arc, and forwarded as `{ gesture }` intents. `AvatarController` and the Live2D window are not modified.

**Tech Stack:** Electron 28 (Chromium 120), ES modules with an import map, `three` 0.186, `@pixiv/three-vrm` 3.5, Node built-in `node:test` (Node 24) for tests.

**Spec:** `docs/superpowers/specs/2026-10-15-vrm-3d-avatar-design.md` — read its final section, "Planning-phase findings and corrections", first: it overrides earlier parts of the spec.

## Global Constraints

- Live2D stays the default renderer and the fallback; the 3D renderer is chosen with `avatarRenderer: 'vrm'` in `avatar-settings.json`. If the 3D model cannot load, fall back to Live2D and log a notice.
- `AvatarController.js`, `avatar-renderer-browser.js`, `avatar-window.html` and `live2d-renderer.js` are **not modified** (they are welded to Live2D internals).
- Gesture and pose data use VRM standard humanoid bone names (VRM 1.0 camelCase), Euler degrees `[x, y, z]` on the normalized rig, T-pose = zeros. The character's left is +X; VRM 1.0 characters face +Z.
- `three` and `@pixiv/three-vrm` are installed with npm and loaded locally through an import map. Nothing is loaded from a CDN for the 3D window.
- The LLM contract adds only the optional JSON fields `"gesture"` (a name from the library, or `null`) and `"gestureAt"` (0.0 to 0.8). An unknown or malformed gesture must become `null` and never throw.
- A cooldown stops gestures stacking back to back (6 s between LLM gestures, 20 s between gestures derived from `actionHints`); a gesture that claims a body region another holds fades the older one out quickly.
- Frame-rate cap setting: default 60, optional 30. Framing presets: `bust`, `half`, `full`.
- LLM control only: there is no manual bone-posing UI. (The preview page is a developer test tool.)
- Stand-in models for development: `C:\Users\Lokesh\Documents\Emily.vrm` and `3d_local\exports\Miko_v009_final.vrm`. Both are VRM 1.0 with 54 humanoid bones and the same VRoid skeleton.
- Tests use Node's built-in runner: `npm test`. Node 22+ is required (Node 24 is installed).
- **Commit steps only run if the user has asked for commits in this session.** If not, skip each "Commit" step and leave the changes uncommitted. (`3d_local/` is excluded from git; `tools/` is currently untracked — add only the specific files this plan creates.)
- Follow the project's `CLAUDE.md` "Don't" list; in particular keep Discord logic out of the files touched here.
- Line endings: `main.js`, `avatar-preload.js`, `src/renderer.js` and `src/llm/brain-router.js` use CRLF; the other files this plan edits use LF. The Edit tool matches either way; if you edit another way, preserve each file's existing line endings. New files may use LF (git is configured with `core.autocrlf=true`).
- `npm install` downloads the Electron binary (about 100 MB) and rewrites `package-lock.json`; that is expected.

## Review Focus

These are the inputs and conditions most likely to bite a person using this software that no part of the spec describes. Each is pinned by a test or a named manual check in the task that owns the code.

1. **The LLM asks for a gesture this model does not have** (disabled through a per-model override, or just invented). Expected: silently ignored, the avatar carries on. *Pinned by:* Task 2 (`play()` returns false for an unknown gesture), Task 3 (`a gesture this model has disabled is ignored`), Task 5 (`no gesture, null, or an unknown name all give null (never an error)`).
2. **A VRM that lacks bones or expressions** (no `upperChest`, no finger bones, no `blinkLeft`). Expected: that part is skipped with one console warning, the rest of the avatar still animates. *Pinned by:* Task 3 (`a missing bone or expression is skipped and warned about only once`).
3. **The same `actionHints` arrive with every emotion beat** (the app re-sends them each beat). Expected: one hint-derived gesture at most every 20 s, not one per beat. *Pinned by:* Task 3 (`actionHints fall back to a default gesture, at most once per 20 s`).
4. **Voice turned off (text-only use).** No audio duration ever arrives, so a mid-reply gesture would wait forever. Expected: it still plays, timed from a reading-speed estimate. *Pinned by:* Task 5 (`speech estimate` tests) and the manual check in Task 7.
5. **A corrupt, wrong or missing model file** (a `.txt` renamed to `.vrm`, a deleted file, a saved path that no longer exists). Expected: the user is never left without an avatar; the window falls back to Live2D. *Pinned by:* Task 4 (`vrm-paths` tests for the "selected but nothing to load" and "throwing filesystem" cases) and the manual fallback check in Task 7.

---

## What the planning pass changed relative to the spec

The spec's open items were resolved against the real code before this plan was written. The important consequence: the design in the spec's Section 1/3 ("`VrmRenderer` implements the controller's renderer interface") is **not possible** because `AvatarController` writes Live2D `coreModel` parameters and patches `internalModel.update`. The plan therefore builds a parallel, renderer-agnostic `VrmAvatarCore`. The full list is in the spec's final section; the short version:

| Spec said | Plan does | Why |
|---|---|---|
| `VrmRenderer` implements `setParameter(...)` for the existing controller | `VrmAvatarCore` reuses `IdleAnimator`, `GazeAnimator`, `MotionEngine`, `MouthSync`, `MotionIntentMapper` and outputs a plain frame | The controller is welded to Live2D |
| Renderer switch inside the avatar window | Separate page `avatar-window-vrm.html`; `main.js` chooses it | The live Live2D entry is a 674-line monolith; leaving it alone is safer |
| Emotions via VRM presets plus VRoid `Fcl_*` shape keys | Five presets only | VRoid 1.0 exports only presets |
| `hold` in gesture data, poses "relative to rest" | Key fractions, absolute arm poses, additive head/torso, a `peak` field | Needed for correct blending (see spec appendix) |
| `gesture` beside `actionHints` | Same JSON, but routed as `playEmotionArc(..., gesture)` | Attaching it to an emotion beat would replay Live2D motions |
| Unit tests "in plain Node unless the repo has a runner" | `node:test`, `npm test` | No runner existed |

## File Structure

New code lives in `src/avatar/vrm/` so the 3D path stays isolated.

| File | Responsibility |
|---|---|
| `src/avatar/vrm/vrm-pose-config.js` | Bone names, body regions, rest pose, joint limits, axis conventions. The only place that knows them. |
| `src/avatar/vrm/vrm-capabilities.js` | Fixed-answer stand-in for `CapabilityRegistry` so the existing animators run unchanged. |
| `src/avatar/vrm/gesture-library.js` | The 20 gestures (data), the validator, the LLM prompt block, hint defaults. |
| `src/avatar/vrm/gesture-player.js` | Pure gesture timeline: envelopes, mask conflicts, cooldown, per-bone output. |
| `src/avatar/vrm/gesture-overrides.js` | Per-model tweaks from `<model>.gestures.json`. |
| `src/avatar/vrm/gesture-schedule.js` | Times one gesture against the speech timeline; reading-speed estimate. |
| `src/avatar/vrm/vrm-emotion-map.js` | Emotion labels to VRM expression weights; linger times. |
| `src/avatar/vrm/vrm-core.js` | `VrmAvatarCore`: signals in, one frame out per tick. No three.js. |
| `src/avatar/vrm/vrm-frame.js` | Applies a frame to a three-vrm VRM (testable with mocks). |
| `src/avatar/vrm/vrm-renderer.js` | three.js scene, camera, framing, loop, context-loss handling. Browser only. |
| `src/avatar/vrm/vrm-paths.js` | Main-process model resolution, overrides loading, read whitelist (CommonJS). |
| `src/avatar/vrm/avatar-window-vrm.html`, `avatar-renderer-vrm.js` | The 3D avatar window page and its entry module. |
| `src/avatar/vrm/vrm-preview.html`, `vrm-preview.js`, `tools/vrm-preview-server.js` | Developer preview page with QA contact sheets; local dev server. |
| `tests/helpers/fk.mjs`, `tests/fixtures/rest-skeleton.json` | Forward kinematics on the real VRoid skeleton, for gesture geometry tests. |
| `tests/avatar/*.test.mjs`, `tests/llm/gesture-parse.test.mjs` | The test suite. |

Modified: `package.json`, `src/llm/brain-router.js`, `src/memory/prompt-builder.js`, `src/renderer.js`, `src/discord/discord-renderer.js`, `avatar-preload.js`, `main.js`, `CLAUDE.md`.

---

### Task 1: Foundation — dependencies, test runner, pose configuration

**Files:**
- Modify: `package.json` (scripts)
- Create: `tests/fixtures/rest-skeleton.json`, `tests/helpers/fk.mjs`
- Create: `src/avatar/vrm/vrm-pose-config.js`, `src/avatar/vrm/vrm-capabilities.js`
- Test: `tests/avatar/vrm-pose-config.test.mjs`

**Interfaces:**
- Produces (`vrm-pose-config.js`): `REGIONS`, `REGION_NAMES`, `HUMANOID_BONES` (55 names), `regionOf(bone) -> string|null`, `ADDITIVE_REGIONS` (Set of `'head'`, `'torso'`), `REST_POSE` (bone -> `[x,y,z]`), `JOINT_LIMITS`, `DEFAULT_LIMIT`, `HEAD_AXES`, `HEAD_NECK_SPLIT`, `LOOKAT_INPUT_DEG`, `LOOKAT_AXES`, `BREATH_PITCH_DEG`.
- Produces (`vrm-capabilities.js`): `class VrmCapabilityRegistry { getCapabilities(); hasParam(); hasExpression() }`.
- Produces (`tests/helpers/fk.mjs`): `solve(pose)`, `palm(solved, side)`, `faceLandmark(solved, name)`, `landmark(solved, bone, offset)`, `dist`, `skeleton`.

- [ ] **Step 1: Install dependencies**

The repository has no `node_modules` folder yet, so install everything, then add the two new packages.

```bash
npm install
npm install three@^0.186.1 @pixiv/three-vrm@^3.5.5
npm ls three @pixiv/three-vrm
```

Expected: `three@0.186.x` and `@pixiv/three-vrm@3.5.x` listed with no errors; `package.json` now has both under `dependencies`. (If `npm install` for the existing packages fails, stop and report: that is a pre-existing problem, not part of this plan.)

- [ ] **Step 2: Add the test and preview scripts to `package.json`**

Replace:

```json
    "scripts": {
        "start": "electron .",
        "start:dev": "electron . --dev",
        "build": "electron-builder",
        "build:dir": "electron-builder --dir"
    },
```

with:

```json
    "scripts": {
        "start": "electron .",
        "start:dev": "electron . --dev",
        "build": "electron-builder",
        "build:dir": "electron-builder --dir",
        "test": "node --test --no-warnings \"tests/**/*.test.mjs\"",
        "vrm:preview": "node tools/vrm-preview-server.js"
    },
```

- [ ] **Step 3: Create the test support files**

The fixture holds the rest-pose joint positions of the VRoid skeleton (extracted from `Emily.vrm`; `Miko_v009_final.vrm` is identical). The FK helper uses it to check where hands and heads end up.

`tests/fixtures/rest-skeleton.json`:

```json
{"hips":[0.0,0.9084,0.0036],"spine":[0.0,0.9604,0.0161],"chest":[0.0,1.0735,0.0191],"upperChest":[0.0,1.1811,0.0045],"neck":[0.0,1.3134,-0.0339],"head":[0.0,1.3866,-0.0247],"leftEye":[0.0168,1.4511,-0.0031],"rightEye":[-0.0168,1.4511,-0.0031],"leftUpperLeg":[0.0772,0.8686,-0.0001],"leftLowerLeg":[0.0772,0.5157,-0.0075],"leftFoot":[0.0772,0.1010,-0.0324],"leftToes":[0.0772,0.0379,0.0783],"rightUpperLeg":[-0.0772,0.8686,-0.0001],"rightLowerLeg":[-0.0772,0.5157,-0.0075],"rightFoot":[-0.0772,0.1010,-0.0324],"rightToes":[-0.0772,0.0379,0.0783],"leftShoulder":[0.0224,1.2868,-0.0255],"leftUpperArm":[0.1086,1.2745,-0.0255],"leftLowerArm":[0.3284,1.2745,-0.0255],"leftHand":[0.5431,1.2745,-0.0255],"rightShoulder":[-0.0224,1.2868,-0.0255],"rightUpperArm":[-0.1086,1.2745,-0.0255],"rightLowerArm":[-0.3284,1.2745,-0.0255],"rightHand":[-0.5431,1.2745,-0.0255],"leftThumbMetacarpal":[0.5466,1.2645,-0.0095],"leftThumbProximal":[0.5820,1.2625,0.0208],"leftThumbDistal":[0.6046,1.2615,0.0384],"leftIndexProximal":[0.6086,1.2819,-0.0058],"leftIndexIntermediate":[0.6418,1.2819,-0.0064],"leftIndexDistal":[0.6623,1.2813,-0.0072],"leftMiddleProximal":[0.6095,1.2819,-0.0234],"leftMiddleIntermediate":[0.6465,1.2819,-0.0234],"leftMiddleDistal":[0.6694,1.2819,-0.0234],"leftRingProximal":[0.6087,1.2819,-0.0390],"leftRingIntermediate":[0.6431,1.2819,-0.0390],"leftRingDistal":[0.6629,1.2819,-0.0390],"leftLittleProximal":[0.6042,1.2819,-0.0546],"leftLittleIntermediate":[0.6356,1.2819,-0.0546],"leftLittleDistal":[0.6538,1.2819,-0.0546],"rightThumbMetacarpal":[-0.5466,1.2645,-0.0095],"rightThumbProximal":[-0.5820,1.2625,0.0208],"rightThumbDistal":[-0.6046,1.2615,0.0384],"rightIndexProximal":[-0.6086,1.2819,-0.0058],"rightIndexIntermediate":[-0.6418,1.2819,-0.0064],"rightIndexDistal":[-0.6623,1.2813,-0.0072],"rightMiddleProximal":[-0.6095,1.2819,-0.0234],"rightMiddleIntermediate":[-0.6465,1.2819,-0.0234],"rightMiddleDistal":[-0.6694,1.2819,-0.0234],"rightRingProximal":[-0.6087,1.2819,-0.0390],"rightRingIntermediate":[-0.6431,1.2819,-0.0390],"rightRingDistal":[-0.6629,1.2819,-0.0390],"rightLittleProximal":[-0.6042,1.2819,-0.0546],"rightLittleIntermediate":[-0.6356,1.2819,-0.0546],"rightLittleDistal":[-0.6538,1.2819,-0.0546]}
```

`tests/helpers/fk.mjs`:

```javascript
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
```

- [ ] **Step 4: Write the failing test**

`tests/avatar/vrm-pose-config.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    REGIONS, REGION_NAMES, HUMANOID_BONES, regionOf, ADDITIVE_REGIONS,
    REST_POSE, JOINT_LIMITS, DEFAULT_LIMIT, HEAD_AXES, HEAD_NECK_SPLIT, LOOKAT_AXES, LOOKAT_INPUT_DEG,
} from '../../src/avatar/vrm/vrm-pose-config.js';
import { VrmCapabilityRegistry } from '../../src/avatar/vrm/vrm-capabilities.js';
import { skeleton } from '../helpers/fk.mjs';

test('the humanoid has 55 unique bones and every bone belongs to exactly one region', () => {
    assert.equal(HUMANOID_BONES.length, 55);
    assert.equal(new Set(HUMANOID_BONES).size, 55);
    for (const bone of HUMANOID_BONES) assert.ok(regionOf(bone), bone);
    const regionCount = Object.values(REGIONS).reduce((n, bones) => n + bones.length, 0);
    assert.equal(regionCount, 55);
});

test('regionOf returns null for unknown bones', () => {
    assert.equal(regionOf('tail'), null);
    assert.equal(regionOf(undefined), null);
});

test('only head and torso gestures are additive', () => {
    assert.deepEqual([...ADDITIVE_REGIONS].sort(), ['head', 'torso']);
    assert.ok(REGION_NAMES.includes('head') && REGION_NAMES.includes('torso'));
});

test('the rest pose only names real bones, stays inside joint limits, and lowers both arms', () => {
    for (const [bone, euler] of Object.entries(REST_POSE)) {
        assert.ok(HUMANOID_BONES.includes(bone), `unknown rest bone ${bone}`);
        const limits = JOINT_LIMITS[bone] ?? DEFAULT_LIMIT;
        ['x', 'y', 'z'].forEach((axis, i) => {
            assert.ok(euler[i] >= limits[axis][0] && euler[i] <= limits[axis][1], `${bone} ${axis}=${euler[i]}`);
        });
    }
    assert.ok(REST_POSE.leftUpperArm[2] < -45, 'left arm hangs down (negative Z)');
    assert.ok(REST_POSE.rightUpperArm[2] > 45, 'right arm hangs down (positive Z)');
});

test('right-side limits mirror the left side', () => {
    for (const bone of ['UpperArm', 'LowerArm', 'Hand', 'Shoulder']) {
        const l = JOINT_LIMITS[`left${bone}`];
        const r = JOINT_LIMITS[`right${bone}`];
        assert.deepEqual(r.x, l.x, `${bone} x`);
        assert.deepEqual(r.y, [-l.y[1], -l.y[0]], `${bone} y`);
        assert.deepEqual(r.z, [-l.z[1], -l.z[0]], `${bone} z`);
    }
});

test('the skeleton fixture contains every bone the rest pose uses', () => {
    for (const bone of Object.keys(REST_POSE)) assert.ok(skeleton[bone], `fixture missing ${bone}`);
});

test('axis conventions are explicit signs and the head/neck split sums to 1', () => {
    for (const v of [...Object.values(HEAD_AXES), ...Object.values(LOOKAT_AXES)]) assert.ok(v === 1 || v === -1);
    assert.equal(HEAD_NECK_SPLIT.head + HEAD_NECK_SPLIT.neck, 1);
    assert.ok(LOOKAT_INPUT_DEG > 0);
});

test('the VRM capability registry matches the duck-typed interface the animators use', () => {
    const registry = new VrmCapabilityRegistry();
    const caps = registry.getCapabilities();
    for (const flag of ['hasBlink', 'hasEyeBallXY', 'hasAngleX', 'hasAngleY', 'hasAngleZ', 'hasBodyAngleX', 'hasHeadAngle']) {
        assert.equal(caps[flag], true, flag);
    }
    assert.equal(caps.hasBreath, false, 'MotionEngine owns breathing');
    assert.equal(registry.hasParam('Param20'), false, 'Live2D-only params never exist');
    assert.equal(registry.hasExpression('anything'), false);
});
```

- [ ] **Step 5: Run it to verify it fails**

```bash
node --test --no-warnings tests/avatar/vrm-pose-config.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/avatar/vrm/vrm-pose-config.js`.

- [ ] **Step 6: Implement the pose configuration and capability registry**

`src/avatar/vrm/vrm-pose-config.js`:

```javascript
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
```

`src/avatar/vrm/vrm-capabilities.js`:

```javascript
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
```

- [ ] **Step 7: Run it to verify it passes**

```bash
node --test --no-warnings tests/avatar/vrm-pose-config.test.mjs
```

Expected: all tests PASS. Then run the whole suite once to confirm the runner script works:

```bash
npm test
```

Expected: PASS (only this task's tests exist so far).

- [ ] **Step 8: Commit** (only if the user has asked for commits)

```bash
git add package.json package-lock.json tests/fixtures/rest-skeleton.json tests/helpers/fk.mjs tests/avatar/vrm-pose-config.test.mjs src/avatar/vrm/vrm-pose-config.js src/avatar/vrm/vrm-capabilities.js
git commit -m "feat(vrm): add 3D avatar dependencies, test runner and pose configuration"
```

---

### Task 2: Gesture engine — library, validator, player, geometry checks

**Files:**
- Create: `src/avatar/vrm/gesture-library.js`, `src/avatar/vrm/gesture-player.js`
- Test: `tests/avatar/gesture-library.test.mjs`, `tests/avatar/gesture-player.test.mjs`, `tests/avatar/gesture-geometry.test.mjs`

**Interfaces:**
- Consumes (Task 1): everything exported by `vrm-pose-config.js`; `tests/helpers/fk.mjs`.
- Produces (`gesture-library.js`): `GESTURES` (frozen object, 20 entries), `GESTURE_NAMES`, `GESTURE_GLOSS`, `isValidGesture(name) -> boolean`, `HINT_DEFAULT_GESTURES` (hint -> gesture name), `gesturePromptBlock() -> string`, `validateGesture(name, def) -> string[]`, `validateLibrary(library?) -> string[]`, `DEFAULT_FADE_IN`, `DEFAULT_FADE_OUT`, `REGIONS`.
- Produces (`gesture-player.js`): `sampleGesture(def, u) -> {bone: [x,y,z]}`, `class GesturePlayer { constructor(library?, {cooldownSec?}); play(name, {amplitude?, force?}) -> boolean; isActive(name); activeNames(); update(dt) -> {bone: {euler: [x,y,z], weight}} }`.

- [ ] **Step 1: Write the failing tests**

`tests/avatar/gesture-library.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    GESTURES, GESTURE_NAMES, GESTURE_GLOSS, HINT_DEFAULT_GESTURES,
    isValidGesture, gesturePromptBlock, validateGesture, validateLibrary,
} from '../../src/avatar/vrm/gesture-library.js';

const SPEC_NAMES = [
    'wave', 'nod', 'shake_head', 'head_tilt', 'shrug', 'hand_to_chin', 'cover_mouth',
    'hands_behind_back', 'hug_self', 'lean_forward', 'clap', 'point', 'peace_sign', 'bow',
    'fidget_hands', 'hair_tuck', 'arms_crossed', 'hand_on_hip', 'wave_goodbye', 'facepalm',
];

test('the library contains exactly the 20 specified gestures', () => {
    assert.deepEqual([...GESTURE_NAMES].sort(), [...SPEC_NAMES].sort());
});

test('every gesture is valid (bones, masks, ordering, joint limits)', () => {
    assert.deepEqual(validateLibrary(), []);
});

test('the validator catches an unknown bone, a pose outside joint limits and a mask gap', () => {
    const bad = {
        gloss: 'x', mask: ['head'], duration: 1,
        keys: [{ t: 0, pose: { head: [0, 200, 0], notABone: [0, 0, 0], leftHand: [0, 0, 0] } }],
    };
    const errors = validateGesture('bad', bad);
    assert.ok(errors.some((e) => e.includes('notABone')), 'unknown bone');
    assert.ok(errors.some((e) => e.includes('outside limit')), 'joint limit');
    assert.ok(errors.some((e) => e.includes('not in the mask')), 'mask gap');
});

test('the validator requires every bone to appear in the first key', () => {
    const bad = {
        gloss: 'x', mask: ['head'], duration: 1,
        keys: [{ t: 0, pose: { head: [0, 0, 0] } }, { t: 1, pose: { neck: [0, 0, 0] } }],
    };
    assert.ok(validateGesture('bad', bad).some((e) => e.includes('first key')));
});

test('isValidGesture accepts library names only', () => {
    assert.equal(isValidGesture('wave'), true);
    assert.equal(isValidGesture('moonwalk'), false);
    assert.equal(isValidGesture('constructor'), false); // not an own property
    assert.equal(isValidGesture(null), false);
    assert.equal(isValidGesture(42), false);
});

test('every hint default points at a real gesture', () => {
    for (const [hint, gesture] of Object.entries(HINT_DEFAULT_GESTURES)) {
        assert.ok(isValidGesture(gesture), `${hint} -> ${gesture}`);
    }
});

test('the prompt block names every gesture, its meaning and both JSON fields', () => {
    const block = gesturePromptBlock();
    for (const name of GESTURE_NAMES) {
        assert.ok(block.includes(`${name} (${GESTURE_GLOSS[name]})`), name);
    }
    assert.ok(block.includes('"gesture"'));
    assert.ok(block.includes('"gestureAt"'));
    assert.ok(block.includes('null'));
});

test('the prompt block stays short (it is sent on every request)', () => {
    assert.ok(gesturePromptBlock().length < 1500, `length ${gesturePromptBlock().length}`);
});

test('gesture definitions are frozen against accidental mutation of the registry', () => {
    assert.throws(() => { GESTURES.extra = {}; }, TypeError);
});
```

`tests/avatar/gesture-player.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { GesturePlayer, sampleGesture } from '../../src/avatar/vrm/gesture-player.js';

const LIB = {
    arm_up: {
        gloss: 'test', mask: ['rightArm'], duration: 2, fadeIn: 0.5, fadeOut: 0.5,
        keys: [
            { t: 0, pose: { rightUpperArm: [0, 0, 0] } },
            { t: 0.5, pose: { rightUpperArm: [0, 0, -100] } },
            { t: 1, pose: { rightUpperArm: [0, 0, 0] } },
        ],
    },
    arm_wave: {
        gloss: 'test', mask: ['rightArm', 'rightHand'], duration: 1, fadeIn: 0.2, fadeOut: 0.2,
        keys: [{ t: 0, pose: { rightUpperArm: [10, 0, 0] } }, { t: 1, pose: { rightUpperArm: [10, 0, 0] } }],
    },
    head_nod: {
        gloss: 'test', mask: ['head'], duration: 1, fadeIn: 0.1, fadeOut: 0.1,
        keys: [{ t: 0, pose: { head: [5, 0, 0] } }, { t: 1, pose: { head: [5, 0, 0] } }],
    },
};

const step = (player, seconds, dt = 0.05) => {
    let out = {};
    for (let t = 0; t < seconds - 1e-9; t += dt) out = player.update(dt);
    return out;
};

test('sampleGesture interpolates between keys and holds at the ends', () => {
    const mid = sampleGesture(LIB.arm_up, 0.5).rightUpperArm;
    assert.deepEqual(mid, [0, 0, -100]);
    const quarter = sampleGesture(LIB.arm_up, 0.25).rightUpperArm;
    assert.ok(quarter[2] < -40 && quarter[2] > -60, `smoothstep midpoint, got ${quarter[2]}`);
    assert.deepEqual(sampleGesture(LIB.arm_up, 5).rightUpperArm, [0, 0, 0]); // clamped past the end
});

test('play() returns false for an unknown gesture and starts nothing', () => {
    const p = new GesturePlayer(LIB);
    assert.equal(p.play('moonwalk'), false);
    assert.deepEqual(p.update(0.1), {});
});

test('the envelope fades in, reaches full weight, then fades out to exactly 0', () => {
    const p = new GesturePlayer(LIB);
    p.play('arm_up');
    const early = step(p, 0.1).rightUpperArm.weight;
    const full = step(p, 0.9).rightUpperArm.weight;  // t = 1.0 s
    assert.ok(early > 0 && early < 0.2, `early ${early}`);
    assert.equal(full, 1);
    const last = step(p, 1.0);                       // t = 2.0 s: finished
    assert.equal(last.rightUpperArm.weight, 0);      // emitted once at weight 0 ...
    assert.deepEqual(p.update(0.05), {});            // ... then gone
    assert.equal(p.isActive('arm_up'), false);
});

test('amplitude scales the weight', () => {
    const p = new GesturePlayer(LIB);
    p.play('arm_up', { amplitude: 0.5 });
    const out = step(p, 1.0);
    assert.equal(out.rightUpperArm.weight, 0.5);
});

test('cooldown blocks a second gesture until it expires; force overrides', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 6 });
    assert.equal(p.play('head_nod'), true);
    step(p, 1.2);
    assert.equal(p.play('head_nod'), false, 'inside cooldown');
    assert.equal(p.play('head_nod', { force: true }), true, 'forced');
    step(p, 7);
    assert.equal(p.play('head_nod'), true, 'after cooldown');
});

test('gestures on different regions play together', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    p.play('head_nod');
    const out = step(p, 0.5);
    assert.ok(out.rightUpperArm && out.head);
    assert.deepEqual(p.activeNames().sort(), ['arm_up', 'head_nod']);
});

test('a gesture claiming the same region supersedes the older one quickly', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    step(p, 1.0);                                    // arm_up at full weight
    p.play('arm_wave');                              // same region
    const out = step(p, 0.3);
    assert.equal(p.isActive('arm_up'), false, 'older gesture is gone after its short fade');
    assert.ok(out.rightUpperArm.weight > 0);
    const after = step(p, 0.2);
    assert.ok(after.rightUpperArm.weight <= 1);
});

test('overlapping instances blend without the weight ever exceeding 1', () => {
    const p = new GesturePlayer(LIB, { cooldownSec: 0 });
    p.play('arm_up');
    step(p, 1.0);
    p.play('arm_wave');
    for (let i = 0; i < 20; i++) {
        const w = p.update(0.02).rightUpperArm?.weight ?? 0;
        assert.ok(w >= 0 && w <= 1, `weight ${w}`);
    }
});

test('update() is deterministic for the same inputs', () => {
    const run = () => {
        const p = new GesturePlayer(LIB);
        p.play('arm_up');
        return JSON.stringify(step(p, 1.3));
    };
    assert.equal(run(), run());
});
```

`tests/avatar/gesture-geometry.test.mjs`:

```javascript
/**
 * Forward-kinematics checks: at its signature pose, does each gesture put the
 * hands / head where the gesture name promises, on the real VRoid skeleton?
 * Distances are in metres. Tolerances are deliberately generous (landmarks are
 * approximate); the preview page is the final judge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, palm, faceLandmark, landmark, dist } from '../helpers/fk.mjs';
import { GESTURES } from '../../src/avatar/vrm/gesture-library.js';
import { sampleGesture } from '../../src/avatar/vrm/gesture-player.js';
import { REST_POSE, ADDITIVE_REGIONS, regionOf } from '../../src/avatar/vrm/vrm-pose-config.js';

/** Full-weight pose of a gesture at normalized time u, merged over the rest pose. */
function poseAt(name, u = GESTURES[name].peak ?? 0) {
    const bones = {};
    for (const [b, e] of Object.entries(REST_POSE)) bones[b] = e.slice();
    for (const [bone, euler] of Object.entries(sampleGesture(GESTURES[name], u))) {
        const base = bones[bone] ?? [0, 0, 0];
        bones[bone] = ADDITIVE_REGIONS.has(regionOf(bone))
            ? [base[0] + euler[0], base[1] + euler[1], base[2] + euler[2]]
            : euler;
    }
    return solve(bones);
}

const REST = solve(REST_POSE);
const restHead = REST.head.pos;
const near = (a, b, tol, msg) => assert.ok(dist(a, b) <= tol, `${msg}: ${dist(a, b).toFixed(3)} m > ${tol} m`);

test('rest pose: arms hang by the sides, palms below the hips', () => {
    assert.ok(palm(REST, 'left')[1] < REST.hips.pos[1], 'left palm below hips');
    assert.ok(palm(REST, 'right')[1] < REST.hips.pos[1], 'right palm below hips');
    assert.ok(Math.abs(palm(REST, 'left')[0]) < 0.30, 'left palm close to the body');
});

test('wave: right palm rises above the shoulder, beside the head', () => {
    const s = poseAt('wave');
    assert.ok(palm(s, 'right')[1] > s.rightUpperArm.pos[1] + 0.12, 'above shoulder');
    assert.ok(palm(s, 'right')[0] < -0.15, 'out to the right side');
});

test('wave_goodbye: right palm rises above the shoulder', () => {
    const s = poseAt('wave_goodbye');
    assert.ok(palm(s, 'right')[1] > s.rightUpperArm.pos[1] + 0.12);
});

test('hand_to_chin: right palm reaches the chin', () => {
    const s = poseAt('hand_to_chin');
    near(palm(s, 'right'), faceLandmark(s, 'chin'), 0.10, 'palm to chin');
});

test('cover_mouth: right palm reaches the mouth', () => {
    const s = poseAt('cover_mouth');
    near(palm(s, 'right'), faceLandmark(s, 'mouth'), 0.10, 'palm to mouth');
});

test('hair_tuck: right palm reaches the right ear', () => {
    const s = poseAt('hair_tuck');
    near(palm(s, 'right'), faceLandmark(s, 'rightEar'), 0.12, 'palm to right ear');
});

test('facepalm: right palm reaches the eyes', () => {
    const s = poseAt('facepalm');
    near(palm(s, 'right'), faceLandmark(s, 'eyes'), 0.12, 'palm to eyes');
});

test('hand_on_hip: right palm sits at the side of the hip', () => {
    const s = poseAt('hand_on_hip');
    near(palm(s, 'right'), [s.hips.pos[0] - 0.19, s.hips.pos[1] + 0.04, s.hips.pos[2]], 0.10, 'palm to hip');
});

test('point: the right index fingertip is well forward of the body', () => {
    const s = poseAt('point');
    const tip = landmark(s, 'rightIndexDistal', [-0.03, 0, 0]);
    assert.ok(tip[2] > 0.28, `index tip z = ${tip[2].toFixed(3)}`);
});

test('peace_sign: right palm is raised beside the face', () => {
    const s = poseAt('peace_sign');
    near(palm(s, 'right'), [-0.2, 1.45, 0.2], 0.12, 'palm to cheek height');
});

test('clap: both palms meet in front of the chest', () => {
    const s = poseAt('clap');
    near(palm(s, 'left'), palm(s, 'right'), 0.08, 'palm to palm');
    assert.ok(palm(s, 'left')[2] > 0.15, 'in front of the body');
});

test('hug_self: each palm lands on the opposite upper arm', () => {
    const s = poseAt('hug_self');
    near(palm(s, 'right'), [0.16, 1.22, 0.14], 0.12, 'right palm to left arm');
    near(palm(s, 'left'), [-0.16, 1.14, 0.19], 0.12, 'left palm to right arm');
});

test('arms_crossed: palms land near the opposite elbows, in front of the chest', () => {
    const s = poseAt('arms_crossed');
    assert.ok(palm(s, 'right')[0] > 0.05, 'right palm crossed to the left side');
    assert.ok(palm(s, 'left')[0] < -0.05, 'left palm crossed to the right side');
    assert.ok(palm(s, 'right')[2] > 0.08 && palm(s, 'left')[2] > 0.08, 'in front');
});

test('hands_behind_back: both palms are behind the hips', () => {
    const s = poseAt('hands_behind_back');
    assert.ok(palm(s, 'left')[2] < -0.06, `left z ${palm(s, 'left')[2].toFixed(3)}`);
    assert.ok(palm(s, 'right')[2] < -0.06, `right z ${palm(s, 'right')[2].toFixed(3)}`);
});

test('fidget_hands: hands meet low in front of the hips', () => {
    const s = poseAt('fidget_hands');
    near(palm(s, 'left'), palm(s, 'right'), 0.12, 'hands together');
    assert.ok(palm(s, 'left')[2] > 0.08, 'in front of the body');
});

test('shrug: shoulders rise and the hands are out to the sides and forward', () => {
    const s = poseAt('shrug');
    assert.ok(s.leftUpperArm.pos[1] > REST.leftUpperArm.pos[1] + 0.02, 'left shoulder up');
    assert.ok(s.rightUpperArm.pos[1] > REST.rightUpperArm.pos[1] + 0.02, 'right shoulder up');
    assert.ok(palm(s, 'left')[0] > 0.30 && palm(s, 'right')[0] < -0.30, 'hands out to the sides');
    assert.ok(palm(s, 'left')[2] > 0.05 && palm(s, 'right')[2] > 0.05, 'hands forward');
    assert.ok(s.leftLowerArm.pos[0] < 0.25, 'elbows tucked near the body');
});

test('bow: the head drops and moves well forward', () => {
    const s = poseAt('bow');
    assert.ok(s.head.pos[1] < restHead[1] - 0.03, 'head lower');
    assert.ok(s.head.pos[2] > restHead[2] + 0.15, 'head forward');
});

test('lean_forward: the head moves toward the viewer', () => {
    const s = poseAt('lean_forward');
    assert.ok(s.head.pos[2] > restHead[2] + 0.05, `dz ${(s.head.pos[2] - restHead[2]).toFixed(3)}`);
});

test('nod, shake_head and head_tilt keep the head position (rotation only)', () => {
    for (const name of ['nod', 'shake_head', 'head_tilt']) {
        const s = poseAt(name);
        near(s.head.pos, restHead, 0.03, `${name} head moved`);
    }
});
```

- [ ] **Step 2: Run them to verify they fail**

```bash
node --test --no-warnings tests/avatar/gesture-library.test.mjs tests/avatar/gesture-player.test.mjs tests/avatar/gesture-geometry.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `gesture-library.js` / `gesture-player.js`.

- [ ] **Step 3: Implement the library and the player**

The arm numbers in the library were solved with the forward-kinematics helper so each hand lands on its target on the real skeleton (hand to chin, mouth, ear, hip and so on); the geometry tests re-check every one. They are a first pass: Task 8 tunes them visually.

`src/avatar/vrm/gesture-library.js`:

```javascript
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
```

`src/avatar/vrm/gesture-player.js`:

```javascript
/**
 * Gesture player — pure math, no rendering, no timers.
 *
 * Call play(name) to start a gesture and update(dt) once per frame. update()
 * returns, for every bone currently owned by a gesture:
 *   { [bone]: { euler: [x, y, z] degrees, weight: 0..1 } }
 * The caller blends:  final = base * (1 - weight) + euler * weight   (absolute)
 * or                  final = base + euler * weight                  (additive)
 * (see ADDITIVE_REGIONS in vrm-pose-config.js).
 *
 * Rules:
 * - A gesture that claims a body region another gesture holds fades that older
 *   gesture out quickly (SUPERSEDE_FADE seconds) while the new one fades in.
 * - A cooldown stops gestures from stacking back to back.
 * - The clock is advanced only by update(dt), so behaviour is deterministic.
 */

import { GESTURES, DEFAULT_FADE_IN, DEFAULT_FADE_OUT } from './gesture-library.js';

const SUPERSEDE_FADE = 0.25;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const c = clamp01(x); return c * c * (3 - 2 * c); };

/** Interpolate one bone's euler through the keys that mention it. */
function sampleBone(keys, bone, u) {
    let prev = null;
    let next = null;
    for (const k of keys) {
        const pose = k.pose[bone];
        if (!pose) continue;
        if (k.t <= u) prev = { t: k.t, pose };
        if (k.t >= u && !next) next = { t: k.t, pose };
    }
    if (!prev) return next.pose.slice();
    if (!next || next.t === prev.t) return prev.pose.slice();
    const s = smooth((u - prev.t) / (next.t - prev.t));
    return [
        prev.pose[0] + (next.pose[0] - prev.pose[0]) * s,
        prev.pose[1] + (next.pose[1] - prev.pose[1]) * s,
        prev.pose[2] + (next.pose[2] - prev.pose[2]) * s,
    ];
}

/** Sample every bone of a gesture at normalized time u (0..1). */
export function sampleGesture(def, u) {
    const bones = new Set();
    for (const k of def.keys) for (const b of Object.keys(k.pose)) bones.add(b);
    const out = {};
    for (const b of bones) out[b] = sampleBone(def.keys, b, clamp01(u));
    return out;
}

export class GesturePlayer {
    /**
     * @param {Object} [library=GESTURES]
     * @param {{cooldownSec?: number}} [options]
     */
    constructor(library = GESTURES, { cooldownSec = 6 } = {}) {
        this.library = library;
        this.cooldownSec = cooldownSec;
        this._clock = 0;
        this._lastStart = -Infinity;
        this._active = [];
    }

    /**
     * Start a gesture.
     * @param {string} name
     * @param {{amplitude?: number, force?: boolean}} [options]
     * @returns {boolean} true when the gesture started
     */
    play(name, { amplitude = 1, force = false } = {}) {
        const def = this.library[name];
        if (!def) return false;
        if (!force && this._clock - this._lastStart < this.cooldownSec) return false;

        for (const other of this._active) {
            if (other.def.mask.some((r) => def.mask.includes(r))) {
                const shortened = other.age + SUPERSEDE_FADE;
                if (shortened < other.endAge) {
                    other.endAge = shortened;
                    other.fadeOut = Math.min(other.fadeOut, SUPERSEDE_FADE);
                }
            }
        }

        this._active.push({
            name,
            def,
            age: 0,
            amplitude: clamp01(amplitude),
            fadeIn: def.fadeIn ?? DEFAULT_FADE_IN,
            fadeOut: def.fadeOut ?? DEFAULT_FADE_OUT,
            endAge: def.duration,
        });
        this._lastStart = this._clock;
        return true;
    }

    /** @returns {boolean} true while the named gesture is playing. */
    isActive(name) {
        return this._active.some((a) => a.name === name);
    }

    /** @returns {string[]} names of gestures currently playing. */
    activeNames() {
        return this._active.map((a) => a.name);
    }

    /**
     * Advance time and compute the per-bone output.
     * @param {number} dt seconds
     * @returns {Object<string, {euler: number[], weight: number}>}
     */
    update(dt) {
        this._clock += dt;
        const out = {};
        const finished = [];

        for (const inst of this._active) {
            inst.age += dt;
            const age = Math.min(inst.age, inst.endAge);
            const wIn = inst.fadeIn > 0 ? smooth(age / inst.fadeIn) : 1;
            const wOut = inst.fadeOut > 0 ? smooth((inst.endAge - age) / inst.fadeOut) : 1;
            const weight = Math.min(wIn, wOut) * inst.amplitude;
            const u = inst.def.duration > 0 ? inst.age / inst.def.duration : 1;
            const sampled = sampleGesture(inst.def, u);

            for (const [bone, euler] of Object.entries(sampled)) {
                const prev = out[bone];
                if (!prev) {
                    out[bone] = { euler, weight };
                } else {
                    // Newer instance layered over an older one still fading out.
                    const w = 1 - (1 - prev.weight) * (1 - weight);
                    const mix = (a, b) => (w > 0 ? (a * prev.weight * (1 - weight) + b * weight) / w : 0);
                    out[bone] = {
                        euler: [mix(prev.euler[0], euler[0]), mix(prev.euler[1], euler[1]), mix(prev.euler[2], euler[2])],
                        weight: w,
                    };
                }
            }
            if (inst.age >= inst.endAge) finished.push(inst);
        }

        // Finished gestures were emitted once at weight 0 above, so the caller
        // returns those bones exactly to base before they disappear.
        if (finished.length) this._active = this._active.filter((a) => !finished.includes(a));
        return out;
    }
}
```

- [ ] **Step 4: Run them to verify they pass**

```bash
node --test --no-warnings tests/avatar/gesture-library.test.mjs tests/avatar/gesture-player.test.mjs tests/avatar/gesture-geometry.test.mjs
```

Expected: all PASS. If a geometry test fails after you later tune a pose, either the pose drifted away from its purpose (fix the pose) or the landmark tolerance is wrong for a model (loosen the tolerance and say why in a comment); never delete the check.

- [ ] **Step 5: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/gesture-library.js src/avatar/vrm/gesture-player.js tests/avatar/gesture-library.test.mjs tests/avatar/gesture-player.test.mjs tests/avatar/gesture-geometry.test.mjs
git commit -m "feat(vrm): add the 20-gesture library, validator, player and geometry checks"
```

---

### Task 3: The 3D brain — emotion map, `VrmAvatarCore`, frame applier

**Files:**
- Create: `src/avatar/vrm/vrm-emotion-map.js`, `src/avatar/vrm/vrm-core.js`, `src/avatar/vrm/vrm-frame.js`
- Test: `tests/avatar/vrm-emotion-map.test.mjs`, `tests/avatar/vrm-core.test.mjs`, `tests/avatar/vrm-frame.test.mjs`

**Interfaces:**
- Consumes (Tasks 1-2): `VrmCapabilityRegistry`, `REST_POSE`, `ADDITIVE_REGIONS`, `regionOf`, `HEAD_AXES`, `HEAD_NECK_SPLIT`, `LOOKAT_INPUT_DEG`, `LOOKAT_AXES`, `BREATH_PITCH_DEG`, `GesturePlayer`, `HINT_DEFAULT_GESTURES`; the existing `IdleAnimator`, `GazeAnimator`, `MotionEngine`, `MouthSync`, `MotionIntentMapper`, `PARAM_IDS` (unchanged, in `src/avatar/`).
- Produces (`vrm-emotion-map.js`): `EMOTION_EXPRESSIONS`, `EMOTION_LABELS`, `emotionToExpressions(label, intensity) -> {happy, angry, sad, relaxed, surprised}`, `lingerSeconds(label)`.
- Produces (`vrm-core.js`): `class VrmAvatarCore { constructor({gesturePlayer?, rng?}); handleStateChange(state); handleTypingRhythm(r); handleMouthAmplitude(a); handleExternalMouthControl(active); setCursorInfluence(map); handleComplexIntent(intent); update(dt) -> {expressions, bones, lookAt: {yaw, pitch}}; player }`.
- Produces (`vrm-frame.js`): `applyFrame(vrm, frame)`, `resetFrameWarnings()`.

- [ ] **Step 1: Write the failing tests**

`tests/avatar/vrm-emotion-map.test.mjs` (reads the real label list out of `src/llm/llm-interface.js`, so a new label added to the prompt without a mapping fails here):

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
    EMOTION_EXPRESSIONS, EMOTION_LABELS, emotionToExpressions, lingerSeconds,
} from '../../src/avatar/vrm/vrm-emotion-map.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Labels the LLM is told it may use, read from the real prompt text. */
function promptLabels() {
    const text = readFileSync(join(root, 'src', 'llm', 'llm-interface.js'), 'utf8');
    const m = text.match(/Valid labels:([\s\S]*?)\n- Pick labels/);
    assert.ok(m, 'could not find the "Valid labels:" list in llm-interface.js');
    return m[1].split(/[,\s]+/).filter(Boolean);
}

test('every label the LLM prompt offers has an expression mapping', () => {
    const labels = promptLabels();
    assert.ok(labels.length >= 25, `parsed ${labels.length} labels`);
    for (const label of labels) {
        assert.ok(EMOTION_LABELS.includes(label), `missing label "${label}"`);
    }
});

test('every label yields a full, bounded weight set', () => {
    for (const label of EMOTION_LABELS) {
        const w = emotionToExpressions(label, 1);
        assert.deepEqual(Object.keys(w).sort(), [...EMOTION_EXPRESSIONS].sort(), label);
        for (const v of Object.values(w)) assert.ok(v >= 0 && v <= 0.9, `${label}: ${v}`);
    }
});

test('neutral and unknown labels are all zeros', () => {
    for (const label of ['neutral', 'not-a-label', '', null, undefined]) {
        assert.ok(Object.values(emotionToExpressions(label, 1)).every((v) => v === 0), String(label));
    }
});

test('intensity scales the weights and is clamped to 0..1', () => {
    const half = emotionToExpressions('happy', 0.5).happy;
    const full = emotionToExpressions('happy', 1).happy;
    assert.ok(half > 0 && half < full);
    assert.equal(emotionToExpressions('happy', 7).happy, full);
    assert.equal(emotionToExpressions('happy', -3).happy, 0);
    assert.equal(emotionToExpressions('happy', NaN).happy, emotionToExpressions('happy', 0.8).happy);
});

test('labels are matched case-insensitively', () => {
    assert.deepEqual(emotionToExpressions('HAPPY', 1), emotionToExpressions('happy', 1));
});

test('linger times mirror the Live2D controller and default sensibly', () => {
    assert.equal(lingerSeconds('longing'), 8);
    assert.equal(lingerSeconds('surprised'), 1.2);
    assert.equal(lingerSeconds('neutral'), 0);
    assert.equal(lingerSeconds('menacing'), 3); // not listed -> default
});
```

`tests/avatar/vrm-core.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { VrmAvatarCore } from '../../src/avatar/vrm/vrm-core.js';
import { GesturePlayer } from '../../src/avatar/vrm/gesture-player.js';
import { GESTURES } from '../../src/avatar/vrm/gesture-library.js';
import { REST_POSE } from '../../src/avatar/vrm/vrm-pose-config.js';
import { PARAM_IDS } from '../../src/avatar/avatar-config.js';

const DT = 1 / 60;

/** MotionEngine seeds its phases from Math.random; pin it so two cores match. */
function seeded(fn) {
    const original = Math.random;
    let s = 42;
    Math.random = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
    try { return fn(); } finally { Math.random = original; }
}

const makeCore = () => seeded(() => new VrmAvatarCore({ rng: () => 0.5 }));

function run(core, seconds) {
    let frame;
    for (let t = 0; t < seconds - 1e-9; t += DT) frame = core.update(DT);
    return frame;
}

const allFinite = (frame) => {
    const nums = [
        ...Object.values(frame.expressions),
        ...Object.values(frame.bones).flat(),
        frame.lookAt.yaw, frame.lookAt.pitch,
    ];
    return nums.every(Number.isFinite);
};

test('a frame has expressions, bones and lookAt, and the arms start at the rest pose', () => {
    const core = makeCore();
    const f = run(core, 0.2);
    for (const name of ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'blinkLeft', 'blinkRight', 'aa', 'ih', 'ou', 'ee', 'oh']) {
        assert.ok(name in f.expressions, name);
    }
    assert.deepEqual(f.bones.leftUpperArm, REST_POSE.leftUpperArm);
    assert.deepEqual(f.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.ok(allFinite(f));
});

test('an emotion intent eases the matching expression in', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 1 } });
    const f = run(core, 1.0);
    assert.ok(f.expressions.happy > 0.6, `happy ${f.expressions.happy}`);
    assert.ok(f.expressions.sad < 0.05);
});

test('the emotion lingers, then eases back to neutral', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'surprised', intensity: 1 } }); // linger 1.2 s
    assert.ok(run(core, 0.8).expressions.surprised > 0.4, 'still showing');
    assert.ok(run(core, 6).expressions.surprised < 0.05, 'faded');
});

test('THINKING cancels the pending fade so a coming reply is not wiped', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'surprised', intensity: 1 } });
    core.handleStateChange('THINKING');
    assert.ok(run(core, 10).expressions.surprised > 0.4);
});

test('an explicit neutral beat clears the emotion immediately', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 1 } });
    run(core, 1);
    core.handleComplexIntent({ emotion: { label: 'neutral', intensity: 0.5 } });
    assert.ok(run(core, 2).expressions.happy < 0.05);
});

test('blinking closes and reopens the eyes', () => {
    const core = makeCore();
    let max = 0;
    let last = 1;
    for (let t = 0; t < 9; t += DT) {
        const f = core.update(DT);
        max = Math.max(max, f.expressions.blinkLeft);
        last = f.expressions.blinkLeft;
    }
    assert.ok(max > 0.8, `blink peak ${max}`);   // frames rarely land exactly on the peak
    assert.ok(last <= 1);
});

test('mouth amplitude drives the aa viseme; going IDLE (stop) releases it to zero', () => {
    const core = makeCore();
    core.handleStateChange('RESPONDING');
    core.handleExternalMouthControl(true);
    let f;
    for (let i = 0; i < 90; i++) { core.handleMouthAmplitude(0.8); f = core.update(DT); }
    assert.ok(f.expressions.aa > 0.3, `aa ${f.expressions.aa}`);
    core.handleExternalMouthControl(false);
    core.handleStateChange('IDLE');                // MouthSync.stop(): the real end-of-speech path
    f = run(core, 1);
    assert.ok(f.expressions.aa < 0.02 && f.expressions.ih < 0.02, `aa ${f.expressions.aa}`);
});

test('a stream of zero amplitudes also releases the mouth', () => {
    const core = makeCore();
    core.handleExternalMouthControl(true);
    for (let i = 0; i < 60; i++) { core.handleMouthAmplitude(0.8); core.update(DT); }
    core.handleExternalMouthControl(false);
    let f;
    for (let i = 0; i < 90; i++) { core.handleMouthAmplitude(0); f = core.update(DT); }
    assert.ok(f.expressions.aa < 0.02, `aa ${f.expressions.aa}`);
});

test('an LLM gesture moves the arm, then returns it exactly to rest', () => {
    const core = makeCore();
    run(core, 0.1);
    core.handleComplexIntent({ gesture: 'wave' });
    const mid = run(core, 1.5);
    assert.notDeepEqual(mid.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.ok(mid.bones.rightUpperArm[2] < 40, 'arm raised from hanging');
    const after = run(core, 4);
    assert.deepEqual(after.bones.rightUpperArm, REST_POSE.rightUpperArm);
    assert.deepEqual(after.bones.rightLowerArm, REST_POSE.rightLowerArm);
});

test('an unknown gesture name is ignored without throwing', () => {
    const core = makeCore();
    assert.doesNotThrow(() => core.handleComplexIntent({ gesture: 'moonwalk' }));
    assert.deepEqual(run(core, 0.5).bones.rightUpperArm, REST_POSE.rightUpperArm);
});

test('head gestures add to the sway instead of replacing it', () => {
    const a = makeCore();
    const b = makeCore();
    run(a, 0.3); run(b, 0.3);
    b.handleComplexIntent({ gesture: 'nod' });
    const fa = run(a, 0.35);
    const fb = run(b, 0.35);
    assert.ok(fb.bones.head[0] - fa.bones.head[0] > 3, `nod added ${fb.bones.head[0] - fa.bones.head[0]} deg`);
});

test('actionHints fall back to a default gesture, at most once per 20 s', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), true);
    run(core, 5);   // gesture finished, player cooldown (6 s) also passed soon after
    run(core, 2);
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), false, 'hint cooldown still running');
    run(core, 14);
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true } });
    assert.equal(core.player.isActive('fidget_hands'), true, 'allowed again after 20 s');
});

test('an explicit gesture wins over the hint default', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'shy', intensity: 0.8 }, actionHints: { shy: true }, gesture: 'nod' });
    assert.equal(core.player.isActive('nod'), true);
    assert.equal(core.player.isActive('fidget_hands'), false);
});

test('false hints and intents without hints do nothing', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 0.8 }, actionHints: { shy: false } });
    core.handleComplexIntent({ emotion: { label: 'happy', intensity: 0.8 } });
    core.handleComplexIntent(null);
    core.handleComplexIntent({});
    assert.deepEqual(core.player.activeNames(), []);
});

test('cursor influence turns the head and the eyes', () => {
    const a = makeCore();
    const b = makeCore();
    b.setCursorInfluence({ [PARAM_IDS.ANGLE_X]: 10, [PARAM_IDS.EYE_BALL_X]: 0.5 });
    const fa = run(a, 0.5);
    const fb = run(b, 0.5);
    assert.ok(Math.abs(fb.bones.head[1] - fa.bones.head[1]) > 4, 'head yaw changed');
    assert.ok(Math.abs(fb.lookAt.yaw - fa.lookAt.yaw) > 30, 'eyes moved');
});

test('gaze is clamped to the lookAt input range', () => {
    const core = makeCore();
    core.setCursorInfluence({ [PARAM_IDS.EYE_BALL_X]: 5, [PARAM_IDS.EYE_BALL_Y]: -5 });
    const f = run(core, 0.5);
    assert.ok(Math.abs(f.lookAt.yaw) <= 90 && Math.abs(f.lookAt.pitch) <= 90);
});

test('zero and huge time steps never produce NaN or Infinity', () => {
    const core = makeCore();
    core.handleComplexIntent({ emotion: { label: 'excited', intensity: 1 }, gesture: 'clap' });
    assert.ok(allFinite(core.update(0)));
    assert.ok(allFinite(core.update(5)));
    assert.ok(allFinite(core.update(0.0001)));
});

test('an unknown emotion label is treated as neutral, not an error', () => {
    const core = makeCore();
    assert.doesNotThrow(() => core.handleComplexIntent({ emotion: { label: 'zzz', intensity: 'high' } }));
    assert.ok(allFinite(run(core, 0.5)));
});

test('a gesture this model has disabled is ignored, even though the LLM may still ask for it', () => {
    const { wave: _removed, ...withoutWave } = GESTURES;
    const core = seeded(() => new VrmAvatarCore({ gesturePlayer: new GesturePlayer(withoutWave) }));
    assert.doesNotThrow(() => core.handleComplexIntent({ gesture: 'wave' }));
    assert.deepEqual(core.player.activeNames(), []);
    assert.deepEqual(run(core, 3).bones.rightUpperArm, REST_POSE.rightUpperArm);
});

test('a custom gesture player (e.g. a different cooldown) can be injected', () => {
    const core = seeded(() => new VrmAvatarCore({ gesturePlayer: new GesturePlayer(undefined, { cooldownSec: 0 }) }));
    core.handleComplexIntent({ gesture: 'nod' });
    core.handleComplexIntent({ gesture: 'wave' });
    assert.equal(core.player.isActive('wave'), true);
});
```

`tests/avatar/vrm-frame.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFrame, resetFrameWarnings } from '../../src/avatar/vrm/vrm-frame.js';

function mockVrm({ bones = [], expressions = [], lookAt = true } = {}) {
    const rotations = {};
    const values = {};
    return {
        rotations,
        values,
        humanoid: {
            getNormalizedBoneNode: (name) => (bones.includes(name)
                ? { rotation: { set: (x, y, z) => { rotations[name] = [x, y, z]; } } }
                : null),
        },
        expressionManager: {
            getExpression: (name) => (expressions.includes(name) ? {} : null),
            setValue: (name, v) => { values[name] = v; },
        },
        lookAt: lookAt ? { yaw: 0, pitch: 0 } : null,
    };
}

const FRAME = {
    expressions: { happy: 0.5, blinkLeft: 2, aa: -1 },
    bones: { head: [90, 0, 0], leftUpperArm: [0, 0, -75] },
    lookAt: { yaw: 10, pitch: -5 },
};

test('bone rotations are written in radians', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head', 'leftUpperArm'], expressions: ['happy', 'blinkLeft', 'aa'] });
    applyFrame(vrm, FRAME);
    assert.ok(Math.abs(vrm.rotations.head[0] - Math.PI / 2) < 1e-9);
    assert.ok(Math.abs(vrm.rotations.leftUpperArm[2] + 75 * Math.PI / 180) < 1e-9);
});

test('expression weights are clamped to 0..1', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head'], expressions: ['happy', 'blinkLeft', 'aa'] });
    applyFrame(vrm, FRAME);
    assert.equal(vrm.values.happy, 0.5);
    assert.equal(vrm.values.blinkLeft, 1);
    assert.equal(vrm.values.aa, 0);
});

test('lookAt yaw and pitch are passed through', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head'], expressions: ['happy'] });
    applyFrame(vrm, FRAME);
    assert.equal(vrm.lookAt.yaw, 10);
    assert.equal(vrm.lookAt.pitch, -5);
});

test('a missing bone or expression is skipped and warned about only once', () => {
    resetFrameWarnings();
    const warnings = [];
    const original = console.warn;
    console.warn = (m) => warnings.push(m);
    try {
        const vrm = mockVrm({ bones: ['head'], expressions: ['happy'] });
        applyFrame(vrm, FRAME);
        applyFrame(vrm, FRAME);
        applyFrame(vrm, FRAME);
    } finally {
        console.warn = original;
    }
    assert.ok(warnings.some((w) => w.includes('leftUpperArm')));
    assert.ok(warnings.some((w) => w.includes('blinkLeft')));
    assert.equal(warnings.filter((w) => w.includes('leftUpperArm')).length, 1, 'warned once per name');
});

test('a model without expressions or lookAt does not crash', () => {
    resetFrameWarnings();
    const vrm = mockVrm({ bones: ['head', 'leftUpperArm'], lookAt: false });
    delete vrm.expressionManager;
    assert.doesNotThrow(() => applyFrame(vrm, FRAME));
});
```

- [ ] **Step 2: Run them to verify they fail**

```bash
node --test --no-warnings tests/avatar/vrm-emotion-map.test.mjs tests/avatar/vrm-core.test.mjs tests/avatar/vrm-frame.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for the three new modules.

- [ ] **Step 3: Implement the three modules**

`src/avatar/vrm/vrm-emotion-map.js`:

```javascript
/**
 * Emotion label -> VRM expression weights.
 *
 * VRoid 1.0 exports only the standard expression presets (happy, angry, sad,
 * relaxed, surprised), so every label is expressed as a mix of those five.
 * Model-specific custom expressions can be added later without touching the
 * labels. 'neutral' maps to all zeros.
 */

/** The emotion layer's expression names (the blink and viseme layers are separate). */
export const EMOTION_EXPRESSIONS = Object.freeze(['happy', 'angry', 'sad', 'relaxed', 'surprised']);

/**
 * Every label the LLM prompt or the response parser may produce.
 * tests/avatar/vrm-emotion-map.test.mjs checks this against the prompt text.
 */
export const EMOTION_LABELS = Object.freeze([
    'happy', 'sad', 'crying', 'anger', 'angry', 'dark', 'playful', 'surprised', 'embarrassed',
    'excited', 'sleepy', 'smug', 'love', 'confused', 'scared', 'disgusted', 'determined',
    'curious', 'shy', 'grateful', 'hesitant', 'melancholic', 'flustered', 'tender', 'calm',
    'longing', 'lonely', 'kind', 'neutral', 'menacing',
]);

const MIX = {
    happy:       { happy: 1.0 },
    excited:     { happy: 1.0, surprised: 0.25 },
    playful:     { happy: 0.6, relaxed: 0.2 },
    smug:        { relaxed: 0.5, happy: 0.25 },
    love:        { happy: 0.7, relaxed: 0.4 },
    tender:      { relaxed: 0.8, happy: 0.3 },
    calm:        { relaxed: 0.6 },
    kind:        { happy: 0.5, relaxed: 0.5 },
    grateful:    { happy: 0.7, relaxed: 0.3 },
    longing:     { sad: 0.5, relaxed: 0.3 },
    lonely:      { sad: 0.7 },
    melancholic: { sad: 0.6, relaxed: 0.2 },
    sad:         { sad: 1.0 },
    crying:      { sad: 1.0 },
    shy:         { happy: 0.25, sad: 0.2 },
    embarrassed: { happy: 0.3, sad: 0.3 },
    flustered:   { surprised: 0.4, happy: 0.2 },
    hesitant:    { sad: 0.3 },
    confused:    { sad: 0.2, surprised: 0.3 },
    curious:     { surprised: 0.3, happy: 0.2 },
    surprised:   { surprised: 1.0 },
    scared:      { surprised: 0.6, sad: 0.5 },
    anger:       { angry: 1.0 },
    angry:       { angry: 1.0 },
    menacing:    { angry: 0.7, relaxed: 0.2 },
    dark:        { angry: 0.4, sad: 0.3 },
    disgusted:   { angry: 0.5, sad: 0.2 },
    determined:  { angry: 0.3 },
    sleepy:      { relaxed: 0.8 },
    neutral:     {},
};

// Overall ceiling so a full-intensity label never fully distorts the face.
const MAX_WEIGHT = 0.9;

/**
 * @param {string} label emotion label (case-insensitive); unknown -> neutral
 * @param {number} intensity 0..1
 * @returns {Record<string, number>} weight for every name in EMOTION_EXPRESSIONS
 */
export function emotionToExpressions(label, intensity = 0.8) {
    const mix = MIX[String(label ?? '').toLowerCase()] ?? MIX.neutral;
    const scale = Math.min(1, Math.max(0, Number.isFinite(intensity) ? intensity : 0.8)) * MAX_WEIGHT;
    const out = {};
    for (const name of EMOTION_EXPRESSIONS) out[name] = (mix[name] ?? 0) * scale;
    return out;
}

/**
 * How long each emotion lingers after its last arc beat before easing back to
 * neutral. Values mirror AvatarController._EMOTION_DECAY_MS so both renderers
 * pace emotions the same way.
 */
const LINGER_MS = {
    longing: 8000, lonely: 8000, tender: 7000, sad: 7000, melancholic: 7000,
    calm: 6000, kind: 5000, shy: 4500, grateful: 4500, happy: 4000,
    curious: 3500, playful: 2500, embarrassed: 3500, flustered: 2500,
    confused: 3000, anger: 2000, excited: 1500, surprised: 1200, neutral: 0,
};
const DEFAULT_LINGER_MS = 3000;

/** @returns {number} linger time in seconds */
export function lingerSeconds(label) {
    const ms = LINGER_MS[String(label ?? '').toLowerCase()];
    return (ms ?? DEFAULT_LINGER_MS) / 1000;
}
```

`src/avatar/vrm/vrm-core.js`:

```javascript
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

        let gesture = typeof intent.gesture === 'string' ? intent.gesture : null;
        if (gesture) {
            this.player.play(gesture);
        } else if (intent.actionHints && this._clock - this._lastHintGesture >= HINT_GESTURE_COOLDOWN) {
            const hint = Object.keys(HINT_DEFAULT_GESTURES).find((h) => intent.actionHints[h] === true);
            if (hint && this.player.play(HINT_DEFAULT_GESTURES[hint])) {
                this._lastHintGesture = this._clock;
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
```

`src/avatar/vrm/vrm-frame.js`:

```javascript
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
```

- [ ] **Step 4: Run them to verify they pass**

```bash
node --test --no-warnings tests/avatar/vrm-emotion-map.test.mjs tests/avatar/vrm-core.test.mjs tests/avatar/vrm-frame.test.mjs
```

Expected: all PASS. (`MotionEngine` prints `[MotionEngine] Signals -> ...` lines when emotions change; that is existing behaviour, not an error.)

- [ ] **Step 5: Run the whole suite**

```bash
npm test
```

Expected: all PASS.

- [ ] **Step 6: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/vrm-emotion-map.js src/avatar/vrm/vrm-core.js src/avatar/vrm/vrm-frame.js tests/avatar/vrm-emotion-map.test.mjs tests/avatar/vrm-core.test.mjs tests/avatar/vrm-frame.test.mjs
git commit -m "feat(vrm): add VrmAvatarCore, emotion map and frame applier"
```

---

### Task 4: Per-model configuration — gesture overrides and model paths

**Files:**
- Create: `src/avatar/vrm/gesture-overrides.js`, `src/avatar/vrm/vrm-paths.js`
- Test: `tests/avatar/gesture-overrides.test.mjs`, `tests/avatar/vrm-paths.test.mjs`

**Interfaces:**
- Consumes (Task 2): `GESTURES`, `validateGesture`.
- Produces (`gesture-overrides.js`): `applyOverrides(library?, overrides) -> { library, warnings }`.
- Produces (`vrm-paths.js`, CommonJS): `resolveVrmModelPath(settings, vrmDir, fs?) -> string|null`, `usingVrmRenderer(settings, vrmDir, fs?) -> boolean`, `vrmOverridesPath(vrmPath)`, `loadVrmOverrides(vrmPath, fs?) -> Object`, `isAllowedVrmRead(requested, allowed) -> boolean`.

- [ ] **Step 1: Write the failing tests**

`tests/avatar/gesture-overrides.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOverrides } from '../../src/avatar/vrm/gesture-overrides.js';
import { GESTURES, validateLibrary } from '../../src/avatar/vrm/gesture-library.js';

test('no overrides returns an equivalent copy of the library', () => {
    const { library, warnings } = applyOverrides(GESTURES, null);
    assert.deepEqual(Object.keys(library), Object.keys(GESTURES));
    assert.deepEqual(warnings, []);
    assert.notEqual(library, GESTURES);
});

test('poseDelta is added to every key that mentions the bone', () => {
    const { library, warnings } = applyOverrides(GESTURES, { wave: { poseDelta: { rightUpperArm: [0, 5, 0] } } });
    assert.deepEqual(warnings, []);
    GESTURES.wave.keys.forEach((k, i) => {
        const before = k.pose.rightUpperArm;
        const after = library.wave.keys[i].pose.rightUpperArm;
        if (before) assert.deepEqual(after, [before[0], before[1] + 5, before[2]], `key ${i}`);
    });
});

test('bones without a delta are untouched and the original library is never mutated', () => {
    const snapshot = JSON.stringify(GESTURES);
    const { library } = applyOverrides(GESTURES, { wave: { poseDelta: { rightUpperArm: [0, 5, 0] } } });
    assert.deepEqual(library.wave.keys[0].pose.rightLowerArm, GESTURES.wave.keys[0].pose.rightLowerArm);
    assert.equal(JSON.stringify(GESTURES), snapshot);
});

test('a patched library still validates', () => {
    const { library } = applyOverrides(GESTURES, { hug_self: { poseDelta: { rightUpperArm: [0, 4, 0], leftUpperArm: [0, -4, 0] } } });
    assert.deepEqual(validateLibrary(library), []);
});

test('disabled removes the gesture for this model only', () => {
    const { library } = applyOverrides(GESTURES, { arms_crossed: { disabled: true } });
    assert.equal('arms_crossed' in library, false);
    assert.equal('arms_crossed' in GESTURES, true);
});

test('an override that breaks a joint limit is rejected with a warning', () => {
    const { library, warnings } = applyOverrides(GESTURES, { nod: { poseDelta: { head: [90, 0, 0] } } });
    assert.deepEqual(library.nod, GESTURES.nod);
    assert.ok(warnings.some((w) => w.includes('nod') && w.includes('rejected')));
});

test('unknown gestures and malformed overrides warn but never throw', () => {
    const { library, warnings } = applyOverrides(GESTURES, {
        moonwalk: { poseDelta: {} },
        wave: 'oops',
        nod: { poseDelta: { head: 'tilt' } },
        point: { poseDelta: { rightHand: [1, 2] } },
        clap: { poseDelta: [] },
    });
    assert.equal(warnings.length, 5);
    assert.deepEqual(library.nod, GESTURES.nod);
});

test('non-object override files warn and change nothing', () => {
    for (const bad of ['text', 42, [1, 2]]) {
        const { library, warnings } = applyOverrides(GESTURES, bad);
        assert.equal(warnings.length, 1, String(bad));
        assert.deepEqual(Object.keys(library), Object.keys(GESTURES));
    }
});
```

`tests/avatar/vrm-paths.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import paths from '../../src/avatar/vrm/vrm-paths.js';

const { resolveVrmModelPath, usingVrmRenderer, vrmOverridesPath, loadVrmOverrides, isAllowedVrmRead } = paths;

/** A tiny fake fs: `files` is a map of full path -> contents, `dirs` of dir -> filenames. */
function fakeFs({ files = {}, dirs = {} } = {}) {
    return {
        existsSync: (p) => p in files || p in dirs,
        readdirSync: (p) => {
            if (!(p in dirs)) throw new Error('ENOENT');
            return dirs[p];
        },
        readFileSync: (p) => {
            if (!(p in files)) throw new Error('ENOENT');
            return files[p];
        },
    };
}

const DIR = path.join('app', '3D_Models');
const inDir = (name) => path.join(DIR, name);

test('a saved model path that still exists wins', () => {
    const fs = fakeFs({ files: { 'C:\\m\\a.vrm': '' }, dirs: { [DIR]: ['z.vrm'] } });
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'C:\\m\\a.vrm' }, DIR, fs), 'C:\\m\\a.vrm');
});

test('a saved path that no longer exists falls back to the first .vrm in the folder', () => {
    const fs = fakeFs({ dirs: { [DIR]: ['notes.txt', 'b.VRM', 'a.vrm'] } });
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'C:\\gone.vrm' }, DIR, fs), inDir('a.vrm'));
});

test('no saved path and no models gives null', () => {
    assert.equal(resolveVrmModelPath({}, DIR, fakeFs({ dirs: { [DIR]: ['readme.md'] } })), null);
    assert.equal(resolveVrmModelPath({}, DIR, fakeFs()), null);
    assert.equal(resolveVrmModelPath(undefined, DIR, fakeFs()), null);
});

test('a throwing filesystem is treated as "no model", not a crash', () => {
    const exploding = { existsSync: () => { throw new Error('EACCES'); }, readdirSync: () => [] };
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'x' }, DIR, exploding), null);
});

test('the 3D renderer is used only when selected AND a model exists', () => {
    const withModel = fakeFs({ dirs: { [DIR]: ['a.vrm'] } });
    const noModel = fakeFs();
    assert.equal(usingVrmRenderer({ avatarRenderer: 'vrm' }, DIR, withModel), true);
    assert.equal(usingVrmRenderer({ avatarRenderer: 'vrm' }, DIR, noModel), false, 'selected but nothing to load -> Live2D');
    assert.equal(usingVrmRenderer({ avatarRenderer: 'live2d' }, DIR, withModel), false);
    assert.equal(usingVrmRenderer({}, DIR, withModel), false, 'Live2D is the default');
    assert.equal(usingVrmRenderer(null, DIR, withModel), false);
});

test('overrides live next to the model with a .gestures.json name', () => {
    assert.equal(vrmOverridesPath('C:\\m\\Miko.vrm'), 'C:\\m\\Miko.gestures.json');
    assert.equal(vrmOverridesPath('/m/Miko.VRM'), '/m/Miko.gestures.json');
});

test('overrides load when present and are {} when missing or malformed', () => {
    const good = fakeFs({ files: { 'C:\\m\\Miko.gestures.json': '{"nod":{"disabled":true}}' } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', good), { nod: { disabled: true } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', fakeFs()), {});
    const bad = fakeFs({ files: { 'C:\\m\\Miko.gestures.json': '{not json' } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', bad), {});
});

test('the avatar window may read only the configured model', () => {
    const allowed = path.resolve('models', 'a.vrm');
    assert.equal(isAllowedVrmRead(allowed, allowed), true);
    assert.equal(isAllowedVrmRead(path.join('models', '..', 'models', 'a.vrm'), allowed), true, 'same file, different spelling');
    assert.equal(isAllowedVrmRead(path.resolve('models', 'other.vrm'), allowed), false);
    assert.equal(isAllowedVrmRead(path.resolve('secrets.txt'), allowed), false);
    assert.equal(isAllowedVrmRead('', allowed), false);
    assert.equal(isAllowedVrmRead(undefined, allowed), false);
    assert.equal(isAllowedVrmRead(allowed, null), false);
});
```

- [ ] **Step 2: Run them to verify they fail**

```bash
node --test --no-warnings tests/avatar/gesture-overrides.test.mjs tests/avatar/vrm-paths.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement both modules**

`src/avatar/vrm/gesture-overrides.js`:

```javascript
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
```

`src/avatar/vrm/vrm-paths.js` (CommonJS on purpose: `main.js` `require()`s it; it has no Electron imports so it stays testable):

```javascript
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
```

- [ ] **Step 4: Run them to verify they pass**

```bash
node --test --no-warnings tests/avatar/gesture-overrides.test.mjs tests/avatar/vrm-paths.test.mjs
```

Expected: all PASS.

- [ ] **Step 5: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/gesture-overrides.js src/avatar/vrm/vrm-paths.js tests/avatar/gesture-overrides.test.mjs tests/avatar/vrm-paths.test.mjs
git commit -m "feat(vrm): add per-model gesture overrides and model path resolution"
```

---

### Task 5: LLM contract and timing — prompt, parser, scheduler, `renderer.js`

**Files:**
- Create: `src/avatar/vrm/gesture-schedule.js`
- Modify: `src/llm/brain-router.js`, `src/memory/prompt-builder.js`, `src/renderer.js`, `src/discord/discord-renderer.js`
- Test: `tests/avatar/gesture-schedule.test.mjs`, `tests/llm/gesture-parse.test.mjs`

**Interfaces:**
- Consumes (Task 2): `isValidGesture`, `gesturePromptBlock`, `GESTURE_NAMES`.
- Produces (`gesture-schedule.js`): `scheduleGesture(gesture, durationMs, elapsedMs, send, setTimer?) -> timerHandle|null`, `estimateSpeechMs(text) -> number`.
- Produces (`brain-router.js`): `BrainRouter._parseLLMResponse(raw)` now also returns `gesture: {name, at} | null`; `_normalizeGesture(parsed)`.
- Produces (`renderer.js`): `playEmotionArc(arc, text, actionHints = {}, gesture = null)`. Gestures go out as `AvatarBridge.sendComplexIntent({ gesture: name })`.

- [ ] **Step 1: Write the failing tests**

`tests/avatar/gesture-schedule.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleGesture, estimateSpeechMs } from '../../src/avatar/vrm/gesture-schedule.js';

test('speech estimate: 55 ms per character, clamped to 1.5 s .. 12 s', () => {
    assert.equal(estimateSpeechMs(''), 1500);
    assert.equal(estimateSpeechMs('hi'), 1500);
    assert.equal(estimateSpeechMs('x'.repeat(100)), 5500);
    assert.equal(estimateSpeechMs('x'.repeat(5000)), 12000);
    assert.equal(estimateSpeechMs(null), 1500);
    assert.equal(estimateSpeechMs(undefined), 1500);
});

function harness() {
    const sent = [];
    const timers = [];
    return {
        sent,
        timers,
        send: (name) => sent.push(name),
        setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    };
}

test('a future gesture is scheduled after at * duration', () => {
    const h = harness();
    const id = scheduleGesture({ name: 'wave', at: 0.5 }, 4000, 0, h.send, h.setTimer);
    assert.equal(id, 1);
    assert.equal(h.timers[0].ms, 2000);
    assert.deepEqual(h.sent, []);
    h.timers[0].fn();
    assert.deepEqual(h.sent, ['wave']);
});

test('elapsed time is subtracted when rescheduling against real audio', () => {
    const h = harness();
    scheduleGesture({ name: 'nod', at: 0.5 }, 4000, 500, h.send, h.setTimer);
    assert.equal(h.timers[0].ms, 1500);
});

test('a gesture just inside the 150 ms grace window fires immediately', () => {
    const h = harness();
    const id = scheduleGesture({ name: 'nod', at: 0.5 }, 4000, 2100, h.send, h.setTimer);
    assert.equal(id, null);
    assert.deepEqual(h.sent, ['nod']);
    assert.equal(h.timers.length, 0);
});

test('a gesture clearly in the past is dropped', () => {
    const h = harness();
    assert.equal(scheduleGesture({ name: 'nod', at: 0.1 }, 4000, 3000, h.send, h.setTimer), null);
    assert.deepEqual(h.sent, []);
    assert.equal(h.timers.length, 0);
});

test('no gesture, a malformed gesture or a bad duration schedules nothing', () => {
    const h = harness();
    assert.equal(scheduleGesture(null, 4000, 0, h.send, h.setTimer), null);
    assert.equal(scheduleGesture({ at: 0.5 }, 4000, 0, h.send, h.setTimer), null);
    assert.equal(scheduleGesture({ name: 'wave', at: 0.5 }, NaN, 0, h.send, h.setTimer), null);
    assert.deepEqual(h.sent, []);
    assert.equal(h.timers.length, 0);
});
```

`tests/llm/gesture-parse.test.mjs` (imports the real `brain-router.js` and `prompt-builder.js`):

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';

// brain-router imports settings.js, which reads localStorage at call time.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { default: BrainRouter } = await import('../../src/llm/brain-router.js');
const { buildSystemPrompt } = await import('../../src/memory/prompt-builder.js');
const { GESTURE_NAMES } = await import('../../src/avatar/vrm/gesture-library.js');

const reply = (extra = {}, hints = {}) => JSON.stringify({
    text: 'hello there',
    emotionArc: [{ label: 'happy', intensity: 0.8, at: 0 }],
    actionHints: hints,
    ...extra,
});

const parse = (raw) => BrainRouter._parseLLMResponse(raw);

test('a valid gesture and gestureAt are returned as { name, at }', () => {
    const r = parse(reply({ gesture: 'wave', gestureAt: 0.4 }));
    assert.deepEqual(r.gesture, { name: 'wave', at: 0.4 });
});

test('no gesture, null, or an unknown name all give null (never an error)', () => {
    assert.equal(parse(reply()).gesture, null);
    assert.equal(parse(reply({ gesture: null })).gesture, null);
    assert.equal(parse(reply({ gesture: 'moonwalk' })).gesture, null);
    assert.equal(parse(reply({ gesture: 42 })).gesture, null);
    assert.equal(parse(reply({ gesture: { name: 'wave' } })).gesture, null);
    assert.equal(parse(reply({ gesture: 'constructor' })).gesture, null);
});

test('names are normalized: case, spaces and hyphens', () => {
    assert.equal(parse(reply({ gesture: 'Hand To Chin' })).gesture.name, 'hand_to_chin');
    assert.equal(parse(reply({ gesture: ' HEAD-TILT ' })).gesture.name, 'head_tilt');
});

test('gestureAt is clamped to 0..0.8 and defaults to 0', () => {
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: 5 })).gesture.at, 0.8);
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: -2 })).gesture.at, 0);
    assert.equal(parse(reply({ gesture: 'nod', gestureAt: 'late' })).gesture.at, 0);
    assert.equal(parse(reply({ gesture: 'nod' })).gesture.at, 0);
});

test('small models that nest the gesture inside actionHints still work, and it is stripped from the hints', () => {
    const r = parse(reply({}, { shy: true, gesture: 'head_tilt', gestureAt: 0.2 }));
    assert.deepEqual(r.gesture, { name: 'head_tilt', at: 0.2 });
    assert.deepEqual(r.actionHints, { shy: true });
});

test('the existing fields are unchanged', () => {
    const r = parse(reply({ gesture: 'wave' }, { shy: true }));
    assert.equal(r.text, 'hello there');
    assert.equal(r.emotionArc[0].label, 'happy');
    assert.deepEqual(r.actionHints, { shy: true });
});

test('a truncated reply (text-field salvage path) still returns gesture: null', () => {
    const r = parse('{"text": "this got cut off mid-sent');
    assert.equal(r.gesture, null);
    assert.ok(r.text.length > 0);
});

test('the system prompt lists every gesture, with and without memory context', () => {
    const bare = buildSystemPrompt(null, null, [], null);
    const withMemory = buildSystemPrompt({ facts: [{ content: 'likes tea', confidence: 0.9 }] }, null, [], null);
    for (const name of GESTURE_NAMES) {
        assert.ok(bare.includes(name), `bare prompt missing ${name}`);
        assert.ok(withMemory.includes(name), `memory prompt missing ${name}`);
    }
    assert.ok(withMemory.includes('=== CONTEXT'), 'memory context still appended after the gesture block');
});
```

- [ ] **Step 2: Run them to verify they fail**

```bash
node --test --no-warnings tests/avatar/gesture-schedule.test.mjs tests/llm/gesture-parse.test.mjs
```

Expected: FAIL — `ERR_MODULE_NOT_FOUND` for `gesture-schedule.js`, and (once that exists) the parse tests fail because `_normalizeGesture` and the prompt block do not exist yet.

- [ ] **Step 3: Create `gesture-schedule.js`**

`src/avatar/vrm/gesture-schedule.js`:

```javascript
/**
 * Schedules one gesture against the speech timeline, using the same rule as
 * the emotion-arc beats in renderer.js: a beat that is clearly in the past
 * (more than 150 ms) is skipped, one that is within the grace window fires
 * immediately, and any other fires after the remaining delay.
 *
 * Kept as a pure function so it can be tested without a DOM or real timers.
 *
 * @param {{name: string, at: number}|null} gesture  `at` is a fraction of the duration
 * @param {number} durationMs   speech duration the fraction is measured against
 * @param {number} elapsedMs    time already elapsed on that timeline
 * @param {(name: string) => void} send
 * @param {(fn: Function, ms: number) => any} [setTimer=setTimeout]
 * @returns {any} the timer handle, or null when nothing was scheduled
 */
/**
 * Reading-speed estimate of how long a reply takes to say, used to time
 * gestures when voice is off and no real audio duration will ever arrive.
 * @param {string} text
 * @returns {number} milliseconds, clamped to 1.5 s .. 12 s
 */
export function estimateSpeechMs(text) {
    const length = typeof text === 'string' ? text.length : 0;
    return Math.min(12000, Math.max(1500, length * 55));
}

export function scheduleGesture(gesture, durationMs, elapsedMs, send, setTimer = setTimeout) {
    if (!gesture || typeof gesture.name !== 'string') return null;
    const delay = gesture.at * durationMs - elapsedMs;
    if (!Number.isFinite(delay) || delay < -150) return null;
    if (delay <= 0) {
        send(gesture.name);
        return null;
    }
    return setTimer(() => send(gesture.name), delay);
}
```

- [ ] **Step 4: Edit `src/llm/brain-router.js`**

(a) Add the import. Replace:

```js
import OpenRouterAdapter from './openrouter-adapter.js';

/**
 * Get the local adapter based on settings (LM Studio or Ollama)
```

with:

```js
import OpenRouterAdapter from './openrouter-adapter.js';
import { isValidGesture } from '../avatar/vrm/gesture-library.js';

/**
 * Get the local adapter based on settings (LM Studio or Ollama)
```

(b) Return the gesture and add `_normalizeGesture`. Replace:

```js
        return {
            text: parsed.text || '',
            emotionArc: finalArc,
            // Keep legacy .emotion as first arc entry so old callsites still work
            emotion: finalArc[0],
            actionHints: parsed.actionHints || {}
        };
    },

    _inferEmotionFromText(text) {
```

with:

```js
        // Optional body-language gesture; keep it out of the boolean actionHints.
        const { gesture: _g, gestureAt: _ga, ...cleanHints } = parsed.actionHints || {};

        return {
            text: parsed.text || '',
            emotionArc: finalArc,
            // Keep legacy .emotion as first arc entry so old callsites still work
            emotion: finalArc[0],
            actionHints: cleanHints,
            gesture: this._normalizeGesture(parsed)
        };
    },

    /**
     * Pull the optional body-language gesture out of a parsed LLM reply.
     * Accepts top-level "gesture"/"gestureAt" (as prompted) or the same keys
     * nested inside actionHints (small models sometimes nest them). Unknown or
     * malformed values become null: a bad gesture must never break a reply.
     * @returns {{name: string, at: number}|null}
     */
    _normalizeGesture(parsed) {
        const raw = parsed.gesture ?? parsed.actionHints?.gesture;
        if (typeof raw !== 'string') return null;
        const name = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (!isValidGesture(name)) return null;
        const atRaw = parsed.gestureAt ?? parsed.actionHints?.gestureAt;
        const at = typeof atRaw === 'number' && Number.isFinite(atRaw)
            ? Math.min(0.8, Math.max(0, atRaw))
            : 0;
        return { name, at };
    },

    _inferEmotionFromText(text) {
```

- [ ] **Step 5: Edit `src/memory/prompt-builder.js`**

(a) Replace:

```js
import { DEFAULT_CONFIG } from '../llm/llm-interface.js';

// Confidence thresholds for phrasing
```

with:

```js
import { DEFAULT_CONFIG } from '../llm/llm-interface.js';
import { gesturePromptBlock } from '../avatar/vrm/gesture-library.js';

// Confidence thresholds for phrasing
```

(b) Replace:

```js
    let prompt = DEFAULT_CONFIG.systemPrompt;

    const hasFacts    = memoryContext?.facts?.length > 0;
```

with:

```js
    // Body-language gestures are optional and ignored by the Live2D avatar, so
    // the block is always appended and costs a small, fixed number of tokens.
    let prompt = DEFAULT_CONFIG.systemPrompt + gesturePromptBlock();

    const hasFacts    = memoryContext?.facts?.length > 0;
```

- [ ] **Step 6: Run the parse and schedule tests**

```bash
node --test --no-warnings tests/avatar/gesture-schedule.test.mjs tests/llm/gesture-parse.test.mjs
```

Expected: all PASS.

- [ ] **Step 7: Edit `src/renderer.js`** (seven small edits)

(a) Import. After the line `import { AvatarBridge } from './avatar/avatar-bridge.js';` add:

```js
import { scheduleGesture, estimateSpeechMs } from './avatar/vrm/gesture-schedule.js';
```

(b) State. Replace:

```js
let _pendingArc      = null;
let _pendingArcHints = {};
```

with:

```js
let _pendingArc      = null;
let _pendingArcHints = {};
let _pendingGesture  = null; // { name, at } waiting for real audio timing
```

(c) `_scheduleArcBeats` takes the gesture. Replace:

```js
 * @param {Object} actionHints
 * @param {number} [elapsedMs=0] - ms already elapsed since audio started (for reschedule)
 */
function _scheduleArcBeats(arc, durationMs, actionHints, elapsedMs = 0) {
```

with:

```js
 * @param {Object} actionHints
 * @param {number} [elapsedMs=0] - ms already elapsed since audio started (for reschedule)
 * @param {{name: string, at: number}|null} [gesture=null] - body-language gesture on the same timeline
 */
function _scheduleArcBeats(arc, durationMs, actionHints, elapsedMs = 0, gesture = null) {
```

and replace:

```js
        if (delay <= 0) {
            fire(); // missed by <150 ms — fire immediately
        } else {
            emotionArcTimers.push(setTimeout(fire, delay));
        }
    });
}
```

with:

```js
        if (delay <= 0) {
            fire(); // missed by <150 ms — fire immediately
        } else {
            emotionArcTimers.push(setTimeout(fire, delay));
        }
    });

    // The gesture follows the same timeline (same grace window) as the beats.
    const gestureTimer = scheduleGesture(gesture, durationMs, elapsedMs,
        (name) => AvatarBridge.sendComplexIntent({ gesture: name }));
    if (gestureTimer !== null) emotionArcTimers.push(gestureTimer);
}
```

(d) `playEmotionArc` takes the gesture. Replace:

```js
 * @param {string} text       - spoken text, used to estimate duration before audio loads
 * @param {Object} actionHints
 */
export function playEmotionArc(arc, text, actionHints = {}) {
```

with:

```js
 * @param {string} text       - spoken text, used to estimate duration before audio loads
 * @param {Object} actionHints
 * @param {{name: string, at: number}|null} [gesture=null] - optional gesture from the LLM
 */
export function playEmotionArc(arc, text, actionHints = {}, gesture = null) {
```

and replace:

```js
    // Store remaining beats (at > 0) — they'll be scheduled against real audio
    // duration by onDuration / onAudioStart, not against a guess.
    _pendingArc      = arc.filter(b => b.at > 0.01);
    _pendingArcHints = actionHints;
    console.log(`[Arc] ${_pendingArc.length} beats queued for audio-sync`);
}
```

with:

```js
    // A gesture at the very start goes out with the first beat.
    if (gesture && gesture.at <= 0.01) {
        AvatarBridge.sendComplexIntent({ gesture: gesture.name });
    }

    // Store remaining beats (at > 0) — they'll be scheduled against real audio
    // duration by onDuration / onAudioStart, not against a guess.
    _pendingArc      = arc.filter(b => b.at > 0.01);
    _pendingArcHints = actionHints;
    _pendingGesture  = gesture && gesture.at > 0.01 ? gesture : null;
    console.log(`[Arc] ${_pendingArc.length} beats queued for audio-sync`);

    // With voice off no audio duration will ever arrive, so a later gesture
    // would wait forever. Time it against a reading-speed estimate instead.
    if (_pendingGesture && !isVoiceEnabled()) {
        const timer = scheduleGesture(_pendingGesture, estimateSpeechMs(text), 0,
            (name) => AvatarBridge.sendComplexIntent({ gesture: name }));
        if (timer !== null) emotionArcTimers.push(timer);
        _pendingGesture = null;
    }
}
```

(e) Pass the gesture from the chat flow. Replace:

```js
                if (payload?.emotionArc) playEmotionArc(payload.emotionArc, spoken, payload?.actionHints || {});
```

with:

```js
                if (payload?.emotionArc) playEmotionArc(payload.emotionArc, spoken, payload?.actionHints || {}, payload?.gesture || null);
```

(f) Reschedule when real audio duration arrives. Replace:

```js
VoiceService.onDuration((realMs) => {
    if (!_pendingArc || _pendingArc.length === 0) return;
    const arc   = _pendingArc;
    const hints = _pendingArcHints;
    _pendingArc = null; // prevent double-schedule if canplaythrough fires twice
    console.log(`[Arc] Scheduling ${arc.length} beats synced to audio (${realMs.toFixed(0)}ms)`);
    _scheduleArcBeats(arc, realMs, hints, 0);
});
```

with:

```js
VoiceService.onDuration((realMs) => {
    if ((!_pendingArc || _pendingArc.length === 0) && !_pendingGesture) return;
    const arc     = _pendingArc || [];
    const hints   = _pendingArcHints;
    const gesture = _pendingGesture;
    _pendingArc = null; // prevent double-schedule if canplaythrough fires twice
    _pendingGesture = null;
    console.log(`[Arc] Scheduling ${arc.length} beats synced to audio (${realMs.toFixed(0)}ms)`);
    _scheduleArcBeats(arc, realMs, hints, 0, gesture);
});
```

(g) The fallback when audio starts without a duration. Replace:

```js
VoiceService.onAudioStart(() => {
    if (!_pendingArc || _pendingArc.length === 0) return;
    const arc   = _pendingArc;
    const hints = _pendingArcHints;
    _pendingArc = null;
    console.log(`[Arc] onAudioStart fallback — scheduling ${arc.length} beats (1500ms floor)`);
    _scheduleArcBeats(arc, 1500, hints, 0);
});
```

with:

```js
VoiceService.onAudioStart(() => {
    if ((!_pendingArc || _pendingArc.length === 0) && !_pendingGesture) return;
    const arc     = _pendingArc || [];
    const hints   = _pendingArcHints;
    const gesture = _pendingGesture;
    _pendingArc = null;
    _pendingGesture = null;
    console.log(`[Arc] onAudioStart fallback — scheduling ${arc.length} beats (1500ms floor)`);
    _scheduleArcBeats(arc, 1500, hints, 0, gesture);
});
```

- [ ] **Step 8: Edit `src/discord/discord-renderer.js`**

Replace:

```js
            playEmotionArc(responseObj.emotionArc, responseObj.text, responseObj.actionHints || {});
```

with:

```js
            playEmotionArc(responseObj.emotionArc, responseObj.text, responseObj.actionHints || {}, responseObj.gesture || null);
```

- [ ] **Step 9: Syntax-check the edited browser modules and run the whole suite**

`renderer.js` and `discord-renderer.js` need a DOM and cannot be imported in Node, so check syntax only:

```bash
node -e "const fs=require('fs'),os=require('os'),p=require('path');for(const f of ['src/renderer.js','src/discord/discord-renderer.js','src/llm/brain-router.js','src/memory/prompt-builder.js']){const t=p.join(os.tmpdir(),'chk-'+p.basename(f)+'.mjs');fs.copyFileSync(f,t);const r=require('child_process').spawnSync(process.execPath,['--check',t]);console.log(f,r.status===0?'OK':'SYNTAX ERROR\n'+r.stderr)}"
npm test
```

Expected: four `OK` lines; the full suite PASS.

- [ ] **Step 10: Live2D safety check**

The Live2D controller must ignore a gesture-only intent. Confirm by reading `AvatarController.handleComplexIntent` (`src/avatar/AvatarController.js`): every use of the intent is behind `if (intent.emotion)`, `typeof intent.nightOutfit`, or `intent.actionHints`, so `{ gesture: 'wave' }` falls through harmlessly. No code change is expected; if that is no longer true, add an early `if (!intent.emotion) return;` guard after the night-outfit toggles and note it.

- [ ] **Step 11: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/gesture-schedule.js src/llm/brain-router.js src/memory/prompt-builder.js src/renderer.js src/discord/discord-renderer.js tests/avatar/gesture-schedule.test.mjs tests/llm/gesture-parse.test.mjs
git commit -m "feat(vrm): add gesture and gestureAt to the LLM contract with timed delivery"
```

---

### Task 6: Renderer and preview tooling, with visual calibration

This task is where the 3D character first appears on screen. It is verified by looking at it in a browser (the Browser pane or any Chromium browser), because WebGL cannot run in Node.

**Files:**
- Create: `src/avatar/vrm/vrm-renderer.js`, `src/avatar/vrm/vrm-preview.html`, `src/avatar/vrm/vrm-preview.js`, `tools/vrm-preview-server.js`
- Optional: `.claude/launch.json` (lets the Browser pane start the server by name)

**Interfaces:**
- Consumes (Task 3): `applyFrame`, `resetFrameWarnings`, `VrmAvatarCore`; (Task 2) `GesturePlayer`, `GESTURES`, `GESTURE_NAMES`; (Task 4) `applyOverrides`; (Task 3) `EMOTION_LABELS`.
- Produces (`vrm-renderer.js`): `FRAMINGS`, `class VrmRenderer { constructor(container, {maxFps?, framing?}); onFrame; onFatal; async loadVrm(arrayBuffer) -> vrm; setFraming(name); setZoom(mul); setAzimuth(deg); resize(); start(); stop(); dispose(); renderOnce(dt, draw?) }`.
- Produces (`vrm-preview.js`): `window.__preview` with `advance(sec)`, `showGesture(name, {manual})`, `setEmotion(label, intensity)`, `setCamera({framing, azimuth, zoom})`, `setFrozen(value, freezeAfter)`, `setCursor({eyeX, eyeY, headX, headY, headZ})`, `setMouth(amp)`, `setSpeaking(on)`, `contactSheet(names, options)`, `axisSheet()`, `emotionSheet(labels)`, `inspect()`.

- [ ] **Step 1: Create the renderer**

`src/avatar/vrm/vrm-renderer.js`:

```javascript
/**
 * VrmRenderer — owns the three.js scene, camera and render loop for one VRM.
 *
 * It knows nothing about emotions or gestures. Each tick it asks `onFrame(dt)`
 * for a frame (see vrm-core.js), applies it, runs vrm.update(dt) (spring bones,
 * lookAt, expressions) and renders. Browser-only: needs WebGL.
 *
 * Imports 'three' and '@pixiv/three-vrm' by bare name; the host page provides
 * an import map (avatar-window-vrm.html and vrm-preview.html).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { applyFrame, resetFrameWarnings } from './vrm-frame.js';

const FOV_DEG = 30;
const DEG = Math.PI / 180;
const MAX_DT = 0.1; // seconds; stops a huge jump after the window was hidden

/**
 * Camera framing as fractions of the model's height: where the view is
 * centred (from the feet) and how much vertical span it shows.
 */
export const FRAMINGS = Object.freeze({
    bust: { center: 0.84, span: 0.34 },
    half: { center: 0.70, span: 0.62 },
    full: { center: 0.50, span: 1.12 },
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class VrmRenderer {
    /**
     * @param {HTMLElement} container element the canvas is added to
     * @param {{maxFps?: number, framing?: 'bust'|'half'|'full'}} [options]
     */
    constructor(container, { maxFps = 60, framing = 'half' } = {}) {
        this.container = container;
        this.maxFps = maxFps;
        this.framing = FRAMINGS[framing] ? framing : 'half';
        this.zoom = 1;
        this.azimuthDeg = 0;

        /** @type {((dt: number) => object|null) | null} */
        this.onFrame = null;
        /** @type {(() => void) | null} called when the WebGL context cannot be recovered */
        this.onFatal = null;

        this.vrm = null;
        this._bounds = null;
        this._lastBuffer = null;
        this._raf = 0;
        this._lastTime = 0;
        this._contextLost = false;

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.05, 50);

        const key = new THREE.DirectionalLight(0xffffff, Math.PI);
        key.position.set(1, 1, 1).normalize();
        this.scene.add(key);
        this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));

        this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        container.appendChild(this.renderer.domElement);

        const canvas = this.renderer.domElement;
        canvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            this._contextLost = true;
            console.warn('[VrmRenderer] WebGL context lost');
        });
        canvas.addEventListener('webglcontextrestored', async () => {
            console.warn('[VrmRenderer] WebGL context restored; rebuilding the model');
            try {
                if (this._lastBuffer) await this.loadVrm(this._lastBuffer);
                this._contextLost = false;
            } catch (e) {
                console.error('[VrmRenderer] could not rebuild after context loss', e);
                this.onFatal?.();
            }
        });

        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(container);
        this.resize();
        this._tick = this._tick.bind(this);
    }

    /**
     * Parse and show a VRM, replacing any previous one.
     * @param {ArrayBuffer} arrayBuffer contents of a .vrm file
     * @returns {Promise<object>} the three-vrm VRM instance
     */
    async loadVrm(arrayBuffer) {
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));
        const gltf = await loader.parseAsync(arrayBuffer, '');
        const vrm = gltf.userData.vrm;
        if (!vrm) throw new Error('This file is not a VRM model');

        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.combineSkeletons(gltf.scene);
        VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z; this turns it to +Z (no-op for 1.0)
        vrm.scene.traverse((o) => { o.frustumCulled = false; });

        if (this.vrm) {
            this.scene.remove(this.vrm.scene);
            VRMUtils.deepDispose(this.vrm.scene);
        }
        resetFrameWarnings();
        this.vrm = vrm;
        this._lastBuffer = arrayBuffer;
        this.scene.add(vrm.scene);

        const box = new THREE.Box3().setFromObject(vrm.scene);
        const head = vrm.humanoid?.getNormalizedBoneNode('head');
        const headY = head ? head.getWorldPosition(new THREE.Vector3()).y + 0.08 : box.max.y - 0.1;
        this._bounds = { minY: box.min.y, height: Math.max(0.5, box.max.y - box.min.y), headY };
        this._updateCamera();
        return vrm;
    }

    setFraming(name) {
        if (!FRAMINGS[name]) return;
        this.framing = name;
        this._updateCamera();
    }

    /** @param {number} multiplier 1 = fit; larger zooms in toward the face */
    setZoom(multiplier) {
        this.zoom = clamp(multiplier, 0.3, 4);
        this._updateCamera();
    }

    /** @param {number} degrees camera rotation around the model (0 = front) */
    setAzimuth(degrees) {
        this.azimuthDeg = degrees;
        this._updateCamera();
    }

    resize() {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.renderer.setSize(w, h, false);
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this._updateCamera();
    }

    start() {
        if (this._raf) return;
        this._lastTime = performance.now();
        this._raf = requestAnimationFrame(this._tick);
    }

    stop() {
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = 0;
    }

    dispose() {
        this.stop();
        this._resizeObserver.disconnect();
        if (this.vrm) VRMUtils.deepDispose(this.vrm.scene);
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }

    _updateCamera() {
        if (!this._bounds) return;
        const { minY, height, headY } = this._bounds;
        const f = FRAMINGS[this.framing];
        const baseCenter = minY + f.center * height;
        const zoomT = clamp((this.zoom - 1) / 1.5, 0, 1);
        const centerY = baseCenter + (headY - baseCenter) * zoomT; // zooming in drifts toward the face
        const visibleH = (f.span * height) / this.zoom;
        const dist = visibleH / 2 / Math.tan((FOV_DEG / 2) * DEG);
        const az = this.azimuthDeg * DEG;
        this.camera.position.set(Math.sin(az) * dist, centerY, Math.cos(az) * dist);
        this.camera.lookAt(0, centerY, 0);
    }

    /**
     * Advance one frame and (optionally) draw it. The render loop calls this
     * every tick; the preview page also calls it directly to step time
     * deterministically, skipping the draw for intermediate frames.
     * @param {number} dt seconds
     * @param {boolean} [draw=true] false advances the simulation without rendering
     */
    renderOnce(dt, draw = true) {
        if (this._contextLost || !this.vrm) return;
        const frame = this.onFrame ? this.onFrame(dt) : null;
        if (frame) applyFrame(this.vrm, frame);
        this.vrm.update(dt);
        if (draw) this.renderer.render(this.scene, this.camera);
    }

    _tick(now) {
        this._raf = requestAnimationFrame(this._tick);
        const minMs = 1000 / this.maxFps;
        if (now - this._lastTime < minMs - 1) return;
        const dt = Math.min(MAX_DT, (now - this._lastTime) / 1000);
        this._lastTime = now;
        this.renderOnce(dt);
    }
}
```

- [ ] **Step 2: Create the preview page and server**

`src/avatar/vrm/vrm-preview.html`:

```html
<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>VRM Preview (dev)</title>
    <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; height: 100%; font: 13px/1.4 system-ui, sans-serif; background: #2a2d33; color: #e6e6e6; }
        #layout { display: flex; height: 100%; }
        #panel { width: 300px; padding: 10px; overflow-y: auto; background: #1d1f24; border-right: 1px solid #000; }
        #stage { flex: 1; position: relative; background: linear-gradient(#5b6270, #3b404a); }
        #avatar-container { position: absolute; inset: 0; }
        h3 { margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #9aa4b2; }
        button, select { font: inherit; background: #333843; color: inherit; border: 1px solid #4a5060; border-radius: 4px; padding: 3px 7px; cursor: pointer; }
        button:hover { background: #404656; }
        .grid { display: flex; flex-wrap: wrap; gap: 4px; }
        label { display: block; margin: 3px 0; }
        input[type=range] { width: 150px; vertical-align: middle; }
        #status { margin-top: 10px; padding: 6px; background: #14161a; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 11px; white-space: pre-wrap; min-height: 3em; }
    </style>
    <script type="importmap">
    {
        "imports": {
            "three": "../../../node_modules/three/build/three.module.js",
            "three/addons/": "../../../node_modules/three/examples/jsm/",
            "@pixiv/three-vrm": "../../../node_modules/@pixiv/three-vrm/lib/three-vrm.module.js"
        }
    }
    </script>
</head>

<body>
    <div id="layout">
        <div id="panel">
            <strong>VRM preview (dev tool)</strong>
            <h3>Model</h3>
            <select id="model" style="width:100%"></select>
            <h3>Camera</h3>
            <div class="grid" id="framing"></div>
            <div class="grid" id="angles" style="margin-top:4px"></div>
            <h3>Gestures</h3>
            <div class="grid" id="gestures"></div>
            <label><input type="checkbox" id="freeze"> freeze after a gesture reaches its peak</label>
            <h3>Emotions</h3>
            <div class="grid" id="emotions"></div>
            <h3>Speech</h3>
            <label><input type="checkbox" id="speak"> simulate speaking (lip sync)</label>
            <h3>QA sheets (click a sheet to close it)</h3>
            <div class="grid">
                <button id="sheetGestures">all gestures</button>
                <button id="sheetAxes">axis check</button>
                <button id="sheetEmotions">emotions</button>
            </div>
            <h3>Cursor / gaze (axis check)</h3>
            <label>eye X <input type="range" id="eyeX" min="-1" max="1" step="0.05" value="0"></label>
            <label>eye Y <input type="range" id="eyeY" min="-1" max="1" step="0.05" value="0"></label>
            <label>head yaw <input type="range" id="headX" min="-30" max="30" step="1" value="0"></label>
            <label>head pitch <input type="range" id="headY" min="-30" max="30" step="1" value="0"></label>
            <label>head roll <input type="range" id="headZ" min="-30" max="30" step="1" value="0"></label>
            <button id="resetCursor">reset sliders</button>
            <div id="status">loading…</div>
        </div>
        <div id="stage"><div id="avatar-container"></div></div>
    </div>
    <script type="module" src="vrm-preview.js"></script>
</body>

</html>
```

`src/avatar/vrm/vrm-preview.js`:

```javascript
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

function newSheet(count, o) {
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
            api.advance(1.5);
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
```

`tools/vrm-preview-server.js` (serves the project folder plus the `.vrm` files found in `Documents`, `3d_local/exports` and `3D_Models`; bound to `127.0.0.1` only):

```javascript
#!/usr/bin/env node
/**
 * Dev-only static server for the VRM preview page.
 *
 *   npm run vrm:preview   ->   http://127.0.0.1:19790/
 *
 * Serves the project folder (so the page can import ES modules and
 * node_modules the same way the Electron window does) plus the .vrm files it
 * finds in a short whitelist of folders. Bound to 127.0.0.1 only.
 *
 * Extra model folders: set WAIFU_VRM_DIRS to a path-delimited list.
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.WAIFU_VRM_PREVIEW_PORT || 19790);
const ROOT = path.resolve(__dirname, '..');

const MODEL_DIRS = [
    path.join(os.homedir(), 'Documents'),
    path.join(ROOT, '3d_local', 'exports'),
    path.join(ROOT, '3D_Models'),
    ...(process.env.WAIFU_VRM_DIRS ? process.env.WAIFU_VRM_DIRS.split(path.delimiter) : []),
];

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.vrm': 'application/octet-stream',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.map': 'application/json',
};

function listModels() {
    const found = [];
    for (const dir of MODEL_DIRS) {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of entries) {
            if (e.isFile() && e.name.toLowerCase().endsWith('.vrm')) {
                found.push({ name: e.name, dir, path: path.join(dir, e.name) });
            }
        }
    }
    return found.map((m, id) => ({ id, name: m.name, dir: m.dir, path: m.path }));
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/') {
        res.writeHead(302, { Location: '/src/avatar/vrm/vrm-preview.html' });
        return res.end();
    }

    if (pathname === '/api/models') {
        return send(res, 200, JSON.stringify(listModels().map(({ id, name, dir }) => ({ id, name, dir }))), TYPES['.json']);
    }

    const modelMatch = pathname.match(/^\/model\/(\d+)$/);
    if (modelMatch) {
        const model = listModels()[Number(modelMatch[1])];
        if (!model) return send(res, 404, 'unknown model');
        res.writeHead(200, { 'Content-Type': TYPES['.vrm'], 'Cache-Control': 'no-store' });
        return fs.createReadStream(model.path).pipe(res);
    }

    const overrideMatch = pathname.match(/^\/model-overrides\/(\d+)$/);
    if (overrideMatch) {
        const model = listModels()[Number(overrideMatch[1])];
        if (!model) return send(res, 404, 'unknown model');
        const file = model.path.replace(/\.vrm$/i, '.gestures.json');
        try {
            return send(res, 200, fs.readFileSync(file, 'utf8'), TYPES['.json']);
        } catch (e) {
            return send(res, 200, '{}', TYPES['.json']);
        }
    }

    // Static files, confined to the project folder.
    const file = path.resolve(ROOT, '.' + pathname);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 403, 'forbidden');
    if (/(^|[\\/])\.[^\\/]/.test(path.relative(ROOT, file))) return send(res, 403, 'forbidden');
    fs.stat(file, (err, stat) => {
        if (err || !stat.isFile()) return send(res, 404, 'not found');
        res.writeHead(200, {
            'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
        });
        fs.createReadStream(file).pipe(res);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`VRM preview: http://127.0.0.1:${PORT}/`);
    console.log('Model folders:', MODEL_DIRS.join(' | '));
});
```

- [ ] **Step 3: Check that everything parses and the renderer module loads**

```bash
node --check tools/vrm-preview-server.js
node -e "const fs=require('fs'),os=require('os'),p=require('path');for(const f of ['src/avatar/vrm/vrm-renderer.js','src/avatar/vrm/vrm-preview.js']){const t=p.join(os.tmpdir(),'chk-'+p.basename(f)+'.mjs');fs.copyFileSync(f,t);const r=require('child_process').spawnSync(process.execPath,['--check',t]);console.log(f,r.status===0?'OK':'SYNTAX ERROR\n'+r.stderr)}"
node --input-type=module -e "const m = await import('./src/avatar/vrm/vrm-renderer.js'); console.log('exports:', Object.keys(m).join(', '))"
```

Expected: no syntax errors; `exports: FRAMINGS, VrmRenderer`. (The last line proves `three`, `three/addons/loaders/GLTFLoader.js` and `@pixiv/three-vrm` resolve and export the names the renderer imports.)

- [ ] **Step 4 (optional): Let the Browser pane start the server by name**

Create `.claude/launch.json`:

```json
{
  "version": "0.0.1",
  "configurations": [
    {
      "name": "vrm-preview",
      "runtimeExecutable": "node",
      "runtimeArgs": ["tools/vrm-preview-server.js"],
      "port": 19790
    }
  ]
}
```

- [ ] **Step 5: Start the preview and load Emily**

```bash
npm run vrm:preview
```

Open `http://127.0.0.1:19790/`. To also list Miko when the project folder is not the server root, set `WAIFU_VRM_DIRS` (path-delimited) before starting. Expected: the page loads with **no console errors**; the status box says `model: Emily.vrm`, `humanoid bones: 54`, `lookAt: yes`; a full-body Emily stands facing you **with her arms hanging down** (not out in a T-pose), her hair swaying slightly.

If the arms point up or out: `ARM_DOWN_DEG` / the sign of the rest-pose Z rotation in `vrm-pose-config.js` is wrong for this three-vrm version; fix it there (this has been verified correct for three-vrm 3.5.5 and Emily).

- [ ] **Step 6: Calibrate the axes**

Click **axis check** (or run `await __preview.axisSheet()` in the page console). Click the sheet to close it. Each tile's label says what you should see:

| Tile | Expected |
|---|---|
| head yaw +25 | face turned toward **screen-right** |
| head pitch +20 | head tipped back, **looking up** |
| eye X +1 | pupils moved toward **screen-right** |
| eye X -1 | pupils toward **screen-left** |
| eye Y +1 / -1 | pupils **up** / **down** |
| head roll +15 | head tilts (direction is cosmetic) |

If a tile is mirrored, flip the matching sign in `vrm-pose-config.js` (`HEAD_AXES.yawSign` / `pitchSign` for the head, `LOOKAT_AXES.yawSign` / `pitchSign` for the eyes) and reload. `LOOKAT_AXES.yawSign` is already `-1`: three-vrm 3.5.5 turns positive yaw toward screen-left, which was found and fixed during planning. Re-run the tests afterwards (`npm test`).

- [ ] **Step 7: Check emotions, lip-sync and gestures**

1. Click **emotions** (`await __preview.emotionSheet()`). Expected: `happy` closed-eye smile with open mouth, `sad`, `surprised` wide eyes and open mouth, `anger`, `shy`, `love`, `smug`, `sleepy` all visibly different.
2. In the console run: `__preview.setMouth(0.8); __preview.advance(0.6)`, then `__preview.setMouth(0.3); __preview.advance(0.6)`. Expected: the mouth is clearly open at 0.8 and slightly open at 0.3. Run `__preview.setMouth(0)` to release it.
3. Click **all gestures** (`await __preview.contactSheet()`). Expected: twenty labelled tiles; no tile is a broken pose (arm through the face, hands inside the torso, twisted limbs). Known first-pass items for Task 8: `point` (finger direction), `hug_self` / `arms_crossed` (hands overshoot the arm), `clap` (check elbow height).
4. Choose **Miko_v009_final.vrm** in the model list and repeat the gesture sheet. Expected: the same gestures read correctly on the dressed model (this is the first clipping check against sleeves and skirt).

- [ ] **Step 8: Run the whole suite**

```bash
npm test
```

Expected: PASS.

- [ ] **Step 9: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/vrm-renderer.js src/avatar/vrm/vrm-preview.html src/avatar/vrm/vrm-preview.js tools/vrm-preview-server.js
git commit -m "feat(vrm): add the three.js renderer and the developer preview page"
```

---

### Task 7: Electron integration — window page, preload, `main.js`, fallback

**Files:**
- Create: `src/avatar/vrm/avatar-window-vrm.html`, `src/avatar/vrm/avatar-renderer-vrm.js`
- Modify: `avatar-preload.js`, `main.js`

**Interfaces:**
- Consumes (Tasks 3, 4, 6): `VrmRenderer`, `VrmAvatarCore`, `GesturePlayer`, `GESTURES`, `applyOverrides`, and (CommonJS) `resolveVrmModelPath`, `usingVrmRenderer`, `loadVrmOverrides`, `isAllowedVrmRead` from `vrm-paths.js`.
- Produces: IPC `get-vrm-config` -> `{ path, framing, maxFps, overrides } | { path: null }`; IPC `read-vrm-file(path)` -> `Buffer` (only the configured model); IPC `avatar-vrm-failed(message)` (one-way); `window.avatarAPI.getVrmConfig()`, `readVrmFile(path)`, `reportVrmFailure(message)`; settings keys `avatarRenderer`, `vrmModelPath`, `vrmFraming`, `vrmMaxFps`.

- [ ] **Step 1: Create the 3D window page and its entry module**

`src/avatar/vrm/avatar-window-vrm.html`:

```html
<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy"
        content="default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: file:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; img-src * file: data: blob:; connect-src * file: data: blob:; worker-src 'self' blob:;">
    <title>Avatar (3D)</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }

        html,
        body {
            width: 100%;
            height: 100%;
            overflow: hidden;
            background: transparent;
            user-select: none;
            -webkit-user-select: none;
        }

        #avatar-container {
            width: 100%;
            height: 100%;
            position: relative;
        }

        #avatar-container canvas {
            display: block;
        }

        /* Native Drag Classes */
        .drag-mode {
            -webkit-app-region: drag;
            user-select: none;
        }

        .no-drag {
            -webkit-app-region: no-drag;
            cursor: pointer;
        }
    </style>
    <!-- three.js and three-vrm are installed from npm (see package.json) and
         loaded locally; nothing is fetched from a CDN. Paths are relative to
         this file: src/avatar/vrm/ -> project root is three levels up. -->
    <script type="importmap">
    {
        "imports": {
            "three": "../../../node_modules/three/build/three.module.js",
            "three/addons/": "../../../node_modules/three/examples/jsm/",
            "@pixiv/three-vrm": "../../../node_modules/@pixiv/three-vrm/lib/three-vrm.module.js"
        }
    }
    </script>
</head>

<body>
    <div id="avatar-container"></div>

    <!-- UI Overlay (same controls as the Live2D window) -->
    <div id="ui-layer"
        style="position: absolute; top: 10px; right: 10px; z-index: 1000; opacity: 0; transition: opacity 0.3s;">
        <div id="menu-btn" class="no-drag"
            style="cursor: pointer; background: rgba(0,0,0,0.5); color: white; padding: 5px; border-radius: 50%;">
            ⚙️
        </div>
        <div id="menu-options" class="no-drag"
            style="display: none; position: absolute; top: 30px; right: 0; background: rgba(0,0,0,0.8); border-radius: 5px; padding: 5px; width: 120px;">
            <div id="mode-toggle"
                style="color: white; padding: 5px; cursor: pointer; font-family: sans-serif; font-size: 12px; user-select: none;">
                Drag Mode: OFF
            </div>
            <div id="zoom-toggle"
                style="color: white; padding: 5px; cursor: pointer; font-family: sans-serif; font-size: 12px; border-top: 1px solid #444; user-select: none;">
                Zoom Mode: OFF
            </div>
            <div id="reset-btn"
                style="color: #ff9999; padding: 5px; cursor: pointer; font-family: sans-serif; font-size: 12px; border-top: 1px solid #444; user-select: none;">
                Reset Zoom
            </div>
        </div>
    </div>

    <script>
        // Simple UI hover visibility
        document.body.addEventListener('mouseenter', () => {
            document.getElementById('ui-layer').style.opacity = '1';
        });
        document.body.addEventListener('mouseleave', () => {
            document.getElementById('ui-layer').style.opacity = '0';
        });

        const menuBtn = document.getElementById('menu-btn');
        const menuOptions = document.getElementById('menu-options');

        menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            menuOptions.style.display = menuOptions.style.display === 'none' ? 'block' : 'none';
        });
    </script>
    <script type="module" src="avatar-renderer-vrm.js"></script>
</body>

</html>
```

`src/avatar/vrm/avatar-renderer-vrm.js`:

```javascript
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
```

- [ ] **Step 2: Expose the new IPC calls in `avatar-preload.js`**

Replace:

```js
    // Persist model zoom/scale across restarts
    saveTransform: (data) => ipcRenderer.invoke('save-avatar-transform', data),
    loadTransform: () => ipcRenderer.invoke('load-avatar-transform'),
});
```

with:

```js
    // Persist model zoom/scale across restarts
    saveTransform: (data) => ipcRenderer.invoke('save-avatar-transform', data),
    loadTransform: () => ipcRenderer.invoke('load-avatar-transform'),

    // 3D (VRM) avatar
    getVrmConfig: () => ipcRenderer.invoke('get-vrm-config'),
    readVrmFile: (path) => ipcRenderer.invoke('read-vrm-file', path),
    reportVrmFailure: (message) => ipcRenderer.send('avatar-vrm-failed', message),
});
```

- [ ] **Step 3: Edit `main.js`** (six edits)

(a) Import `dialog` and the helpers. Replace the first line:

```js
const { app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu, nativeImage, desktopCapturer, screen } = require('electron');
```

with:

```js
const { app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu, nativeImage, desktopCapturer, screen, dialog } = require('electron');
```

and replace:

```js
const path = require('path');
const fs = require('fs');

// ── GPU optimisation
```

with:

```js
const path = require('path');
const fs = require('fs');
const vrmPaths = require('./src/avatar/vrm/vrm-paths.js');

// ── GPU optimisation
```

(b) Add the 3D helpers after `saveAvatarSettings`. Replace:

```js
    } catch (e) { console.error('[Main] Failed to save avatar settings:', e); }
}
```

with:

```js
    } catch (e) { console.error('[Main] Failed to save avatar settings:', e); }
}

// ── 3D (VRM) avatar helpers ───────────────────────────────────────────────
// avatar-settings.json keys: avatarRenderer ('live2d' | 'vrm'), vrmModelPath,
// vrmFraming ('bust' | 'half' | 'full'), vrmMaxFps (30 | 60). Live2D is the default.
const VRM_DIR = path.join(resourcesBase, '3D_Models');

function resolveVrmModelPath(settings = loadAvatarSettings()) {
    return vrmPaths.resolveVrmModelPath(settings, VRM_DIR);
}

function usingVrmRenderer(settings = loadAvatarSettings()) {
    return vrmPaths.usingVrmRenderer(settings, VRM_DIR);
}

/** Close and reopen the avatar window after the renderer, model or view settings changed. */
function recreateAvatarWindow() {
    const wasOpen = avatarWindow && !avatarWindow.isDestroyed();
    closeAvatarWindow();
    if (wasOpen) createAvatarWindow();
    rebuildTrayMenu();
}

/** Let the user pick a .vrm; switches to the 3D renderer and shows it. */
async function chooseVrmModel() {
    const result = await dialog.showOpenDialog({
        title: 'Choose a 3D character (.vrm)',
        filters: [{ name: 'VRM model', extensions: ['vrm'] }],
        properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return;
    saveAvatarSettings({ vrmModelPath: result.filePaths[0], avatarRenderer: 'vrm' });
    closeAvatarWindow();
    createAvatarWindow(); // open it even if the avatar was off, so the choice is visible
    rebuildTrayMenu();
}
```

(c) Tray menu items. Replace:

```js
                avatarWindow.setPosition(x, y);
                saveAvatarSettings({ windowX: x, windowY: y });
                avatarWindow.show();
            }
        },
        { type: 'separator' },
        {
            label: 'Quit',
```

with:

```js
                avatarWindow.setPosition(x, y);
                saveAvatarSettings({ windowX: x, windowY: y });
                avatarWindow.show();
            }
        },
        { type: 'separator' },
        {
            label: `Avatar renderer: ${usingVrmRenderer() ? '3D (VRM)' : 'Live2D'} — click to switch`,
            click: () => {
                const settings = loadAvatarSettings();
                if (settings.avatarRenderer === 'vrm') {
                    saveAvatarSettings({ avatarRenderer: 'live2d' });
                } else if (resolveVrmModelPath(settings)) {
                    saveAvatarSettings({ avatarRenderer: 'vrm' });
                } else {
                    chooseVrmModel(); // no 3D model yet: ask for one (this also switches to 3D)
                    return;
                }
                recreateAvatarWindow();
            }
        },
        {
            label: 'Choose 3D model…',
            click: () => { chooseVrmModel(); }
        },
        {
            label: '3D view',
            submenu: [
                ...['bust', 'half', 'full'].map((framing) => ({
                    label: `Framing: ${framing}`,
                    type: 'radio',
                    checked: (loadAvatarSettings().vrmFraming || 'half') === framing,
                    click: () => {
                        saveAvatarSettings({ vrmFraming: framing });
                        if (usingVrmRenderer()) recreateAvatarWindow();
                    }
                })),
                { type: 'separator' },
                ...[60, 30].map((fps) => ({
                    label: `Frame rate: ${fps} fps`,
                    type: 'radio',
                    checked: (loadAvatarSettings().vrmMaxFps || 60) === fps,
                    click: () => {
                        saveAvatarSettings({ vrmMaxFps: fps });
                        if (usingVrmRenderer()) recreateAvatarWindow();
                    }
                })),
            ]
        },
        { type: 'separator' },
        {
            label: 'Quit',
```

(d) Choose the window page. Replace:

```js
    avatarWindow.loadFile(path.join(__dirname, 'src', 'avatar', 'avatar-window.html'));
```

with:

```js
    // The 3D renderer has its own page; Live2D stays the default and the fallback.
    const avatarPage = usingVrmRenderer(saved) ? path.join('vrm', 'avatar-window-vrm.html') : 'avatar-window.html';
    avatarWindow.loadFile(path.join(__dirname, 'src', 'avatar', avatarPage));
```

(e) Fix the `closed` handler so a recreated window is not nulled by the old one's event. Replace:

```js
    avatarWindow.on('show',   () => rebuildTrayMenu());
    avatarWindow.on('hide',   () => rebuildTrayMenu());
    avatarWindow.on('closed', () => { avatarWindow = null; rebuildTrayMenu(); });
```

with:

```js
    avatarWindow.on('show',   () => rebuildTrayMenu());
    avatarWindow.on('hide',   () => rebuildTrayMenu());
    // Capture this window: after a "recreate" a newer window may already be assigned,
    // and the old one's 'closed' event must not clear it.
    const thisWindow = avatarWindow;
    avatarWindow.on('closed', () => {
        if (avatarWindow === thisWindow) avatarWindow = null;
        rebuildTrayMenu();
    });
```

(f) IPC handlers. Replace:

```js
/**
 * Discover loose expression files (.exp3.json) in the model's directory
```

with:

```js
/**
 * 3D avatar config for the VRM window: which file to load plus view settings.
 */
ipcMain.handle('get-vrm-config', async () => {
    const settings = loadAvatarSettings();
    const modelPath = resolveVrmModelPath(settings);
    if (!modelPath) return { path: null };
    return {
        path: modelPath,
        framing: settings.vrmFraming || 'half',
        maxFps: settings.vrmMaxFps || 60,
        overrides: vrmPaths.loadVrmOverrides(modelPath),
    };
});

/**
 * Read the configured .vrm for the avatar window. Only the resolved model path
 * is served, so the window cannot ask for arbitrary files.
 */
ipcMain.handle('read-vrm-file', async (event, requestedPath) => {
    const allowed = resolveVrmModelPath();
    if (!vrmPaths.isAllowedVrmRead(requestedPath, allowed)) {
        throw new Error('Refusing to read a file that is not the configured 3D model');
    }
    return fs.readFileSync(allowed);
});

/**
 * The 3D avatar could not start (bad file, WebGL failure): fall back to Live2D
 * so the user is never left without an avatar.
 */
ipcMain.on('avatar-vrm-failed', (event, message) => {
    console.error('[Main] 3D avatar failed, falling back to Live2D:', message);
    saveAvatarSettings({ avatarRenderer: 'live2d' });
    recreateAvatarWindow();
});

/**
 * Discover loose expression files (.exp3.json) in the model's directory
```

- [ ] **Step 4: Syntax-check and run the suite**

```bash
node --check main.js
node --check avatar-preload.js
npm test
```

Expected: no syntax errors; the suite PASSES.

- [ ] **Step 5: Verify in the real app (manual)**

Run `npm start` (dev mode opens detached DevTools windows, which is where the `[AvatarVRM]` log lines appear). Work through these checks and record the result of each:

1. **Baseline unchanged.** With no 3D setup, the avatar window opens exactly as before (Live2D). The tray menu shows the new items; "Avatar renderer" reads `Live2D`.
2. **Choose a model.** Tray → "Choose 3D model…" → pick `Emily.vrm`. The avatar window reopens showing the 3D Emily with a transparent background; its DevTools console prints `[AvatarVRM] ready: <path>`. No red errors. (If `three` fails to load, the import-map paths in `avatar-window-vrm.html` are wrong: the page is at `src/avatar/vrm/`, so `node_modules` is three levels up.)
3. **Alive.** Idle breathing, periodic blinks, hair sway. Move the mouse over the window: the head and eyes follow it, and the direction matches the cursor (mirrored means a sign in `vrm-pose-config.js` is wrong; see Task 6 step 6).
4. **Chat.** Send a message. State changes to thinking/responding; emotions change the face. With voice enabled, the mouth moves while she speaks.
5. **Gestures.** Deterministic check first. Open the **main window's** DevTools (Ctrl+Shift+I) and run these in its console; the avatar must react each time:
   ```js
   electronAPI.sendToAvatar('avatar:intent', { gesture: 'wave' })
   electronAPI.sendToAvatar('avatar:intent', { emotion: { label: 'happy', intensity: 1 } })
   electronAPI.sendToAvatar('avatar:intent', { gesture: 'hand_to_chin' })
   ```
   The avatar window's console prints `[AvatarVRM] gesture intent: wave` (and so on). Then the real flow: after a chat reply in which the LLM chose a gesture, the same log line appears. If your model never names a gesture, have an embarrassed or shy conversation: the `actionHints` defaults should produce `fidget_hands` or `cover_mouth` (at most once per 20 s).
6. **Voice off.** Turn voice off, trigger a reply that includes a gesture with `gestureAt` above 0: the gesture still plays after a short delay (reading-speed estimate).
7. **Window controls.** Gear → Drag Mode lets you move the window; Zoom Mode + mouse wheel zooms toward the face and the zoom survives a restart; Reset Zoom works.
8. **Tray.** "3D view" → framing `bust` / `half` / `full` and `30 fps` / `60 fps` each reopen the avatar with that setting.
9. **Fallback (Review Focus item 5).** Copy any text file to `C:\Users\Lokesh\Documents\fake.vrm`, choose it through "Choose 3D model…". Expected: the main-process console logs `3D avatar failed, falling back to Live2D`, and the Live2D avatar appears; the tray reads `Live2D`. Then delete `fake.vrm`. Also check the other failure: with a valid `vrmModelPath` saved, rename the file and restart: the app opens Live2D (selected-but-nothing-to-load), not a blank window.
10. **Switch back and forth.** Tray "Avatar renderer … click to switch" toggles Live2D ↔ 3D with no leftover window and no double window.

- [ ] **Step 6: Commit** (only if the user has asked for commits)

```bash
git add src/avatar/vrm/avatar-window-vrm.html src/avatar/vrm/avatar-renderer-vrm.js avatar-preload.js main.js
git commit -m "feat(vrm): load the 3D avatar window with a Live2D fallback and tray controls"
```

---

### Task 8: Visual QA, tuning and documentation

The gesture numbers are a verified first pass (the hands reach their targets and nothing is anatomically impossible), but "looks natural on this particular character" can only be judged by eye. This task is that judgement, plus the docs.

**Files:**
- Modify: `src/avatar/vrm/gesture-library.js` (tuning), `CLAUDE.md`, `docs/superpowers/specs/2026-10-15-vrm-3d-avatar-design.md` (status line only)
- Optional create: `<model>.gestures.json` next to a `.vrm` (per-model fixes)

- [ ] **Step 1: Judge every gesture on both models, from three angles**

With `npm run vrm:preview` running, for **each** of Emily and Miko run the gesture sheet from the front, three-quarter and side:

```js
await __preview.contactSheet(undefined, { azimuth: 0 });
await __preview.contactSheet(undefined, { azimuth: 35 });
await __preview.contactSheet(undefined, { azimuth: 90 });
```

For every tile check: (1) the gesture reads as its name; (2) no hand or fingers pass through the face, hair or torso; (3) no arm passes through the sleeve or skirt; (4) wrists and fingers look natural. Write the failures in a short list (gesture, model, what is wrong).

Items already known from the first pass: `point` (the finger appears to point downward; check the index-finger direction and the hand roll), `hug_self` and `arms_crossed` (hands overshoot the opposite arm), and anything involving the skirt on Miko.

- [ ] **Step 2: Tune**

For a fault that appears on **every** model, edit the numbers in `gesture-library.js` (keep arms inside `JOINT_LIMITS`). For a fault that appears on **one** model (typically sleeves or skirt), put a per-model override next to the `.vrm` instead, for example `Miko_v009_final.gestures.json`:

```json
{
  "hug_self": { "poseDelta": { "rightUpperArm": [0, 6, 0], "leftUpperArm": [0, -6, 0] } },
  "arms_crossed": { "disabled": true }
}
```

Reload the preview after each change (the page re-reads overrides when a model is selected). Keep the geometry tests green: `npm test`. A tuned pose that no longer satisfies its geometry test has drifted from the gesture's purpose.

- [ ] **Step 3: Update `CLAUDE.md`**

In the "Key files" table add these rows after the `src/avatar/brain-router.js` row:

```markdown
| `src/avatar/vrm/vrm-core.js` | 3D avatar brain: signals in, one `{expressions, bones, lookAt}` frame out (no three.js) |
| `src/avatar/vrm/vrm-renderer.js` | three.js + three-vrm scene, camera, loop (browser only) |
| `src/avatar/vrm/gesture-library.js` | The 20 LLM-selectable gestures (data), validator, prompt block |
| `src/avatar/vrm/vrm-pose-config.js` | Bone names, regions, arms-down rest pose, joint limits, axis signs |
```

After the "LLM response format" section add:

```markdown
## 3D avatar (VRM)
Optional second renderer, off by default (Live2D stays the default and the fallback). Chosen with
`avatarRenderer: 'vrm'` in `avatar-settings.json` (tray → "Avatar renderer", "Choose 3D model…").
`main.js` loads `src/avatar/vrm/avatar-window-vrm.html` instead of `avatar-window.html`.
`AvatarController` is Live2D-only and is not used here; `VrmAvatarCore` reuses the same pure animators.
The LLM may add optional `"gesture"` / `"gestureAt"` JSON fields (validated in `brain-router.js`,
timed in `renderer.js`). Per-model gesture tweaks live next to the model as `<name>.gestures.json`.
Dev tools: `npm run vrm:preview` (preview page + QA contact sheets), `npm test` (node:test, `tests/`).
Calibration notes: three-vrm's positive `lookAt` yaw looks toward screen-left (`LOOKAT_AXES.yawSign = -1`).
```

- [ ] **Step 4: Mark the spec as implemented**

In `docs/superpowers/specs/2026-10-15-vrm-3d-avatar-design.md` change `Status: Draft for review` to `Status: Implemented (phases 1-4); phase 5 (character restyle) is a separate project`.

- [ ] **Step 5: Final checks**

```bash
npm test
```

Expected: PASS. Then `npm start` once more and repeat Task 7 step 5 checks 2 to 5 as a smoke test.

If you plan to ship a packaged build, also confirm the 3D dependencies are bundled (optional):

```bash
npm run build:dir
npx @electron/asar list dist/win-unpacked/resources/app.asar | findstr /C:"node_modules\three\build\three.module.js"
```

Expected: the `three.module.js` path is listed. Note that `3D_Models/` is not bundled; packaged users choose a model through the tray.

- [ ] **Step 6: Commit** (only if the user has asked for commits)

```bash
git add CLAUDE.md src/avatar/vrm/gesture-library.js docs/superpowers/specs/2026-10-15-vrm-3d-avatar-design.md
git commit -m "docs(vrm): document the 3D avatar and tune gestures after visual QA"
```

---

## Self-review against the spec

- **Goal / renderer switch / Live2D fallback:** Tasks 4 (`usingVrmRenderer`), 7 (window page choice, tray, failure fallback).
- **Architecture (core + renderer + player):** Tasks 2, 3, 6.
- **Gesture format, masks, additive/absolute, joint limits, rest pose, per-model overrides, 20 gestures:** Tasks 1, 2, 4.
- **LLM contract (`gesture`, `gestureAt`, validation, hint defaults, cooldown):** Tasks 2, 3, 5.
- **Emotion map covering all labels; linger times:** Task 3.
- **Renderer mapping (blink, visemes, head/neck split, body, gaze, breath, spring bones):** Tasks 3, 6.
- **Framing presets, fps cap, context loss, transparent window:** Tasks 6, 7.
- **Errors (load failure, unknown gesture, missing bone, WebGL loss, spam):** Tasks 2, 3, 6, 7.
- **Dependencies from npm, no CDN:** Tasks 1, 6, 7.
- **Testing (unit, preview page, visual QA):** every task; Task 6 and 8 for the visual parts.
- **Phases:** 1 = Tasks 6-7, 2 = Task 3, 3 = Tasks 2 and 5, 4 = Tasks 4 and 8; phase 5 (restyle) stays out of scope.
- **Not covered, by decision:**
  - Click/boop reactions in the 3D window.
  - Bundling `3D_Models/` in packaged builds.
  - **Idle behaviours.** `renderer.js` already runs a time-weighted idle system (`runIdleGesture`: stretch, look around, sleepy droop, peek left/right, perk up, peer forward) that works through Live2D-specific `actionHints` overlays. On the 3D avatar only `peerForward` (-> `lean_forward`) and the emotion hints (`shy`, `embarrassed`, `flustered`, `grateful`, `kind`, `hesitant`) produce body language. `stretch`, `peekLeft`, `peekRight` and `perkUp` do nothing in 3D yet. Follow-up: add `stretch`, `peek_left`, `peek_right` and `perk_up` gestures to the library and map those hints in `HINT_DEFAULT_GESTURES` (the 20-second hint cooldown would need a per-hint exemption for the idle ones).
