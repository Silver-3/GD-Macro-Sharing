const SlashCommand = require('@discordjs/builders').SlashCommandBuilder;
const Discord = require('discord.js');
const server = require('../dashboard/server.js');
const db = require('../handlers/database.js');

/**
 * @param {Discord.Client} client 
 * @param {Discord.CommandInteraction} interaction 
 */
module.exports.run = async (interaction, client) => {
    const isDev = interaction.user.id === client.config.devId;
    const uploadedBy = db.get(interaction.channel.id)?.userId;
    const isUploader = uploadedBy && uploadedBy === interaction.user.id;

    if (!isDev && !isUploader) return interaction.reply({
        content: '❌ You do not have permission to edit this macro',
        flags: Discord.MessageFlags.Ephemeral
    });

    const levelId = interaction.options.getString("id");
    if (!interaction.channel.isThread()) return interaction.reply({
        content: '❌ This channel is not a thread',
        flags: Discord.MessageFlags.Ephemeral
    });

    await interaction.deferReply();

    const regex = /(.*?) made by (.*?) \| Noclip: (.*?) \| ID: (\d+)/;
    const match = interaction.channel.name.match(regex);

    const levelInfo = await server.fetchLevel(levelId);
    if (!levelInfo.found) {
        console.log(`[ERROR] Failed to fetch level: ${levelId}`);
        return interaction.editReply({
            content: '❌ Could not fetch level'
        });
    }

    const newName = levelInfo.name;
    const newAuthor = levelInfo.author;

    if (match) {
        const [, name, author, noclip, id] = match;

        // rebuild the title instead of substring-replacing: the old name can
        // appear multiple times, and $ sequences in the new name would be
        // interpreted by String.replace
        const newTitle = `${newName} made by ${newAuthor} | Noclip: ${noclip} | ID: ${levelId}`;
        const oldTitle = `${name} made by ${author} | Noclip: ${noclip} | ID: ${id}`;
        let currentMessage = '';
        let channelRenamed = false;

        try {
            await interaction.channel.setName(newTitle);
            channelRenamed = true;
            currentMessage = currentMessage + '✅ Channel name updated';
        } catch (error) {
            console.log(`[ERROR] Failed to update channel name: ${error}`);
            currentMessage = currentMessage + '\n❌ Failed to change channel name';
        }

        try {
            const message = await interaction.channel.fetchStarterMessage();
            const embed = message.embeds[0];

            const newEmbed = Discord.EmbedBuilder.from(embed)
                .setDescription(embed.description.replace(oldTitle, () => newTitle))

            await message.edit({
                embeds: [newEmbed]
            });

            currentMessage = currentMessage + '\n✅ Embed updated';
        } catch (error) {
            console.log(`[ERROR] Failed to update embed: ${error}`);
            currentMessage = currentMessage + '\n❌ Failed to update embed'
        }

        // only touch the db if the channel rename succeeded, otherwise discord
        // and the db would disagree about which macro this thread holds
        if (channelRenamed) {
            try {
                db.change(interaction.channel.id, 'name', newName);
                db.change(interaction.channel.id, 'author', newAuthor);
                db.change(interaction.channel.id, 'levelId', levelId);
                currentMessage = currentMessage + '\n✅ DB updated';
            } catch (error) {
                console.log(`[ERROR] Failed to update db: ${error}`);
                currentMessage = currentMessage + '\n❌ Failed to update db'
            }
        }

        await interaction.editReply({
            content: currentMessage
        });
    } else {
        console.log(`[ERROR] Failed to match channel name: ${interaction.channel.name}, expected input NAME made by AUTHOR | Noclip: NOCLIP | ID: levelId`);
        await interaction.editReply({
            content: '❌ Failed to find matches in the channel name'
        });
    }
}

module.exports.data = new SlashCommand()
    .setName('edit-macro')
    .setDescription('Edit the macro info')
    .addStringOption(option => option
        .setName("id")
        .setDescription("Level id")
        .setRequired(true))