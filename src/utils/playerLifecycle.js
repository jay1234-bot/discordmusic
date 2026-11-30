const logger = require('./logger');

const queueEndTimeouts = new Map();
const pendingPlayerUpdates = new Map();
const progressIntervals = new Map();

function clearMappedTimeout(map, guildId) {
    const timeout = map.get(guildId);
    if (!timeout) return;

    clearTimeout(timeout);
    map.delete(guildId);
}

function clearQueueEndTimeout(guildId) {
    clearMappedTimeout(queueEndTimeouts, guildId);
}

function setQueueEndTimeout(guildId, timeout) {
    clearQueueEndTimeout(guildId);
    queueEndTimeouts.set(guildId, timeout);
}

function clearAllQueueEndTimeouts() {
    for (const timeout of queueEndTimeouts.values()) {
        clearTimeout(timeout);
    }
    queueEndTimeouts.clear();
}

function clearPlayerUpdate(guildId) {
    clearMappedTimeout(pendingPlayerUpdates, guildId);
}

function clearAllPlayerUpdates() {
    for (const timeout of pendingPlayerUpdates.values()) {
        clearTimeout(timeout);
    }
    pendingPlayerUpdates.clear();
}

function stopPlayerProgressInterval(guildId) {
    const interval = progressIntervals.get(guildId);
    if (interval) {
        clearInterval(interval);
        progressIntervals.delete(guildId);
    }
}

function clearAllProgressIntervals() {
    for (const interval of progressIntervals.values()) {
        clearInterval(interval);
    }
    progressIntervals.clear();
}

function startPlayerProgressInterval(client, guildId, intervalMs = 5000) {
    stopPlayerProgressInterval(guildId);

    const interval = setInterval(() => {
        const player = client.lavalink?.getPlayer(guildId);
        if (!player || !player.playing || player.paused || !player.queue.current) {
            return;
        }

        client.playerController.updatePlayer(guildId).catch((error) => {
            logger.debug('Progress update failed:', error?.message || error);
        });
    }, intervalMs);

    progressIntervals.set(guildId, interval);
}

function clearGuildLifecycleTimers(guildId) {
    clearQueueEndTimeout(guildId);
    clearPlayerUpdate(guildId);
    stopPlayerProgressInterval(guildId);
}

function schedulePlayerUpdate(client, guildId, delay = 500) {
    if (!client?.playerController || !guildId) return;

    clearPlayerUpdate(guildId);

    const timeout = setTimeout(() => {
        pendingPlayerUpdates.delete(guildId);
        client.playerController.updatePlayer(guildId).catch((error) => {
            logger.debug('Scheduled player update failed:', error?.message || error);
        });
    }, delay);

    pendingPlayerUpdates.set(guildId, timeout);
}

module.exports = {
    queueEndTimeouts,
    clearQueueEndTimeout,
    setQueueEndTimeout,
    clearAllQueueEndTimeouts,
    clearPlayerUpdate,
    clearAllPlayerUpdates,
    clearGuildLifecycleTimers,
    schedulePlayerUpdate,
    startPlayerProgressInterval,
    stopPlayerProgressInterval,
    clearAllProgressIntervals,
};
