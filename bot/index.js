require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const { Client, Collection, GatewayIntentBits } = require('discord.js');
const analysisService = require('./services/analysisService');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

client.commands = new Collection();
const commandsPath = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = require(path.join(commandsPath, file));
  client.commands.set(command.data.name, command);
}

const eventsPath = path.join(__dirname, 'events');
for (const file of fs.readdirSync(eventsPath).filter((f) => f.endsWith('.js'))) {
  const event = require(path.join(eventsPath, file));
  client.on(event.name, (...args) => event.execute(...args));
}

analysisService.setClient(client);

// AI 추론 오류 등으로 봇 전체가 종료되지 않도록 한다.
process.on('unhandledRejection', (err) => console.error('[fatal] unhandledRejection:', err));
process.on('uncaughtException', (err) => console.error('[fatal] uncaughtException:', err));

if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN missing. Copy .env.example to .env and fill it.');
  process.exit(1);
}

client.login(process.env.DISCORD_TOKEN);
