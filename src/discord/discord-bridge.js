/**
 * Discord Chat Bridge — main-process Discord bot logic.
 * Self-contained: owns all discord.js usage, filtering, and batching.
 * Exposes a minimal callback/method surface; no other file should reach
 * into discord.js internals directly.
 *
 * Per-guild state: the bot can be active (!start) in multiple servers at
 * once, each with its own listening channel, voice connection, and message
 * buffer. The one thing kept GLOBAL is the busy flag — there's a single
 * local LLM behind every server's responses, so only one generation runs
 * at a time regardless of which guild triggered it; other guilds' buffers
 * just wait their turn via markFree()'s sweep.
 */

const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const {
    joinVoiceChannel,
    createAudioPlayer,
    createAudioResource,
    entersState,
    VoiceConnectionStatus,
    AudioPlayerStatus,
    StreamType,
} = require('@discordjs/voice');
const { Readable } = require('stream');
const discordUserMemory = require('./discord-user-memory.js');

const EMBED_COLOR = 0xFF9EC4; // soft pink

const MAX_MESSAGE_LENGTH = 300;
const RATE_LIMIT_WINDOW_MS = 1000;
const DEBOUNCE_MS = 3000; // wait this long after the last message before replying
const MAX_BATCH_SIZE = 3; // flush early if this many messages pile up, don't wait forever

// Small static blocklist — extend as needed. Matched case-insensitively as
// whole words so it doesn't false-positive on substrings of normal words.
const BLOCKLIST_WORDS = ['nigger', 'faggot', 'retard'];
const BLOCKLIST_RE = new RegExp(
    '\\b(' + BLOCKLIST_WORDS.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\b',
    'i'
);

let client = null;
let busy = false; // GLOBAL — single local LLM, one generation in flight at a time
let batchReadyCallback = null;

// guildId -> { activeChannelId, voiceConnection, audioPlayer, buffer,
//              lastBufferedMessageId, lastMessageAtByUser, debounceTimer }
const guildStates = new Map();

function getGuildState(guildId) {
    let state = guildStates.get(guildId);
    if (!state) {
        state = {
            activeChannelId: null,
            voiceConnection: null,
            audioPlayer: null,
            buffer: [], // [{ username, userId, content }]
            lastBufferedMessageId: null,
            lastMessageAtByUser: new Map(), // userId -> timestamp ms
            debounceTimer: null,
        };
        guildStates.set(guildId, state);
    }
    return state;
}

function isFilteredOut(discordMessage, state) {
    const content = discordMessage.content.trim();
    if (!content) return true;
    if (content.length > MAX_MESSAGE_LENGTH) return true;
    if (BLOCKLIST_RE.test(content)) return true;

    const userId = discordMessage.author.id;
    const now = Date.now();
    const lastAt = state.lastMessageAtByUser.get(userId) || 0;
    if (now - lastAt < RATE_LIMIT_WINDOW_MS) return true;
    state.lastMessageAtByUser.set(userId, now);

    return false;
}

async function joinVoice(voiceChannel, state) {
    leaveVoice(state); // clean up this guild's prior connection first — never touches other guilds

    state.voiceConnection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: voiceChannel.guild.id,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    });

    state.audioPlayer = createAudioPlayer();
    state.voiceConnection.subscribe(state.audioPlayer);

    await entersState(state.voiceConnection, VoiceConnectionStatus.Ready, 10_000);
}

function leaveVoice(state) {
    if (state.audioPlayer) {
        state.audioPlayer.stop();
        state.audioPlayer = null;
    }
    if (state.voiceConnection) {
        try { state.voiceConnection.destroy(); } catch (_) { /* already destroyed */ }
        state.voiceConnection = null;
    }
}

/**
 * Play a WAV audio buffer into the given guild's active voice connection.
 * Resolves once playback finishes (or immediately if that guild has no
 * active voice connection), so callers can use it as their "done speaking"
 * signal instead of polling.
 * @param {Buffer} wavBuffer
 * @param {string} guildId
 * @returns {Promise<void>}
 */
function playAudioBuffer(wavBuffer, guildId) {
    const state = guildStates.get(guildId);
    if (!state || !state.voiceConnection || !state.audioPlayer) return Promise.resolve();

    const audioPlayer = state.audioPlayer;
    return new Promise((resolve) => {
        const resource = createAudioResource(Readable.from(wavBuffer), {
            inputType: StreamType.Arbitrary,
        });

        const onIdle = () => {
            audioPlayer.off(AudioPlayerStatus.Idle, onIdle);
            audioPlayer.off('error', onError);
            resolve();
        };
        const onError = (err) => {
            console.error('[DiscordBridge] Voice playback error:', err.message);
            audioPlayer.off(AudioPlayerStatus.Idle, onIdle);
            audioPlayer.off('error', onError);
            resolve();
        };

        audioPlayer.once(AudioPlayerStatus.Idle, onIdle);
        audioPlayer.once('error', onError);
        audioPlayer.play(resource);
    });
}

function flush(guildId, state) {
    if (state.debounceTimer) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
    }
    if (busy) return;
    if (state.buffer.length === 0) return;
    if (!batchReadyCallback) return;

    const messages = state.buffer;
    const replyToMessageId = state.lastBufferedMessageId;
    state.buffer = [];
    state.lastBufferedMessageId = null;
    busy = true; // set synchronously to prevent a second flush before the
                 // renderer's generation actually starts
    batchReadyCallback({ guildId, channelId: state.activeChannelId, messages, replyToMessageId });
}

// Called whenever a new message is buffered (and we're free to eventually
// respond). Waits DEBOUNCE_MS of quiet before flushing, so someone typing
// their thought across 2-3 messages gets captured in one batch instead of
// triggering a separate reply per message. Resets on every new message;
// flushes early if MAX_BATCH_SIZE is hit so it doesn't wait forever.
function scheduleFlush(guildId, state) {
    if (busy) return; // markFree() sweeps all guilds and calls scheduleFlush() again once free
    if (state.buffer.length === 0) return;

    if (state.buffer.length >= MAX_BATCH_SIZE) {
        flush(guildId, state);
        return;
    }

    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = setTimeout(() => flush(guildId, state), DEBOUNCE_MS);
}

function start(token) {
    if (client) {
        console.warn('[DiscordBridge] start() called while already connected — ignoring');
        return;
    }
    if (!token) {
        console.error('[DiscordBridge] No token provided, not starting');
        return;
    }

    client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildVoiceStates
        ]
    });

    client.once('clientReady', () => {
        console.log(`[DiscordBridge] Logged in as ${client.user.tag}`);
    });

    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;
        if (!message.guild) return; // DMs not supported — per-guild state assumes a guild

        const guildId = message.guild.id;
        const state = getGuildState(guildId);
        const content = message.content.trim();

        if (content === '!start') {
            state.activeChannelId = message.channel.id;
            state.buffer = [];
            if (state.debounceTimer) { clearTimeout(state.debounceTimer); state.debounceTimer = null; }
            state.lastMessageAtByUser.clear();

            const memberVoiceChannel = message.member?.voice?.channel;
            let replyText = 'Miko is now listening here!';
            if (memberVoiceChannel) {
                try {
                    await joinVoice(memberVoiceChannel, state);
                    replyText += ` Joined **${memberVoiceChannel.name}** to speak too.`;
                } catch (e) {
                    console.error('[DiscordBridge] Failed to join voice channel:', e.message);
                    replyText += ' (couldn\'t join your voice channel, text-only for now)';
                }
            }

            message.reply(replyText).catch((e) =>
                console.error('[DiscordBridge] Failed to reply to !start:', e.message)
            );
            return;
        }

        if (content === '!stop') {
            if (message.channel.id === state.activeChannelId) {
                state.activeChannelId = null;
                state.buffer = [];
                if (state.debounceTimer) { clearTimeout(state.debounceTimer); state.debounceTimer = null; }
                leaveVoice(state);
                message.reply('Miko has stopped listening.').catch((e) =>
                    console.error('[DiscordBridge] Failed to reply to !stop:', e.message)
                );
            }
            return;
        }

        if (!state.activeChannelId || message.channel.id !== state.activeChannelId) return;
        if (isFilteredOut(message, state)) return;

        // Guild nickname / display name, not the raw account username (which
        // is often an ugly handle-and-numbers combo). Falls back to the raw
        // username if no member/display name is available. Whatever Unicode
        // styling a display name has comes through as-is — plain JS strings
        // handle that natively, nothing special needed.
        const displayName = message.member?.displayName || message.author.username;
        const userId = message.author.id;
        discordUserMemory.recordMessage(userId, displayName, content);
        state.buffer.push({ username: displayName, userId, content });
        state.lastBufferedMessageId = message.id;
        scheduleFlush(guildId, state);
    });

    client.on('error', (err) => {
        console.error('[DiscordBridge] Client error:', err.message);
    });

    client.login(token).catch((err) => {
        console.error('[DiscordBridge] Login failed:', err.message);
        client = null;
    });
}

function stop() {
    for (const state of guildStates.values()) {
        if (state.debounceTimer) clearTimeout(state.debounceTimer);
        leaveVoice(state);
    }
    guildStates.clear();
    if (client) {
        client.destroy();
        client = null;
    }
    busy = false;
}

function onBatchReady(callback) {
    batchReadyCallback = callback;
}

async function sendResponse(channelId, text, replyToMessageId = null) {
    if (!client || !channelId) return;
    try {
        const channel = await client.channels.fetch(channelId);
        if (channel && channel.isTextBased()) {
            const embed = new EmbedBuilder()
                .setColor(EMBED_COLOR)
                .setAuthor({ name: 'Miko' })
                .setDescription(text);
            const options = { embeds: [embed] };
            if (replyToMessageId) {
                options.reply = { messageReference: replyToMessageId, failIfNotExists: false };
            }
            await channel.send(options);
        }
    } catch (err) {
        console.error('[DiscordBridge] Failed to send response:', err.message);
    }
}

function markFree() {
    busy = false;
    // Sweep every guild — whichever has a pending buffer gets its turn.
    // Order is insertion order (Map), i.e. roughly "whoever's been waiting longest".
    for (const [guildId, state] of guildStates.entries()) {
        scheduleFlush(guildId, state);
    }
}

function getStatus() {
    const active = [];
    for (const [guildId, state] of guildStates.entries()) {
        if (state.activeChannelId) active.push({ guildId, channelId: state.activeChannelId });
    }
    return {
        connected: !!client,
        activeChannels: active
    };
}

function getUserTierInfo(userId) {
    return discordUserMemory.getTierInfo(userId);
}

module.exports = { start, stop, onBatchReady, sendResponse, markFree, getStatus, playAudioBuffer, getUserTierInfo };
