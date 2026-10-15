# VRM 3D Avatar with LLM-Driven Gestures — Design

Date: 2026-10-15
Status: Implemented (phases 1-4); phase 5 (character restyle) is a separate project

## Goal

Add a 3D avatar renderer to the Waifu Assistant that loads a standard `.vrm` character and lets the
LLM drive its body language through a library of named gestures. Live2D stays as a fallback behind
a renderer switch. The character itself is a swappable VRM file: the controller targets the VRM
standard humanoid bones and expressions, not any one model's bone names.

## Decisions made (from brainstorming)

- **3D, not Live2D, for "complete control of every body part".** Live2D cannot pose a skeleton;
  a VRM can.
- **Pipeline first, restyle later.** Build and test the renderer and gesture system on existing
  stand-in models, then restyle the character toward the concept image as a separate project.
- **Stand-in models already on disk** (no need to build or download one):
  - `C:\Users\Lokesh\Documents\Emily.vrm` (original VRoid export, 18 MB)
  - `3d_local\exports\Miko_v009_final.vrm` (customized silver-haired Miko, 14.5 MB, round-trip verified)
- **LLM-only control, no manual bone UI.** The LLM picks poses; the user does not pose bones by hand.
- **Gesture library (approach A)**, designed so the hybrid (named gestures plus continuous knobs for
  lean, tilt and gaze) can be added later without rework.
- **Live2D stays** as the default fallback behind a settings switch.

## Non-goals

- Manual bone-posing UI.
- Hybrid continuous knobs (designed for, not built).
- Mixamo or other animation retargeting.
- Free camera orbit.
- The concept-character restyle (separate project; it is just another VRM file here).

## Architecture

```
LLM -> actionHints{...} + gesture + emotionArc -> renderer.js -> AvatarBridge ('avatar:intent', IPC)
                                                                      |
                                              Avatar window (Electron, transparent)
                                                                      |
                                   AvatarController (existing emotion / gaze / idle / mouth logic)
                                                       | calls a renderer interface
                                    +------------------+------------------+
                              Live2DRenderer (exists)              VrmRenderer (NEW)
                                                                three.js + three-vrm
```

IPC channels, `AvatarBridge`, and the emotion, gaze, idle and mouth-sync logic are unchanged.

### New units

| Unit | Job | Depends on |
|---|---|---|
| `src/avatar/vrm-renderer.js` | Loads a `.vrm`, owns the three.js scene and render loop, implements the renderer interface (`setParameter`, `hasParameter`, `setMouthValue`, `playMotion`, blink and breath hooks) by mapping onto VRM expressions and humanoid bones. Knows nothing about gestures. | `three`, `@pixiv/three-vrm` |
| `src/avatar/vrm-emotion-map.js` | Maps the 27 emotion labels to VRM expression weights (presets plus VRoid `Fcl_*` shape keys) and small head/body pose offsets. | none (data) |
| `src/avatar/gesture-library.js` | Pure data: gesture name, body-region masks, keyframed bone poses, timing, amplitude. | none (data) |
| `src/avatar/gesture-player.js` | Plays gestures over the idle/breath/gaze motion, handles blend in/out, mask conflicts and cooldown. | `gesture-library.js`, renderer |
| Renderer switch | Setting `avatar_renderer: 'live2d' \| 'vrm'` selects which renderer the avatar window starts. | `src/settings.js` |

### Renderer interface mapping

| Controller emits | VRM operation |
|---|---|
| `ParamEyeLOpen` / `ParamEyeROpen` (blink) | `blinkLeft` / `blinkRight` expressions |
| `ParamMouthOpenY`, `setMouthValue` (lip sync) | `aa` expression, slightly cycling `aa`/`oh`/`ee` |
| `ParamAngleX/Y/Z` (head) | head and neck bones, split about 60/40 |
| `ParamBodyAngleX/Y` | spine and chest bones |
| `ParamEyeBallX/Y` (gaze) | three-vrm `lookAt` |
| Breath | slow chest/spine sine layer |
| Hair, bust, skirt physics | three-vrm spring bones, taken from the VRM file |

Live2D-model-specific overlay params (e.g. `Param15`, `Angervis`) are ignored by `VrmRenderer`;
the 3D character gets those effects from shape keys via `vrm-emotion-map.js`.

Per-frame order: idle/breath/gaze -> gesture layer -> expressions -> `vrm.update(dt)` (spring bones, lookAt).

VRM 0.x and 1.0 are both supported (VRoid output varies by version). A missing bone or shape key
degrades quietly: `hasParameter` returns false, and a gesture bone that does not exist is skipped
with one console warning.

Framing presets (bust, half, full) on a transparent canvas, matching the current window. A frame-rate
cap setting (default 60, optional 30) because the TTS server shares the GPU.

## Gesture system

A gesture is a data entry:

```js
hand_to_chin: {
  mask: ['rightArm', 'rightHand'],   // body regions it owns
  duration: 2.4, hold: 1.2,          // seconds; hold = time at peak pose
  keys: [ { t: 0.0, pose: {} },      // empty pose = rest
          { t: 0.4, pose: { rightUpperArm: [-20, 0, 55], rightLowerArm: [0, 0, -110] } } ],
  amplitude: 1.0                     // 0..1 scales every pose (hook for hybrid C)
}
```

- Poses use **VRM standard humanoid bone names**, as Euler degrees relative to the rest pose.
- **Masks**: head+neck, torso, left arm, right arm, hands+fingers, legs. Gestures with non-overlapping
  masks play together. If two gestures claim the same mask, the newer one blends in over the older.
- **Per-bone joint limits** clamp every pose so it cannot become anatomically impossible.
- **Per-model override file** (optional) adjusts a gesture for a specific character, e.g. a robe sleeve
  that clips differently from Emily's sweater.
- **New idle rest pose**: current models are authored in a T-pose, so an arms-down idle layer is added
  and gestures blend out to it.
- **Starter set (about 20)**: wave, nod, shake_head, head_tilt, shrug, hand_to_chin, cover_mouth,
  hands_behind_back, hug_self, lean_forward, clap, point, peace_sign, bow, fidget_hands, hair_tuck,
  arms_crossed, hand_on_hip, wave_goodbye, facepalm.

### LLM contract

The response JSON gains two optional fields beside `actionHints`:

```json
"gesture": "hand_to_chin", "gestureAt": 0.3
```

- `gestureAt` is a fraction of the reply duration, the same convention as `emotionArc[].at`.
- The system prompt in `src/llm/llm-interface.js` lists gesture names with a one-line meaning each and
  says to use `null` most of the time.
- `_parseLLMResponse` in `src/llm/brain-router.js` validates `gesture` against the registry; an
  unknown or malformed value becomes `null` and never throws.
- Existing booleans (`shy`, `embarrassed`, `flustered`, ...) keep working and each gets a default
  gesture mapping, so a small model that ignores `gesture` still produces body language.
- A cooldown prevents gestures from stacking back to back.

Extension to hybrid C: add a `knobs` field (lean, tilt, gaze) beside `gesture`. The per-gesture
`amplitude` parameter already exists for this.

## Error handling

- VRM fails to load: fall back to the Live2D renderer and log a notice.
- Unknown gesture: becomes `null`. Missing bone: skipped with one warning.
- WebGL context loss: the renderer rebuilds itself.
- Gesture spam: cooldown, plus one gesture per body-region mask at a time.

## Dependencies

`three` and `@pixiv/three-vrm`, installed through npm and loaded locally. The existing Live2D avatar
window loads PIXI and the Cubism core from CDNs, which conflicts with the project's local-first goal;
the 3D renderer does not repeat that.

## Testing

- **Unit tests** (plain Node unless the repo already has a runner, to be checked during planning):
  every gesture references real VRM humanoid bones; every gesture is within joint limits; mask-conflict
  and blending logic in the gesture player; `_parseLLMResponse` nulls unknown or malformed `gesture`
  values; `vrm-emotion-map` covers all 27 emotion labels.
- **Dev preview page** that loads a VRM and plays any gesture or expression on demand, used to
  screenshot each gesture at peak pose on Emily and Miko and catch clipping. This is a developer test
  harness, not the manual bone UI listed under non-goals.
- **Visual QA** of every gesture on both stand-in models before a gesture is considered done.

## Phases

Each phase is usable on its own behind the renderer switch.

1. VRM loads in the transparent avatar window; idle, breath, blink, gaze and lip-sync work on Emily.
2. Emotion-to-expression mapping.
3. Gesture system with about 6 gestures, the LLM contract, and validation.
4. Remaining gestures, per-model overrides, preview page and QA pass.
5. **Separate project:** restyle the character toward the concept image (silver wavy hair, red/blue
   heterochromia, black lace dress, white-and-black robe, jewelry) and swap it in as a VRM file.
   Earlier customization work exists in `3d_local/` (checkpoints, QA renders, the v009 VRM export) and
   should be reviewed as the starting point. Its latest outfit renders showed defects (shoulder gaps,
   a jagged slit) that this project would need to fix.

## Open items to verify during planning

- The avatar code has near-duplicate files (`avatar-controller.js` and `AvatarController.js`,
  `avatar-renderer.js` and `avatar-renderer-browser.js`). Confirm which are live in the avatar window
  before wiring the renderer switch.
- Confirm the VRM version (0.x vs 1.0) of Emily.vrm and Miko_v009_final.vrm, and the exact names of
  their expression presets and `Fcl_*` custom expressions.
- Confirm whether the repo has a test runner.
- Confirm how the avatar window should load local npm modules (bundler vs `file://` import maps), given
  its current CSP and CDN script tags.

## Planning-phase findings and corrections (2026-10-15)

The open items above were resolved against the code while writing the implementation plan
(`docs/superpowers/plans/2026-10-15-vrm-3d-avatar.md`). Where this contradicts the sections above,
**this section wins.**

1. **`AvatarController` cannot sit behind a renderer interface.** It monkey-patches Live2D's
   `internalModel.update`, listens to `beforeModelUpdate`, and writes `coreModel` parameters directly.
   Instead of a `VrmRenderer` that mimics Live2D parameters, a separate **`VrmAvatarCore`** reuses the
   pure animators (`IdleAnimator`, `GazeAnimator`, `MotionEngine`, `MouthSync`, `MotionIntentMapper`) and
   produces a plain frame (`expressions`, `bones`, `lookAt`) that `VrmRenderer` applies. `AvatarController`
   and the Live2D window entry are untouched.
2. **The renderer switch is a separate window page, chosen in `main.js`.** The live Live2D entry is
   `avatar-window.html` -> `avatar-renderer-browser.js` -> `AvatarController.js`. (`avatar-renderer.js`,
   `avatar-controller.js` and `live2d-renderer.js` are an older module path that imports bare `pixi.js`
   and cannot run in the browser window.) The 3D renderer gets `src/avatar/vrm/avatar-window-vrm.html`;
   `createAvatarWindow()` loads one or the other from `avatar-settings.json`.
3. **Emotion expressions use the five VRM presets only.** Both models are VRM 1.0 and export only the
   standard presets (`happy`, `angry`, `sad`, `relaxed`, `surprised`, plus `blink*` and the five visemes).
   VRoid `Fcl_*` shape keys are not exported as expressions. Miko additionally has custom expressions
   (`mikoHappy`, `mikoEmbarrassed`, ...), unused for now.
4. **Gesture data format, as built.** Keys use fractions of the gesture's duration; there is no `hold`
   field (dwell is expressed by key spacing). Poses are absolute local Euler degrees on the normalized rig
   (T-pose = zeros) for arms, hands and legs, and are *added* to the procedural base for head and torso.
   Masks are per body region with separate `leftHand` / `rightHand` regions. Each gesture has a `peak`
   time used by tests and the preview page. The arms-down idle rest pose lives in `vrm-pose-config.js`.
5. **LLM routing.** `gesture` / `gestureAt` stay top-level in the LLM JSON, but inside the app the parsed
   result carries `gesture: { name, at }` and `playEmotionArc(..., gesture)` schedules it on the same
   speech timeline as the emotion beats (a gesture is not attached to an arc beat, because re-sending an
   emotion beat would replay Live2D motions). With voice off, a reading-speed estimate is used.
6. **Test runner:** Node's built-in `node:test` (Node 24 here), files `tests/**/*.test.mjs`. No new
   dependency. The repo had no tests and no `node_modules` folder, so the plan starts with `npm install`.
7. **Model loading:** the avatar window reads the `.vrm` through a main-process IPC call restricted to the
   configured model path (not `fetch` of a `file://` URL). The window page loads `three` and
   `@pixiv/three-vrm` from `node_modules` through an import map; nothing comes from a CDN.
8. **Not in this version:** click/boop reactions in the 3D window, bundling `3D_Models/` into packaged
   builds (users pick a model through the tray's "Choose 3D model..." item, which stores an absolute path),
   and the app's existing **idle behaviours** (stretch, peek left/right, perk up) which rely on
   Live2D-specific `actionHints` overlays: on the 3D avatar they do nothing yet. A follow-up would add
   matching gestures and map those hints in `HINT_DEFAULT_GESTURES`.
9. **Verified before planning:** the pure modules and the renderer were prototyped outside the repo and
   exercised against Emily and Miko in a real browser (rest pose, head/gaze axes, emotions, lip-sync, all
   arm gestures). One axis needed calibrating: three-vrm's positive `lookAt` yaw looks toward screen-left,
   so `LOOKAT_AXES.yawSign` is -1.
