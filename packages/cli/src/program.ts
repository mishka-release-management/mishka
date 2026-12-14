import { Command, CommanderError } from 'commander';
import { registerAppCreate } from './commands/app-create.js';
import { registerCancel } from './commands/cancel.js';
import { registerClose } from './commands/close.js';
import { registerDoctor } from './commands/doctor.js';
import { registerHookTest } from './commands/hook-test.js';
import { registerInit } from './commands/init.js';
import { registerLog } from './commands/log.js';
import { registerOpen } from './commands/open.js';
import { registerPromote } from './commands/promote.js';
import { registerRefresh } from './commands/refresh.js';
import { registerSandbox } from './commands/sandbox.js';
import { registerStatus } from './commands/status.js';
import { registerSync } from './commands/sync.js';
import { registerValidate } from './commands/validate.js';
import { registerWaive } from './commands/waive.js';
import type { CliContext } from './context.js';
import { runCommand, type ExitCode } from './run-command.js';

/** Runs a command's body through `runCommand` and records its exit code. */
export type Execute = (command: (context: CliContext) => Promise<void>) => Promise<void>;

/** Parses the arguments after `mishka`, runs the command and resolves with the exit code. */
export async function run(argv: string[], context: CliContext): Promise<number> {
  let exitCode: ExitCode = 0;
  const execute: Execute = async (command) => {
    exitCode = await runCommand(context, command);
  };

  const program = new Command('mishka')
    .description('Release orchestration for repositories that ship together.')
    // Both are inherited by subcommands, so they come before any is registered.
    .exitOverride()
    .configureOutput({
      writeOut: (text) => context.output.note(text.trimEnd()),
      writeErr: (text) => context.output.fail(text.trimEnd()),
    });

  // One line per command.
  registerInit(program, execute);
  registerValidate(program, execute);
  registerDoctor(program, execute);
  registerHookTest(program, execute);
  registerAppCreate(program, execute);
  registerOpen(program, execute);
  registerStatus(program, execute);
  registerLog(program, execute);
  registerRefresh(program, execute);
  registerPromote(program, execute);
  registerWaive(program, execute);
  registerSync(program, execute);
  registerClose(program, execute);
  registerCancel(program, execute);
  registerSandbox(program, execute);

  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (error) {
    // Help and usage errors: commander has printed them already.
    if (error instanceof CommanderError) return error.exitCode;
    throw error;
  }
  return exitCode;
}
