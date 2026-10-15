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
