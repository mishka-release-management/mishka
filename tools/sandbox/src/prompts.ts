import { createInterface } from 'node:readline/promises';

/** The one question the command asks. Tests answer it without a terminal. */
export interface Prompter {
  confirm(message: string): Promise<boolean>;
}

/** Asks on the terminal; anything but y or yes is a no. */
export const terminalPrompter: Prompter = {
  async confirm(message) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await rl.question(`${message} [y/N] `);
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  },
};
