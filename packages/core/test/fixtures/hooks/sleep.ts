// Sleeps for 10 seconds, after saying who it is. With "ignore-sigterm", only SIGKILL stops it.
if (process.argv.includes('ignore-sigterm')) process.on('SIGTERM', () => {});
console.error(JSON.stringify({ pid: process.pid, inputFile: process.env.MISHKA_HOOK_INPUT }));
setTimeout(() => {}, 10_000);
