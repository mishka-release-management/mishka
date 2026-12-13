import * as clack from '@clack/prompts';
import { UsageError } from './errors.js';

export interface TextQuestion {
  message: string;
  /** Returned when the answer is left empty. */
  defaultValue?: string;
  /** Returns what is wrong with an answer, or undefined to accept it. */
  validate?: (answer: string) => string | undefined;
}

/** The questions commands ask. Tests answer them without a terminal. */
export interface Prompter {
  text(question: TextQuestion): Promise<string>;
  confirm(message: string): Promise<boolean>;
}

function answered<T>(answer: T | symbol): T {
  if (clack.isCancel(answer)) throw new UsageError('Cancelled.');
  return answer as T;
}

export const terminalPrompter: Prompter = {
  async text({ message, defaultValue, validate }) {
    const answer = await clack.text({
      message,
      ...(defaultValue ? { defaultValue, placeholder: defaultValue } : {}),
      validate: (value) => {
        const typed = value?.trim() ?? '';
        if (!typed && defaultValue !== undefined) return undefined;
        return validate?.(typed);
      },
    });
    return String(answered(answer) ?? '').trim() || (defaultValue ?? '');
  },
  async confirm(message) {
    return answered<boolean>(await clack.confirm({ message, initialValue: false }));
  },
};
