const { Message } = require('discord.js');
const { checkMessageImages, debugMessage } = require('./messageCreate');

module.exports = {
    name: 'messageUpdate',
    once: false,
    run: async (...args) => {
        // take the newest Message passed in, however the loader orders its arguments
        let message = args.filter(a => a instanceof Message).pop();
        if (!message) return console.log('[DEBUG] messageUpdate got no message object');
        if (!message.guildId) return; // ignore DMs
        const client = message.client;

        try {
            // messages the bot hadn't cached come through as partials
            if (message.partial) message = await message.fetch();

            if (!message.guild || !message.author || message.author.bot) return;

            debugMessage(message, 'EDIT', client);

            await checkMessageImages(message, client);
        } catch (error) {
            console.log(`[ERROR] messageUpdate scan failed: ${error}`);
        }
    }
}