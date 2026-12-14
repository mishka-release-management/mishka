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

/** The flag's value, else the answer to a question, else a failure that names the flag. */
export async function ask(
  prompter: Prompter | undefined,
  value: string | undefined,
  flag: string,
  question: Parameters<Prompter['text']>[0],
): Promise<string> {
  if (value !== undefined) {
    const problem = question.validate?.(value);
    if (problem) throw new UsageError(`Invalid ${flag} "${value}": ${problem}`);
    return value;
  }
  if (prompter) return prompter.text(question);
  if (question.defaultValue !== undefined) return question.defaultValue;
  throw new UsageError(`Missing ${flag}: it is required when there is no terminal to ask in.`);
}
