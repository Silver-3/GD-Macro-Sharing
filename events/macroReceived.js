const Discord = require('discord.js');
const fs = require('fs');
const path = require('path');
const db = require('../handlers/database.js');
const macros = new Set();

module.exports = {
    name: 'macroReceived',
    once: false,
    /**
     * @param {Discord.Client} client 
     * @param {Object} macro
     */
    run: async (macro, client) => {
        const key = `${macro.userID}-${macro.id}`;

        // return true when the macro is (or already is) posted, false when it failed
        if (macros.has(key)) return true;
        if (!fs.existsSync(macro.filePath)) return false;
        macros.add(key);

        try {
            const guild = client.guilds.cache.get(client.config.serverId);
            let channel;

            for (const [type, extensions] of Object.entries(client.config.fileTypes)) {
                if (extensions.includes(macro.type.slice(1))) {
                    channel = guild.channels.cache.get(client.config.channels[type]);
                    break;
                }
            }

            // no channel configured for this type: don't leave the file orphaned
            if (!channel) {
                console.log(`[ERROR] No channel configured for macro type "${macro.type}", discarding upload`);
                try {
                    fs.unlinkSync(macro.filePath);
                } catch {}
                return false;
            }

            const user = await client.users.fetch(macro.userID);
            const name = macro.name.replaceAll('_', ' ');

            const title = `${name} made by ${macro.author} | Noclip: ${macro.noclip} | ID: ${macro.id}`;
            const notes = macro.notes?.length > 0 ? `Additional Notes: ${macro.notes}` : "";

            const embed = new Discord.EmbedBuilder()
                .setAuthor({
                    name: user.username,
                    iconURL: user.displayAvatarURL()
                })
                .setDescription(`${title}\n\n${notes}`)
                .setColor('Blurple')
                .setFooter({
                    text: 'File Attached below'
                })

            const thread = await channel.threads.create({
                // discord caps thread names at 100 characters
                name: title.slice(0, 100),
                message: {
                    embeds: [embed]
                }
            });

            // display name for the file: the sanitized original name if we have
            // one, otherwise fall back to the uuid name on disk
            const attachmentName = path.basename(macro.originalFileName || '') || path.basename(macro.filePath);

            // discord's free attachment limit is 20mb, so anything up to that is
            // attached directly; larger files are served from the website instead
            if (macro.size > 20) {
                const folder = path.join(__dirname, "../macros", thread.id);
                if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });

                // attachmentName is always a bare basename (built above), safe to join
                const filePath = path.join(folder, attachmentName);
                if (fs.existsSync(macro.filePath)) fs.renameSync(macro.filePath, filePath);

                const downloadedMacro = `${client.config.urls.full}download/${thread.id}/download`;

                const Button = new Discord.ButtonBuilder()
                    .setLabel('Download Macro (above 20mb)')
                    .setStyle(Discord.ButtonStyle.Link)
                    .setURL(downloadedMacro)

                const ActionRow = new Discord.ActionRowBuilder()
                    .addComponents(Button)

                await thread.send({
                    content: `<@${user.id}>`,
                    components: [ActionRow]
                });

                db.push({
                    name: macro.name,
                    author: macro.author,
                    levelId: macro.id,
                    noclip: macro.noclip,
                    notes: macro.notes,
                    type: macro.type.slice(1),
                    channelId: thread.id,
                    userId: user.id
                });
            } else {
                if (fs.existsSync(macro.filePath)) {
                    // attach with the original file name instead of the uuid the
                    // file was stored under on disk
                    const attachment = new Discord.AttachmentBuilder(macro.filePath, {
                        name: attachmentName
                    });

                    await thread.send({ content: `<@${user.id}>`, files: [attachment] });
                    
                    db.push({
                        name: macro.name,
                        author: macro.author,
                        levelId: macro.id,
                        noclip: macro.noclip,
                        notes: macro.notes,
                        type: macro.type.slice(1),
                        channelId: thread.id,
                        userId: user.id
                    });

                    try {
                        fs.unlinkSync(macro.filePath);
                    } catch (err) {
                        console.log("Error deleting file:", err);
                    }
                }
            }

            return true;
        } catch (error) {
            console.log(error);

            // clean up files still sitting in uploads so failures don't pile up
            if (macro.filePath.includes("uploads")) {
                try {
                    if (fs.existsSync(macro.filePath)) fs.unlinkSync(macro.filePath);
                } catch {}
            }

            return false;
        } finally {
            setTimeout(() => {
                macros.delete(key);
            }, 5000);
        }
    }
}