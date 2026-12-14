---
'@mishka-release/app': minor
---

Add the App's webhook server, `mishka-app`. It serves `POST /webhooks` and `GET /healthz`, rejects payloads without a valid `X-Hub-Signature-256`, ignores duplicate deliveries, and runs the handlers for one release one at a time.
