/**
 * logger.js
 * -----------------------------------------------------------------------
 * Small shared logging helper: every line is timestamped and colorized
 * with chalk so it's easy to scan a running console.
 * -----------------------------------------------------------------------
 */

import chalk from 'chalk';

function timestamp() {
  return new Date().toISOString().replace('T', ' ').replace('Z', '');
}

export const log = {
  info: (msg) => console.log(chalk.cyan(`[${timestamp()}] [INFO] `) + msg),
  success: (msg) => console.log(chalk.green(`[${timestamp()}] [OK]   `) + msg),
  warn: (msg) => console.log(chalk.yellow(`[${timestamp()}] [WARN] `) + msg),
  error: (msg) => console.log(chalk.red(`[${timestamp()}] [ERROR] `) + msg),
  debug: (msg) => {
    if (process.env.DEBUG) {
      console.log(chalk.gray(`[${timestamp()}] [DEBUG] `) + msg);
    }
  }
};

export default log;
