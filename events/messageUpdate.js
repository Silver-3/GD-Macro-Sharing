const { checkMessageImages } = require('./messageCreate');

module.exports = {
    name: 'messageUpdate',
    once: false,
    /**
     * discord.js passes (oldMessage, newMessage), and your loader adds client last.
     */
    run: async (...args) => {
        const client = args[args.length - 1];
        let message = args[args.length - 2];

        try {
            // messages the bot hadn't cached come through as partials
            if (message.partial) message = await message.fetch();

            if (!message.guild || !message.author || message.author.bot) return;

            if (message.attachments.size > 0) {
                console.log(`[DEBUG] EDIT ${message.author.tag}: ${message.attachments.size} attachment(s), types: ${[...message.attachments.values()].map(a => a.contentType).join(', ')}`);
            }

            await checkMessageImages(message, client);
        } catch (error) {
            console.log(`[ERROR] messageUpdate scan failed: ${error}`);
        }
    }
}