const Discord = require('discord.js');

module.exports = {
    name: 'interactionCreate',
    once: false,
    /**
     * @param {Discord.Client} client 
     * @param {Discord.Interaction} interaction
     */
    run: async (interaction, client) => {
        if (interaction.isAutocomplete()) {
            const command = client.commands.get(interaction.commandName);
            if (!command) return;

            try {
                await command.autocomplete(interaction, client);
            } catch (error) {
                console.log(error);
            }
        }

        if (interaction.isButton()) return require('../handlers/button.js')(interaction, client);
        if (interaction.isModalSubmit()) return require('../handlers/modal.js')(interaction, client);
        if (!interaction.isCommand()) return;

        const commandName = interaction.commandName;

        const command = client.commands.get(commandName);
        if (!command) return;
        if (command.data.devOnly == true && interaction.user.id !== client.config.devId) return interaction.reply({ content: '❌ You can not use this command', flags: Discord.MessageFlags.Ephemeral });

        try {
            await command.run(interaction, client);
        } catch (error) {
            console.log(error);

            if (!interaction.deferred && !interaction.replied) {
                await interaction.reply({
                    content: '❌ Something went wrong',
                    flags: Discord.MessageFlags.Ephemeral
                }).catch(() => {});
            }
        }
    }
}