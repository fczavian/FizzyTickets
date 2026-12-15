import chalk from 'chalk';

export function safe(value) {
  return String(value?.stack || value)
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[database]')
    .replace(/(?:Bot|Bearer)\s+\S+|fz_live_[\w-]+|[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}/gi, '[credential]');
}

function getTimestamp() {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

export const logger = {
  info(message, ...args) {
    console.log(
      chalk.gray(`[${getTimestamp()}]`),
      chalk.blue.bold('[INFO]'),
      safe(message),
      ...args.map(safe)
    );
  },

  success(message, ...args) {
    console.log(
      chalk.gray(`[${getTimestamp()}]`),
      chalk.green.bold('[SUCCESS]'),
      safe(message),
      ...args.map(safe)
    );
  },

  warn(message, ...args) {
    console.warn(
      chalk.gray(`[${getTimestamp()}]`),
      chalk.yellow.bold('[WARN]'),
      safe(message),
      ...args.map(safe)
    );
  },

  error(message, error) {
    console.error(
      chalk.gray(`[${getTimestamp()}]`),
      chalk.red.bold('[ERROR]'),
      safe(message)
    );
    if (error) console.error(chalk.red(safe(error)));
  },

  debug(message, ...args) {
    if (process.env.DEBUG === 'true') {
      console.log(
        chalk.gray(`[${getTimestamp()}]`),
        chalk.magenta.bold('[DEBUG]'),
        safe(message),
        ...args.map(safe)
      );
    }
  }
};
