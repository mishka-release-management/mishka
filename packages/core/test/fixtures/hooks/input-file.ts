// Reads the input file, and reports it beside what came on stdin.
import { readFileSync } from 'node:fs';

const path = process.env.MISHKA_HOOK_INPUT ?? '';
const details = JSON.stringify({
  path,
  file: readFileSync(path, 'utf8'),
  stdin: readFileSync(0, 'utf8'),
});
console.log(JSON.stringify({ status: 'pass', summary: 'read the input file', details }));
