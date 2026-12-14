---
'@mishka-release/app': minor
---

Add a container image, a clean stop on SIGTERM and SIGINT that finishes accepted work (`MISHKA_SHUTDOWN_SECONDS`), and a limit on the requests one address may have in flight (`MISHKA_MAX_CLIENT_REQUESTS`).
