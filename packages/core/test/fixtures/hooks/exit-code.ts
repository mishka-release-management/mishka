// A valid passing result, then a failing exit code.
console.error('flag service unreachable');
console.log(JSON.stringify({ status: 'pass', summary: '3 flags defined' }));
process.exitCode = 3;
