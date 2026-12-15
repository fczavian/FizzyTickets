import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { logger } from '../utils/logger.js';

const configPath = path.resolve(process.cwd(), 'config.yml');

let rawConfig = {};

try {
  if (fs.existsSync(configPath)) {
    const fileContents = fs.readFileSync(configPath, 'utf8');
    rawConfig = YAML.parse(fileContents) || {};
  } else {
    logger.warn('config.yml not found. Falling back to environment variables.');
  }
} catch {
  logger.error('Failed to parse config.yml. Check indentation and quoting.');
  process.exit(1);
}

export function normalizeAiBaseUrl(rawUrl) {
  let url = String(rawUrl || 'http://localhost:3000/v1').trim();
  if (!url) url = 'http://localhost:3000/v1';
  url = url.replace('://0.0.0.0', '://127.0.0.1').replace(/\/+$/, '');
  if (!url.endsWith('/v1')) {
    url = `${url}/v1`;
  }
  return url;
}

export const config = {
  bot: {
    token: process.env.DISCORD_TOKEN || rawConfig.bot?.token || '',
    clientId:
      process.env.CLIENT_ID ||
      (rawConfig.bot?.clientId === 'YOUR_CLIENT_ID' ? '' : rawConfig.bot?.clientId) ||
      '',
    mongoUri: process.env.MONGODB_URI || rawConfig.bot?.mongoUri || 'mongodb://127.0.0.1:27017/fizzytickets',
    embedColor: rawConfig.bot?.embedColor || '#5865F2',
    devGuildId: process.env.DEV_GUILD_ID || rawConfig.bot?.devGuildId || ''
  },
  ai: {
    baseUrl: normalizeAiBaseUrl(
      process.env.FIZZYAI_BASE_URL || rawConfig.ai?.baseUrl || 'http://localhost:3000/v1'
    ),
    apiKey: process.env.FIZZYAI_API_KEY || rawConfig.ai?.apiKey || '',
    model: process.env.FIZZYAI_MODEL || rawConfig.ai?.model || 'fizzy-ai'
  },
  labels: rawConfig.labels || {},
  emojis: rawConfig.emojis || {},
  closureReasons: rawConfig.closureReasons || [],
  welcome: rawConfig.welcome || '',
  features: {
    audit: { enabled: rawConfig.features?.audit?.enabled === true },
    claiming: {
      enabled: rawConfig.features?.claiming?.enabled ?? true,
      allowStaffUnclaim: rawConfig.features?.claiming?.allowStaffUnclaim ?? true,
      restrictToClaimerOnly: rawConfig.features?.claiming?.restrictToClaimerOnly ?? false
    },
    perCategoryRoles: {
      enabled: rawConfig.features?.perCategoryRoles?.enabled ?? true
    },
    priority: {
      enabled: rawConfig.features?.priority?.enabled ?? true,
      defaultPriority: rawConfig.features?.priority?.defaultPriority || 'MEDIUM'
    },
    modals: {
      enabled: rawConfig.features?.modals?.enabled ?? true,
      requireSubject: rawConfig.features?.modals?.requireSubject ?? true,
      requireDescription: rawConfig.features?.modals?.requireDescription ?? true
    },
    transcripts: {
      filename: rawConfig.features?.transcripts?.filename ?? 'transcript-{channel}.html',
      maxBytes: rawConfig.features?.transcripts?.maxBytes ?? 8388608,
      saveImages: rawConfig.features?.transcripts?.saveImages ?? false,
      enabled: rawConfig.features?.transcripts?.enabled ?? true,
      saveToLogChannel: rawConfig.features?.transcripts?.saveToLogChannel ?? true,
      dmToUser: rawConfig.features?.transcripts?.dmToUser ?? true
    },
    ratings: {
      enabled: rawConfig.features?.ratings?.enabled === true,
      hours: rawConfig.features?.ratings?.hours ?? 48
    },
    unclaimed: {
      enabled: rawConfig.features?.unclaimed?.enabled === true,
      minutes: rawConfig.features?.unclaimed?.minutes ?? 15
    },
    reminders: {
      enabled: rawConfig.features?.reminders?.enabled === true,
      minutes: rawConfig.features?.reminders?.minutes ?? 30
    },
    sla: {
      enabled: rawConfig.features?.sla?.enabled === true,
      minutes: { LOW: 60, MEDIUM: 30, HIGH: 15, URGENT: 5, ...rawConfig.features?.sla?.minutes }
    },
    inactivity: {
      enabled: rawConfig.features?.inactivity?.enabled ?? true,
      checkIntervalMinutes: rawConfig.features?.inactivity?.checkIntervalMinutes || 10,
      warningHours: rawConfig.features?.inactivity?.warningHours || 24,
      autoCloseHours: rawConfig.features?.inactivity?.autoCloseHours || 48
    },
    memberManagement: {
      enabled: rawConfig.features?.memberManagement?.enabled ?? true
    },
    reopen: {
      enabled: rawConfig.features?.reopen?.enabled ?? true,
      reopenWindowMinutes: rawConfig.features?.reopen?.reopenWindowMinutes || 60
    },
    ticketLimits: {
      enabled: rawConfig.features?.ticketLimits?.enabled ?? true,
      maxOpenTicketsPerUser: rawConfig.features?.ticketLimits?.maxOpenTicketsPerUser || 3
    },
    blacklist: {
      enabled: rawConfig.features?.blacklist?.enabled ?? true
    },
    cooldowns: {
      enabled: rawConfig.features?.cooldowns?.enabled ?? true,
      defaultCooldownSeconds: rawConfig.features?.cooldowns?.defaultCooldownSeconds ?? 15
    },
    snippets: {
      enabled: rawConfig.features?.snippets?.enabled ?? true,
      maxPerGuild: rawConfig.features?.snippets?.maxPerGuild ?? 50
    },
    transfer: {
      enabled: rawConfig.features?.transfer?.enabled ?? true,
      allowUnclaimedTransfer: rawConfig.features?.transfer?.allowUnclaimedTransfer ?? true,
      allowAnyStaffTransfer: rawConfig.features?.transfer?.allowAnyStaffTransfer ?? false
    },
    categoryMove: {
      enabled: rawConfig.features?.categoryMove?.enabled ?? true,
      renameChannelOnMove: rawConfig.features?.categoryMove?.renameChannelOnMove ?? false,
      pingNewCategoryRoles: rawConfig.features?.categoryMove?.pingNewCategoryRoles ?? true
    },
    closeRequest: {
      enabled: rawConfig.features?.closeRequest?.enabled ?? true,
      autoCloseHours: rawConfig.features?.closeRequest?.autoCloseHours ?? 24,
      allowStaffCancel: rawConfig.features?.closeRequest?.allowStaffCancel ?? true
    },
    memberLeaveHandling: {
      enabled: rawConfig.features?.memberLeaveHandling?.enabled ?? true,
      notifyOnCreatorLeave: rawConfig.features?.memberLeaveHandling?.notifyOnCreatorLeave ?? true,
      unclaimOnStaffLeave: rawConfig.features?.memberLeaveHandling?.unclaimOnStaffLeave ?? true,
      cleanupAddedUserOnLeave: rawConfig.features?.memberLeaveHandling?.cleanupAddedUserOnLeave ?? true
    },
    ai: {
      enabled: rawConfig.features?.ai?.enabled ?? true,
      allowImages: rawConfig.features?.ai?.allowImages === true,
      dailyLimit: rawConfig.features?.ai?.dailyLimit ?? 100,
      allowTextFiles: rawConfig.features?.ai?.allowTextFiles === true,
      timeoutMs: rawConfig.features?.ai?.timeoutMs ?? 25000,
      maxIntakeTurns: rawConfig.features?.ai?.maxIntakeTurns ?? 8,
      maxHistoryMessages: rawConfig.features?.ai?.maxHistoryMessages ?? 16,
      debounceMs: rawConfig.features?.ai?.debounceMs ?? 1200,
      maxImageAttachments: rawConfig.features?.ai?.maxImageAttachments ?? 3,
      maxImageBytes: rawConfig.features?.ai?.maxImageBytes ?? 5 * 1024 * 1024,
      maxTextAttachmentBytes: rawConfig.features?.ai?.maxTextAttachmentBytes ?? 50 * 1024
    }
  }
};

export function validate(settings) {
  for (const value of Object.values(settings.labels)) {
    if (typeof value !== 'string' || !value.trim() || value.length > 80) throw Error('Invalid labels entry');
  }
  for (const value of Object.values(settings.emojis)) {
    if (typeof value !== 'string' || !value.trim() || value.length > 80) throw Error('Invalid emojis entry');
  }
  if (
    !Array.isArray(settings.closureReasons) ||
    settings.closureReasons.some((r) => typeof r !== 'string' || !r.trim() || r.length > 100)
  )
    throw Error('Invalid closureReasons');
  if (typeof settings.welcome !== 'string' || settings.welcome.length > 140)
    throw Error('Invalid welcome message');
  const { bot, features } = settings;
  if (!/^#[a-f0-9]{6}$/i.test(bot.embedColor)) throw Error('Invalid bot.embedColor');
  if (!/^mongodb(\+srv)?:\/\//.test(bot.mongoUri)) throw Error('Invalid MongoDB URI');
  for (const [name, options] of Object.entries(features)) {
    if (typeof options.enabled !== 'boolean') throw Error('Invalid enabled flag for ' + name);
    for (const [key, value] of Object.entries(options)) {
      if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0))
        throw Error('Invalid ' + name + '.' + key);
    }
  }
  if (features.cooldowns.defaultCooldownSeconds > 3600) throw Error('Cooldown exceeds one hour');
  if (features.inactivity.enabled && features.inactivity.warningHours >= features.inactivity.autoCloseHours)
    throw Error('Inactivity warning must precede closure');
  if (
    !Number.isInteger(features.ai.dailyLimit) ||
    !Number.isInteger(features.ai.timeoutMs) ||
    features.ai.timeoutMs < 1 ||
    features.ai.maxHistoryMessages > 95
  )
    throw Error('Invalid AI limits');
  if (Object.values(features.sla.minutes).some((n) => !Number.isSafeInteger(n) || n < 1))
    throw Error('Invalid SLA minutes');
}
validate(config);
