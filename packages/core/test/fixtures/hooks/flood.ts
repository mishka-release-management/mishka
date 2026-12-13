// Writes past the output cap on both streams, after a result that would pass on its own.
console.log(JSON.stringify({ status: 'pass', summary: 'fine' }));
process.stdout.write(' '.repeat(2 * 1024 * 1024));
process.stderr.write('x'.repeat(2 * 1024 * 1024));
