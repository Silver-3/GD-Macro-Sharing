const Discord = require('discord.js');
const Tesseract = require('tesseract.js');
const https = require('https');
const sharp = require('sharp');

// keep these lowercase, the OCR text is lowercased before matching
const SCAM_DOMAINS = ['kasowin.com', 'serowin.com', 'kasowin', 'serowin', 'civaplays.com', 'civaplays'];
const SCAM_PHRASES = [
    'promo code', 'claim your reward', 'withdrawal success',
    'crypto casino', 'was successfully', 'receive your',
    'bonus immediately', 'enter the special', 'vyro project',
    'activate code', 'rakeback', 'vip-club', 'casino', '$2,500 bonus',
    'bonus instantly', 'herowin.com', 'cryptocurrency casino', 'herowin'
];

const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
const MIN_ATTACHMENTS = 1;
const TIMEOUT_MS = 10 * 60 * 1000;

const FLAG_WINDOW_MS = 60 * 1000;
const cases = new Map();

const LINK_REGEX = /https?:\/\/[^\s<>]+/gi;

/**
 * Prints every attachment, link, embed, sticker and forward on a message.
 * Stays silent for normal text messages.
 */
function debugMessage(message, source, client) {
    if (!client.config.debugLogging) return;

    const where = `${source} ${message.author?.tag} in #${message.channel?.name} (msg ${message.id}${message.author?.bot ? ', BOT' : ''})`;

    const inspect = (part, label) => {
        for (const a of part.attachments?.values() ?? []) {
            console.log(`[DEBUG] ${where} ${label}ATTACHMENT name=${a.name} type=${a.contentType} size=${a.size} url=${a.url}`);
        }
        for (const link of part.content?.match(LINK_REGEX) ?? []) {
            console.log(`[DEBUG] ${where} ${label}LINK ${link}`);
        }
        for (const e of part.embeds ?? []) {
            const data = e.data ?? e;
            console.log(`[DEBUG] ${where} ${label}EMBED type=${data.type} url=${data.url} image=${data.image?.url} thumbnail=${data.thumbnail?.url}`);
        }
        for (const s of part.stickers?.values() ?? []) {
            console.log(`[DEBUG] ${where} ${label}STICKER ${s.name}`);
        }
    };

    inspect(message, '');

    const snapshots = [...(message.messageSnapshots?.values() ?? [])];
    for (const snapshot of snapshots) {
        console.log(`[DEBUG] ${where} FORWARDED message found`);
        inspect(snapshot, 'FORWARDED ');
    }

    // a user message with nothing in it usually means Discord is withholding the data
    const empty = !message.content && !message.attachments?.size && !message.embeds?.length
        && !message.stickers?.size && !snapshots.length;
    if (empty && !message.system) {
        const hasIntent = client.options.intents.has(Discord.GatewayIntentBits.MessageContent);
        console.log(`[DEBUG] ${where} arrived EMPTY (type=${message.type}). MessageContent intent in code: ${hasIntent}`);
    }
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15 * 1000;

/**
 * @param {string} url
 * @param {boolean} debug
 * @returns {Promise<Buffer>}
 */
function fetchImageBuffer(url, debug) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, (res) => {
            // a non-2xx response (e.g. a 404 HTML page) would just be OCR'd for nothing
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.destroy();
                return reject(new Error(`Unexpected status ${res.statusCode} for ${url}`));
            }

            const chunks = [];
            let size = 0;

            res.on('data', chunk => {
                size += chunk.length;

                // don't let a huge "image" exhaust memory
                if (size > MAX_IMAGE_BYTES) {
                    res.destroy();
                    return reject(new Error(`Image exceeds ${MAX_IMAGE_BYTES} bytes`));
                }

                chunks.push(chunk);
            });
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                if (debug) console.log(`[DEBUG] downloaded status=${res.statusCode} type=${res.headers['content-type']} bytes=${buffer.length} ${url}`);
                resolve(buffer);
            });
            res.on('error', reject);
        });

        // a slow or hanging server shouldn't hold the scan open forever
        req.setTimeout(FETCH_TIMEOUT_MS, () => {
            req.destroy(new Error(`Download timed out after ${FETCH_TIMEOUT_MS}ms: ${url}`));
        });
        req.on('error', reject);
    });
}

/**
 * @param {string} url
 * @param {boolean} debug
 * @returns {Promise<string>}
 */
async function extractTextFromImage(url, debug) {
    try {
        const buffer = await fetchImageBuffer(url, debug);
        // Tesseract can't read some webp files, so hand it a PNG instead
        const png = await sharp(buffer).flatten({ background: '#ffffff' }).png().toBuffer();
        if (debug) console.log(`[DEBUG] OCR starting ${url}`);
        const { data: { text } } = await Tesseract.recognize(png, 'eng');
        // collapse line breaks so phrases split across lines still match
        const clean = text.toLowerCase().replace(/\s+/g, ' ');
        if (debug) console.log(`[DEBUG] OCR result (${clean.length} chars): ${clean}`);
        return clean;
    } catch (err) {
        console.log(`[ERROR] OCR failed for ${url}: ${err}`);
        return '';
    }
}

/**
 * @param {Discord.Message} message
 * @returns {Promise<{ detected: boolean, reason: string | null }>}
 */
async function scanImagesForScam(message) {
    const debug = message.client.config.debugLogging;

    const images = [...message.attachments.values()].filter(a => {
        const supported = SUPPORTED_IMAGE_TYPES.includes(a.contentType?.split(';')[0].trim());
        if (!supported && debug) console.log(`[DEBUG] not scanning ${a.name}: unsupported type ${a.contentType}`);
        return supported;
    });

    if (debug) console.log(`[DEBUG] scanning ${images.length}/${message.attachments.size} images on msg ${message.id}`);

    const texts = await Promise.all(images.map(a => extractTextFromImage(a.url, debug)));

    for (const text of texts) {
        if (!text) continue;

        const match = SCAM_DOMAINS.find(d => text.includes(d)) || SCAM_PHRASES.find(p => text.includes(p));
        if (match) {
            if (debug) console.log(`[DEBUG] MATCH "${match}" on msg ${message.id}`);
            return { detected: true, reason: `Matched: "${match}"` };
        }
    }

    if (debug) console.log(`[DEBUG] no match on msg ${message.id}`);
    return { detected: false, reason: null };
}

/**
 * @param {Discord.Message} message
 */
function buildLoggedContent(message) {
    const attachmentNames = message.attachments.map(a => `📎 [Attachment: ${a.name}]`).join('\n');
    const content = [message.content, attachmentNames].filter(Boolean).join('\n\n');
    return content.length > 4096 ? content.substring(0, 4093) + '...' : content;
}

/**
 * @param {ScamCase} scamCase
 * @param {Discord.Client} client
 */
function updateLog(scamCase, client) {
    scamCase.logChain = scamCase.logChain.then(async () => {
        const { member, trigger, channels } = scamCase;
        const plural = channels.size >= 2 ? 's' : '';
        const payload = {
            content: `Blocked scam message${plural} from <@${member.id}> across ${channels.size} channel${plural}`,
            embeds: [
                new Discord.EmbedBuilder()
                    .setAuthor({ name: member.user.username, iconURL: member.displayAvatarURL() })
                    .setDescription(buildLoggedContent(trigger))
                    .setFooter({ text: `Reason - ${scamCase.reason}` })
            ]
        };

        try {
            if (scamCase.logMessage) {
                await scamCase.logMessage.edit(payload);
            } else {
                const channel = await trigger.guild.channels.fetch(client.config.channels.automod);
                scamCase.logMessage = await channel.send(payload);
            }
        } catch (error) {
            console.log(`[ERROR] Error in scam automod\n${error}`);
        }
    });
    return scamCase.logChain;
}

/**
 * @param {ScamCase} scamCase
 * @param {Discord.Message[]} messages
 * @param {Discord.Client} client
 */
async function removeMessages(scamCase, messages, client) {
    const results = await Promise.allSettled(messages.map(m => m.delete()));

    results.forEach((result, i) => {
        if (result.status === 'fulfilled') {
            console.log(`[DEBUG] deleted msg ${messages[i].id}`);
            scamCase.channels.add(messages[i].channel.id);
        } else {
            console.log(`[ERROR] Failed to delete message ${messages[i].id}: ${result.reason}`);
        }
    });

    await updateLog(scamCase, client);
}

/**
 * @param {Discord.Message} message
 * @param {Discord.Client} client
 */
async function handleScamCheck(message, client) {
    const member = message.member;
    if (!member) return console.log('[DEBUG] skipped: no member');
    if (member.roles.cache.has(client.config.roles.img)) return console.log(`[DEBUG] skipped: ${message.author.tag} has img role`);

    const userId = message.author.id;
    const existing = cases.get(userId);

    if (existing) {
        console.log(`[DEBUG] existing case for ${message.author.tag} (${existing.status}), msg ${message.id}`);
        if (existing.status === 'scanning') {
            existing.queue.push(message);
        } else {
            await removeMessages(existing, [message], client);
        }
        return;
    }

    const scamCase = {
        status: 'scanning',
        queue: [message],
        trigger: message,
        member,
        reason: null,
        channels: new Set(),
        logMessage: null,
        logChain: Promise.resolve()
    };
    cases.set(userId, scamCase);

    try {
        let scan = { detected: false, reason: null };

        // also picks up messages queued while we're scanning
        for (let i = 0; i < scamCase.queue.length && !scan.detected; i++) {
            scan = await scanImagesForScam(scamCase.queue[i]);
            if (scan.detected) scamCase.trigger = scamCase.queue[i];
        }

        if (!scan.detected) {
            cases.delete(userId);
            return;
        }

        scamCase.status = 'flagged';
        scamCase.reason = scan.reason;
        setTimeout(() => cases.delete(userId), FLAG_WINDOW_MS);

        try {
            await member.timeout(TIMEOUT_MS, 'Possible scam');
            console.log(`[DEBUG] timed out ${message.author.tag}`);
        } catch (error) {
            console.log(`[ERROR] Failed to time out member: ${error}`);
        }

        await removeMessages(scamCase, scamCase.queue.splice(0), client);
    } catch (error) {
        console.log(`[ERROR] Scam image scan failed: ${error}`);
        cases.delete(userId);
    }
}

/**
 * Deletes a member's recent messages in every text channel,
 * voice channel chat and active thread.
 * @param {Discord.Guild} guild
 * @param {string} memberId
 */
async function purgeRecentMessages(guild, memberId) {
    const channels = await guild.channels.fetch();
    const { threads } = await guild.channels.fetchActiveThreads();

    for (const channel of [...channels.values(), ...threads.values()]) {
        if (!channel?.isTextBased()) continue; // voice chats count as text based

        try {
            const msgs = await channel.messages.fetch({ limit: 50 });
            const toDelete = msgs.filter(m => m.author.id === memberId);

            // true = skip messages older than 14 days instead of failing
            if (toDelete.size > 0) await channel.bulkDelete(toDelete, true);
        } catch (err) {
            console.log(`[ERROR] Cleanup failed in #${channel.name}: ${err.message}`);
        }
    }
}

// remembers which message + attachment combos were already scanned,
// so repeated edit events don't re-run OCR on the same images
const scanned = new Set();

/**
 * Used by both messageCreate and messageUpdate.
 * @param {Discord.Message} message
 * @param {Discord.Client} client
 */
async function checkMessageImages(message, client) {
    const debug = client.config.debugLogging;

    if (message.attachments.size < MIN_ATTACHMENTS) {
        if (message.attachments.size > 0 && debug) {
            console.log(`[DEBUG] skipped msg ${message.id}: ${message.attachments.size} attachment(s), need ${MIN_ATTACHMENTS}`);
        }
        return;
    }

    const key = `${message.id}:${[...message.attachments.keys()].join(',')}`;
    if (scanned.has(key)) {
        if (debug) console.log(`[DEBUG] skipped msg ${message.id}: already scanned`);
        return;
    }
    scanned.add(key);
    if (scanned.size > 1000) scanned.delete(scanned.values().next().value);

    try {
        await handleScamCheck(message, client);
    } catch (error) {
        console.log(`[ERROR] Scam image scan failed: ${error}`);
    }
}

module.exports = {
    name: 'messageCreate',
    once: false,
    checkMessageImages,
    debugMessage,
    /**
     * @param {Discord.Message} message
     * @param {Discord.Client} client
     */
    run: async (message, client) => {
        // ignore DMs and bots before logging anything
        if (!message.guildId || message.author.bot) return;

        debugMessage(message, 'NEW', client);

        // handle dev commands before the (slow) image scan so OCR doesn't delay them
        if (message.author.id === client.config.devId) {
            if (message.reference && message.content.trim().toLowerCase() === 'timeout') {
                try {
                    const referencedMessage = await message.fetchReference();
                    const member = referencedMessage.member;

                    if (!member) return;

                    await member.timeout(60 * 60 * 1000, `Timeout by ${message.author.tag}`);
                    await purgeRecentMessages(message.guild, member.id);
                    await message.delete().catch(() => {});
                } catch (error) {
                    console.error(`[ERROR] Global timeout failed: ${error}`);
                }
                return;
            }

            // exact match only, so any message mentioning the word "eval" doesn't post the button
            if (message.content.trim().toLowerCase() === 'eval') {
                const codeButton = new Discord.ButtonBuilder()
                    .setCustomId('code_eval')
                    .setLabel('Submit Code')
                    .setStyle(Discord.ButtonStyle.Primary);

                const codeActionRow = new Discord.ActionRowBuilder()
                    .addComponents(codeButton);

                message.delete().catch(() => {});
                message.channel.send({ components: [codeActionRow] }).catch(() => {});
                return;
            }
        }

        await checkMessageImages(message, client);
    }
}