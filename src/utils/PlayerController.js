const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { formatDuration } = require('./embeds');
const { truncateText } = require('./trackSelectMenu');
const logger = require('./logger');

const EMBED_TITLE_LIMIT = 256;
const EMBED_DESCRIPTION_LIMIT = 4096;
const EMBED_FIELD_VALUE_LIMIT = 1024;
const EMBED_FOOTER_LIMIT = 2048;

// ─── Music-genre colour palette ───────────────────────────────────────────────
// Rotates through vivid accent colours so every new track has a fresh look.
const ACCENT_COLORS = [
    0x1DB954, // Spotify green
    0xFF6B6B, // coral red
    0x845EF7, // violet
    0xFF922B, // orange
    0x22B8CF, // cyan
    0xF06595, // pink
    0x94D82D, // lime
    0x4DABF7, // sky blue
];

let colorIndex = 0;
function nextAccentColor() {
    const color = ACCENT_COLORS[colorIndex % ACCENT_COLORS.length];
    colorIndex++;
    return color;
}

// ─── Progress bar ─────────────────────────────────────────────────────────────
function buildProgressBar(position, duration, length = 15) {
    if (!duration || duration <= 0) return '';
    const ratio = Math.min(position / duration, 1);
    const filled = Math.round(ratio * length);
    const empty  = length - filled;
    const bar    = '▰'.repeat(filled) + '▱'.repeat(empty);
    return `\`${bar}\``;
}

// ─── Motivational / vibe quotes (shown in footer) ─────────────────────────────
const VIBES = [
    '🎧 Lost in the music…',
    '🌊 Riding the wave…',
    '✨ Vibes are immaculate rn',
    '🔥 This one slaps hard',
    '💫 Music is the answer',
    '🎶 Feel every beat',
    '🌙 Late-night banger incoming',
    '🚀 Taking off with this track',
    '💎 Certified banger',
    '🎵 Let the music speak',
];

function randomVibe() {
    return VIBES[Math.floor(Math.random() * VIBES.length)];
}

class PlayerController {
    constructor(client) {
        this.client = client;
        this.playerMessages = new Map(); // Guild ID -> { messageId, channelId, color }
    }

    // ── Build the main now-playing embed ──────────────────────────────────────
    createPlayerEmbed(player, track, accentColor) {
        const lang   = this.client.defaultLanguage;
        const t      = (key, ...args) => this.client.languageManager.get(lang, key, ...args);

        const rawTitle  = track.info?.title  || 'Unknown';
        const rawArtist = track.info?.author || 'Unknown';
        const uri       = typeof track.info?.uri === 'string' && track.info.uri.length <= 2048
            ? track.info.uri : null;

        const title  = truncateText(rawTitle,  EMBED_TITLE_LIMIT);
        const artist = truncateText(rawArtist, EMBED_FIELD_VALUE_LIMIT);
        const linked = uri ? `[${title}](${uri})` : title;

        // ── Status pill ──────────────────────────────────────────────────────
        const isAutoplay   = !!track.userData?.autoplay;
        const isPaused     = player.paused;
        const loopMode     = player.repeatMode || 'off';
        const autoplayOn   = !!this.client.autoplayEnabled.get(player.guildId);
        const queueCount   = player.queue.tracks.length;

        const statusIcon = isPaused ? '⏸' : '▶';

        // ── Duration / progress ──────────────────────────────────────────────
        const duration   = track.info?.duration || 0;
        const position   = player.position       || 0;
        const durationFmt = formatDuration(duration);
        const positionFmt = formatDuration(position);
        const progressBar = buildProgressBar(position, duration);

        // ── Requester ────────────────────────────────────────────────────────
        let requesterText;
        if (isAutoplay) {
            requesterText = t('AUTOPLAY_REQUESTER');
        } else if (track.userData?.requester) {
            requesterText = `<@${track.userData.requester.id}>`;
        } else {
            requesterText = '—';
        }

        // ── Loop / autoplay badges ───────────────────────────────────────────
        const badges = [];
        if (loopMode === 'track') badges.push('🔂 Track Loop');
        else if (loopMode === 'queue') badges.push('🔁 Queue Loop');
        if (autoplayOn) badges.push('📻 Autoplay');
        if (isPaused)   badges.push('⏸ Paused');

        // ── Description block ────────────────────────────────────────────────
        // Note: ### headings are NOT rendered in embed descriptions — use bold instead.
        const lines = [
            `${statusIcon}  **${linked}**`,
            `> ${artist}`,
            '',
            progressBar
                ? `${progressBar}  \`${positionFmt} / ${durationFmt}\``
                : `\`${durationFmt}\``,
        ];
        if (badges.length) lines.push('', badges.join('  ·  '));

        const description = truncateText(lines.join('\n'), EMBED_DESCRIPTION_LIMIT);

        // ── Fields ───────────────────────────────────────────────────────────
        const fields = [
            {
                name: '🎵 In Queue',
                value: queueCount > 0 ? `**${queueCount}** tracks` : 'Last track',
                inline: true,
            },
            {
                name: '🔊 Volume',
                value: `**${player.volume}%**`,
                inline: true,
            },
            {
                name: t('PLAYER_REQUESTED_BY'),
                value: requesterText,
                inline: true,
            },
        ];

        // ── Vibe quote in footer ──────────────────────────────────────────────
        const footerText = truncateText(randomVibe(), EMBED_FOOTER_LIMIT);

        const embed = new EmbedBuilder()
            .setColor(accentColor || ACCENT_COLORS[0])
            .setAuthor({ name: '♪  Now Playing' })
            .setDescription(description)
            .addFields(fields)
            .setFooter({ text: footerText })
            .setTimestamp();

        // Large thumbnail — only set if it's a valid http/https URL
        const artwork = track.info?.artworkUrl;
        if (artwork && /^https?:\/\/.+/.test(artwork)) {
            embed.setThumbnail(artwork);
        }

        return embed;
    }

    // ── Telegram-style compact button rows ───────────────────────────────────
    createPlayerButtons(player) {
        const isPaused  = player.paused;
        const loopMode  = player.repeatMode || 'off';
        const autoOn    = !!this.client.autoplayEnabled.get(player.guildId);

        // Loop icon cycles: off → 🔂 → 🔁
        const loopEmoji =
            loopMode === 'track' ? '🔂' :
            loopMode === 'queue' ? '🔁' : '🔁';

        // Row 1 — primary transport controls (most important actions)
        const row1 = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('player:back')
                .setEmoji('⏮️')
                .setLabel('Prev')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('player:playpause')
                .setEmoji(isPaused ? '▶️' : '⏸️')
                .setLabel(isPaused ? 'Resume' : 'Pause')
                .setStyle(isPaused ? ButtonStyle.Success : ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId('player:skip')
                .setEmoji('⏭️')
                .setLabel('Skip')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('player:stop')
                .setEmoji('⏹️')
                .setLabel('Stop')
                .setStyle(ButtonStyle.Danger),
        );

        // Row 2 — utility controls
        const row2 = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('player:shuffle')
                .setEmoji('🔀')
                .setLabel('Shuffle')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('player:loop')
                .setEmoji(loopEmoji)
                .setLabel(loopMode === 'track' ? 'Track' : loopMode === 'queue' ? 'Queue' : 'Loop')
                .setStyle(loopMode !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('player:queue')
                .setEmoji('📋')
                .setLabel('Queue')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('player:clear')
                .setEmoji('🗑️')
                .setLabel('Clear')
                .setStyle(ButtonStyle.Secondary),
        );

        return [row1, row2];
    }

    // ── Send a fresh player message for a new track ───────────────────────────
    async sendPlayer(channel, player) {
        const track = player.queue.current;
        if (!track) return;

        const color = nextAccentColor();
        const embed = this.createPlayerEmbed(player, track, color);
        const components = this.createPlayerButtons(player);

        try {
            const message = await channel.send({ embeds: [embed], components });
            this.playerMessages.set(player.guildId, {
                messageId: message.id,
                channelId: channel.id,
                color,
            });
            return message;
        } catch (error) {
            // Re-throw with a clean message so callers can log it properly.
            const reason = error?.rawError?.message || error?.message || String(error);
            const clean = new Error(`sendPlayer failed: ${reason}`);
            clean.rawError = error?.rawError;
            throw clean;
        }
    }

    // ── Send a fresh player message for autoplay / new-song events ───────────
    // Posts a NEW message (not an edit) so every song gets its own panel.
    async sendNewTrackPanel(guildId) {
        try {
            const player = this.client.lavalink.getPlayer(guildId);
            if (!player || !player.queue.current) return;

            const existing = this.playerMessages.get(guildId);
            const channelId = existing?.channelId ?? player.textChannelId;
            if (!channelId) return;

            const channel = this.client.channels.cache.get(channelId);
            if (!channel) return;

            const color = nextAccentColor();
            const embed = this.createPlayerEmbed(player, player.queue.current, color);
            const components = this.createPlayerButtons(player);

            const message = await channel.send({ embeds: [embed], components });
            this.playerMessages.set(guildId, {
                messageId: message.id,
                channelId: channel.id,
                color,
            });
        } catch (error) {
            logger.error('Error sending new track panel:', error?.message || error);
            if (error?.rawError) logger.error('Discord API error:', JSON.stringify(error.rawError));
        }
    }

    // Single place to talk to the channel a guild's player lives in. Falls back to the
    // player's own textChannelId so failure notices still land after the player embed is gone.
    async sendToPlayerChannel(guildId, content) {
        try {
            const channelId = this.playerMessages.get(guildId)?.channelId
                ?? this.client.lavalink.getPlayer(guildId)?.textChannelId;
            if (!channelId) return;

            const channel = this.client.channels.cache.get(channelId);
            if (!channel) return;

            // Mentions are suppressed because some of these messages interpolate a track
            // title, and with autoplay that title can come from a track nobody chose.
            await channel.send({ content, allowedMentions: { parse: [] } });
        } catch (error) {
            logger.debug('Failed to send player channel message:', error?.message || error);
        }
    }

    async updatePlayer(guildId) {
        const player = this.client.lavalink.getPlayer(guildId);
        if (!player || !player.queue.current) return;

        const playerMessage = this.playerMessages.get(guildId);
        if (!playerMessage) return;

        // messageId is null when play.js primed the channel but the first
        // sendNewTrackPanel hasn't completed yet — nothing to edit, skip.
        if (!playerMessage.messageId) return;

        const channel = this.client.channels.cache.get(playerMessage.channelId);
        if (!channel) return;

        try {
            const message = channel.messages.cache.get(playerMessage.messageId)
                || await channel.messages.fetch(playerMessage.messageId);
            const embed = this.createPlayerEmbed(player, player.queue.current, playerMessage.color);
            const components = this.createPlayerButtons(player);

            await message.edit({ embeds: [embed], components });
        } catch (error) {
            logger.error('Error updating player:', error?.message || error);
            if (error?.rawError) logger.error('Discord API error:', JSON.stringify(error.rawError));
            this.playerMessages.delete(guildId);
        }
    }

    async deletePlayer(guildId) {
        const playerMessage = this.playerMessages.get(guildId);
        if (!playerMessage) return;

        const channel = this.client.channels.cache.get(playerMessage.channelId);
        if (channel) {
            try {
                const message = await channel.messages.fetch(playerMessage.messageId);
                await message.delete();
            } catch (error) {
                // We can ignore errors here, as the message might have been deleted manually.
            }
        }

        this.playerMessages.delete(guildId);
    }

}

module.exports = PlayerController;
