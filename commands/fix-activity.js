const SlashCommand = require('@discordjs/builders').SlashCommandBuilder;
const Discord = require('discord.js');

/**
 * @param {Discord.Client} client 
 * @param {Discord.CommandInteraction} interaction 
 */
module.exports.run = async (interaction, client) => {
    const guild = client.guilds.cache.get(client.config.serverId) ?? await client.guilds.fetch(client.config.serverId).catch(() => null);

    client.user.setActivity(`Watching over ${guild?.name ?? 'the server'}`, {
        type: Discord.ActivityType.Watching
    });

    interaction.reply({ 
        content: '✅ Activity fixed',
        flags: Discord.MessageFlags.Ephemeral
    });
}

module.exports.data = new SlashCommand()
    .setName('fix-activity')
    .setDescription('Fix bot activity')

module.exports.data.devOnly = true;