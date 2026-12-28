const Discord = require('discord.js');

// run a button/modal handler and reply with a generic error if it throws, so a
// failure never becomes an unhandled rejection or leaves the interaction silent
async function handleSafely(handler, interaction, client) {
    try {
        await handler(interaction, client);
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

        if (interaction.isButton()) return handleSafely(require('../handlers/button.js'), interaction, client);
        if (interaction.isModalSubmit()) return handleSafely(require('../handlers/modal.js'), interaction, client);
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