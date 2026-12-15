import { Client, GatewayIntentBits, Partials, Collection } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from './config/config.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { stopInactivityMonitor } from './services/inactivityService.js';
import { logger } from './utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Discord Client
const client = new Client({
  allowedMentions: { parse: [], repliedUser: false },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent
  ],
  partials: [
    Partials.Channel,
    Partials.Message,
    Partials.User,
    Partials.GuildMember
  ]
});

client.commands = new Collection();

async function loadCommands(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await loadCommands(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const fileUrl = pathToFileURL(fullPath).href;
      const commandModule = await import(fileUrl);
      const command = commandModule.default || commandModule;
      if (command && command.data && command.execute) {
        if (client.commands.has(command.data.name)) throw Error('Duplicate command ' + command.data.name);
        command.data.toJSON();
        client.commands.set(command.data.name, command);
        logger.debug(`Loaded command: /${command.data.name}`);
      } else {
        throw Error('Invalid command module ' + entry.name);
      }
    }
  }
}

async function loadEvents(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await loadEvents(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const fileUrl = pathToFileURL(fullPath).href;
      const eventModule = await import(fileUrl);
      const event = eventModule.default || eventModule;
      if (event && event.name && event.execute) {
        if (event.once) {
          client.once(event.name, (...args) => event.execute(...args));
        } else {
          client.on(event.name, (...args) => event.execute(...args));
        }
        logger.debug(`Registered event: ${event.name}`);
      }
    }
  }
}

async function bootstrap() {
  logger.info('=============================================');
  logger.info('  FizzyTickets | Powered by FizzyStudio');
  logger.info('=============================================');
  logger.info('Starting FizzyTickets bot...');

  // Connect to Database
  await connectDatabase();

  // Load Commands
  const commandsPath = path.join(__dirname, 'commands');
  if (fs.existsSync(commandsPath)) {
    await loadCommands(commandsPath);
    logger.info(`Loaded ${client.commands.size} application commands.`);
  }

  // Load Events
  const eventsPath = path.join(__dirname, 'events');
  if (fs.existsSync(eventsPath)) {
    await loadEvents(eventsPath);
  }

  // Validate Token
  if (!config.bot.token || config.bot.token === 'YOUR_DISCORD_BOT_TOKEN') {
    logger.warn('No valid DISCORD_TOKEN found in config.yml. Please add your token to start the bot.');
    return shutdown('missing token', 1);
  }

  // Log into Discord
  try {
    await client.login(config.bot.token);
  } catch (error) {
    throw new Error("Discord login failed", { cause: error });
  }
}

// Graceful Shutdown Handlers
let stopping = false;
async function shutdown(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 15000).unref();
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  stopInactivityMonitor();
  await client.destroy();
  await disconnectDatabase();
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  shutdown('fatal error', 1);
});

// Boot the application
bootstrap().catch(error => {
  logger.error('Startup failed', error);
  shutdown('startup failure', 1);
});
