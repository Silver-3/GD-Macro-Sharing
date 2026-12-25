const Discord = require('discord.js');
const util = require('util');
const fs = require('fs');

/**
 * @param {Discord.Interaction} interaction
 * @param {Discord.Client} client
 */

module.exports = async (interaction, client) => {
    if (interaction.customId === 'modal_eval') {
        const codeInput = interaction.fields.getTextInputValue('code_modal_eval');
        const name = interaction.user.globalName || interaction.user.username;

        // embed fields are capped at 1024 chars, show a truncated copy of longer code
        const codeDisplay = codeInput.length > 1000 ? codeInput.slice(0, 1000) + '...' : codeInput;

        const deleteButton = new Discord.ButtonBuilder()
            .setCustomId('delete_eval')
            .setLabel('Delete')
            .setStyle(Discord.ButtonStyle.Danger)

        const deleteActionRow = new Discord.ActionRowBuilder()
            .addComponents(deleteButton)

        try {
            let output = await util.inspect((await eval(codeInput)));

            for (const secret of [client.config.token, client.config.clientSecret, client.config.sessionSecret]) {
                if (secret && output.includes(secret)) output = output.split(secret).join('[REDACTED]');
            }

            if (output.length > 1024) {
                const embed = new Discord.EmbedBuilder()
                    .setTitle('Evaluation')
                    .setColor('Blurple')
                    .addFields(
                        [{
                                name: 'Code',
                                value: "```js\n" + codeDisplay + "```"
                            },
                            {
                                name: 'Output',
                                value: "```sh\n" + "Output is over embed character limit. Adding output as an attachment." + "```"
                            }
                        ])
                    .setAuthor({
                        name: name,
                        iconURL: interaction.user.displayAvatarURL()
                    })
                    .setFooter({
                        text: interaction.guild.name,
                        iconURL: interaction.guild.iconURL()
                    })


                // unique filename so concurrent evals don't overwrite each other
                const outputFile = `./output-${interaction.id}.sh`;
                fs.writeFileSync(outputFile, output);

                await interaction.reply({
                    components: [deleteActionRow],
                    embeds: [embed],
                    files: [{
                        attachment: outputFile,
                        name: 'output.sh'
                    }]
                });

                setTimeout(() => {
                    try {
                        fs.unlinkSync(outputFile);
                    } catch (error) {
                        console.log(error);
                    }
                }, 1000);
            } else {
                const embed = new Discord.EmbedBuilder()
                    .setTitle('Evaluation')
                    .setColor('Blurple')
                    .addFields(
                        [{
                                name: 'Code',
                                value: "```js\n" + codeDisplay + "```"
                            },
                            {
                                name: 'Output',
                                value: "```sh\n" + output + "```"
                            }
                        ])
                    .setAuthor({
                        name: name,
                        iconURL: interaction.user.displayAvatarURL()
                    })
                    .setFooter({
                        text: interaction.guild.name,
                        iconURL: interaction.guild.iconURL()
                    })

                await interaction.reply({
                    components: [deleteActionRow],
                    embeds: [embed]
                });
            }
        } catch (error) {
            if (error == "Error: Received one or more errors") return;

            const embed = new Discord.EmbedBuilder()
                .addFields({
                    name: 'Code',
                    value: "```js\n" + codeDisplay + "```"
                }, {
                    name: 'Error',
                    value: "```sh\n" + error + "```"
                })
                .setColor('Blurple')
                .setAuthor({
                    name: name,
                    iconURL: interaction.user.displayAvatarURL({
                        dynamic: true
                    })
                })
                .setFooter({
                    text: interaction.guild.name,
                    iconURL: interaction.guild.iconURL()
                })

            await interaction.reply({
                embeds: [embed],
                components: [deleteActionRow],
            });
        }
    }
}