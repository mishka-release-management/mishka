---
'@mishka-release/app': minor
---

The App now reconciles open releases at startup and then every `MISHKA_RECONCILE_MINUTES` (60 by default), so that a missed webhook is made good: each is refreshed and its deploy runs are synced, as the bot, in the same per-release order as the webhooks. A current record gets no writes, and a release whose refresh fails is still synced. At most `MISHKA_RECONCILE_CONCURRENCY` releases (4 by default) are reconciled at once. The App does not start when `MISHKA_RECONCILE_MINUTES` is not a whole number from 1 to 35791, or `MISHKA_RECONCILE_CONCURRENCY` not a whole number of at least 1.
