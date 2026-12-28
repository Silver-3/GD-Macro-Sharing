const Discord = require('discord.js');

module.exports = {
    name: 'guildMemberRemove',
    once: false,
    /**
     * @param {Discord.Client} client 
     * @param {Discord.GuildMember} member
     */
    run: async (member, client) => {
        // the channel may not be in cache on a cold start, so fall back to fetching it
        const welcomeChannel = member.guild.channels.cache.get(client.config.channels.welcome)
            ?? await member.guild.channels.fetch(client.config.channels.welcome).catch(() => null);

        const embed = new Discord.EmbedBuilder()
            .setTitle('Member Left')
            .setDescription(`<@${member.id}> left ${member.guild.name}`)
            .setColor('Red')

        if (welcomeChannel) {
            try {
                await welcomeChannel.send({
                    embeds: [embed]
                });
            } catch (error) {
                console.log('Failed to send leave message: ' + error);
            }
        }
    }
}