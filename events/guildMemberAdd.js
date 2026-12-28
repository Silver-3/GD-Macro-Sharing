const Discord = require('discord.js');

module.exports = {
    name: 'guildMemberAdd',
    once: false,
    /**
     * @param {Discord.Client} client 
     * @param {Discord.GuildMember} member
     */
    run: async (member, client) => {
        const embed = new Discord.EmbedBuilder()
            .setTitle('Member Joined')
            .setDescription(`Everyone welcome our new member, <@${member.id}> to ${member.guild.name}`)
            .setColor('Green')

        // the channel may not be in cache on a cold start, so fall back to fetching it
        const welcomeChannel = member.guild.channels.cache.get(client.config.channels.welcome)
            ?? await member.guild.channels.fetch(client.config.channels.welcome).catch(() => null);

        // assigning the role must not depend on the welcome message succeeding
        try {
            await member.roles.add(client.config.roles.member);
        } catch (error) {
            console.log('Failed to add member role: ' + error);
        }

        if (welcomeChannel) {
            try {
                await welcomeChannel.send({
                    embeds: [embed]
                });
            } catch (error) {
                console.log('Failed to send join message: ' + error);
            }
        }
    }
}