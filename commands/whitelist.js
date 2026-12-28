const SlashCommand = require('@discordjs/builders').SlashCommandBuilder;
const Discord = require('discord.js');

/**
 * @param {Discord.Client} client 
 * @param {Discord.CommandInteraction} interaction 
 */
module.exports.run = async (interaction, client) => {
    const member = interaction.options.getMember("user");

    // getMember returns null if the user isn't (or is no longer) in this guild
    if (!member) {
        return interaction.reply({
            content: '❌ That user is not a member of this server.',
            flags: Discord.MessageFlags.Ephemeral
        });
    }

    try {
        await member.roles.add(client.config.roles.img);
        await interaction.reply({ content: `<@${member.id}> has been whitelisted` });
    } catch (error) {
        console.log(`[ERROR] Failed to whitelist user: ${error}`);

        if (!interaction.replied) {
            await interaction.reply({
                content: '❌ Failed to whitelist that user.',
                flags: Discord.MessageFlags.Ephemeral
            }).catch(() => {});
        }
    }
}

module.exports.data = new SlashCommand()
    .setName('whitelist')
    .setDescription('Whitelist someone from attachment detection')
    .addUserOption(option => option
        .setName("user")
        .setDescription("User to whitelist")
        .setRequired(true))

module.exports.data.devOnly = true;