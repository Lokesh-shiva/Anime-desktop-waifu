# Waifu Assistant — Codebase Guide

## What this is
Electron desktop app. An anime Live2D waifu (Miko) that talks, remembers, watches your screen/camera, and reacts emotionally. Local-first.

## Run
```
npm start
```
TTS server (Python) auto-starts on port 19765. LLM runs via LM Studio (port 1234) or Ollama (port 11434).

## Key files
| File | Purpose |
|---|---|
| `main.js` | Electron main process, IPC handlers, TTS server spawn |
| `src/renderer.js` | All UI logic, chat loop, settings wiring |
| `src/llm/brain-router.js` | Routes LLM calls — local/cloud/fallback |
| `src/llm/llm-interface.js` | **System prompt lives here** (Miko's personality) |
| `src/llm/lmstudio-adapter.js` | LM Studio adapter (primary local) |
| `src/llm/ollama-adapter.js` | Ollama adapter |
| `src/memory/memory-manager.js` | Long-term facts, session summaries, bond score |
| `src/memory/prompt-builder.js` | Assembles system prompt + memory context |
| `src/voice/voice-service.js` | TTS orchestration (ElevenLabs or system) |
| `src/avatar/brain-router.js` | Emotion arc → Live2D motion mapping |
| `src/avatar/vrm/vrm-core.js` | 3D avatar brain: signals in, one `{expressions, bones, lookAt}` frame out (no three.js) |
| `src/avatar/vrm/vrm-renderer.js` | three.js + three-vrm scene, camera, loop (browser only) |
| `src/avatar/vrm/gesture-library.js` | The 20 LLM-selectable gestures (data), validator, prompt block |
| `src/avatar/vrm/vrm-pose-config.js` | Bone names, regions, arms-down rest pose, joint limits, axis signs |
| `src/vision/ScreenWatcher.js` | Screen capture → VLM description |
| `src/vision/CameraWatcher.js` | Webcam → VLM description |
| `src/settings.js` | All settings getters/setters + localStorage keys |
| `tts/tts_server.py` | FastAPI TTS server (GPT-SoVITS → MioTTS → SAPI5 cascade) |
| `tts/.venv/` | Python 3.11 venv — isolated, don't touch globally |
| `tts/gpt-sovits/run_sidecar.py` | GPT-SoVITS sidecar launcher — spawned separately from `tts_server.py`, own venv, port 9881 |
| `src/discord/discord-bridge.js` | Discord bot (main process): commands, filtering, batching |
| `src/discord/discord-renderer.js` | Discord batches → chat pipeline (renderer side) |

## Architecture
```
User input → renderer.js → BrainRouter → LM Studio / Ollama
                                ↓
                         parsed JSON response
                        { text, emotionArc, actionHints }
                           ↓           ↓
                      VoiceService   AvatarBridge
                      (TTS server)   (Live2D emotions + motion)
```

## LLM response format
Every response must be:
```
[EMOTION:label:intensity]
{"text": "...", "emotionArc": [...], "actionHints": {...}}
```
Parsed in `brain-router.js → _parseLLMResponse()`.

## 3D avatar (VRM)
Optional second renderer, off by default (Live2D stays the default and the fallback). Chosen with
`avatarRenderer: 'vrm'` in `avatar-settings.json` (tray → "Avatar renderer", "Choose 3D model…").
`main.js` loads `src/avatar/vrm/avatar-window-vrm.html` instead of `avatar-window.html`.
`AvatarController` is Live2D-only and is not used here; `VrmAvatarCore` reuses the same pure animators.
The LLM may add optional `"gesture"` / `"gestureAt"` JSON fields (validated in `brain-router.js`,
timed in `renderer.js`). Per-model gesture tweaks live next to the model as `<name>.gestures.json`.
Dev tools: `npm run vrm:preview` (preview page + QA contact sheets), `npm test` (node:test, `tests/`).
Calibration notes: three-vrm's positive `lookAt` yaw looks toward screen-left (`LOOKAT_AXES.yawSign = -1`).

## Conversation history
Passed as proper `messages[]` array to LLM APIs (not embedded in system prompt). Lives in `memoryManager.recentMessages` (last 10 turns), forwarded via `options.conversationHistory` in every adapter.

## Settings storage
All in `localStorage`. Keys prefixed `waifu_*`. Engine options: `miotts` (default), `system`, `elevenlabs`.
Exception: the Discord bot token lives in `discord-config.json` in Electron's `userData`, not localStorage.

## TTS server
Python 3.11 venv at `tts/.venv/`. Started by main.js, prefers venv python over system python. Port 19765.
Engine cascade: **GPT-SoVITS** (primary — cloned Cartethyia voice, best naturalness/breath/pacing) →
**MioTTS** (fallback — local GPU neural TTS, own C++ binary) → **SAPI5** (last-resort system voice).

GPT-SoVITS runs as a separate sidecar process (`tts/gpt-sovits/run_sidecar.py`, own venv at
`tts/gpt-sovits/.venv/`, port 9881) spawned alongside the main TTS server — fully isolated dependencies,
so a GPT-SoVITS issue can never break the main TTS server process. `tts_server.py` calls it over HTTP with
a 30s timeout; any failure (unreachable, timeout, non-200) falls through to MioTTS automatically.
See `tts/GPT_SOVITS_EVALUATION.md` for how the reference clip/transcript pairing was chosen and measured.

MioTTS runs as a C++ binary at `tts/miotts/build/miotts.exe` — see `tts/miotts/SETUP.md` for build steps,
tuning rationale, and known limitations. Unstable generations are auto-detected (codes-per-word ratio)
and retried with a new random seed before falling back to SAPI5.

## Don't
- Don't import settings directly in adapters — pass via `options`
- Don't add top-level imports to `tts_server.py` for optional engines (lazy-load them)
- Don't commit `tts/.venv/` or `node_modules/`
- Don't put Discord logic in existing files — it stays isolated in `src/discord/`
- **Don't re-evaluate Fish Speech as a TTS engine.** Fully tested and rejected 2026-08-03 —
  see `tts/FISH_SPEECH_EVALUATION.md`. Blockers are measured, not assumed, and are hardware-bound.
  Only revisit if the GPU is upgraded well beyond the current 8GB (realistically 24GB).
