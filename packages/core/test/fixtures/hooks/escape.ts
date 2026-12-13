// Leaves a process outside the hook's process group that keeps the output pipes open.
import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['sleep.ts'], { detached: true, stdio: 'inherit' });
child.unref();
