// Passes, and echoes what it read on stdin to stderr so a test can check it.
import { readFileSync } from 'node:fs';

process.stderr.write(readFileSync(0, 'utf8'));
console.log(JSON.stringify({ status: 'pass', summary: '3 flags defined' }));
