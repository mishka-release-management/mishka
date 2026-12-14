// Passes, but leaves a process outside its process group that keeps the output pipes open.
import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['sleep.ts'], { detached: true, stdio: 'inherit' });
child.unref();
// Said here too, so the test can clean up even if the child has not started yet.
console.error(JSON.stringify({ pid: child.pid }));
console.log(JSON.stringify({ status: 'pass', summary: '3 flags defined' }));
