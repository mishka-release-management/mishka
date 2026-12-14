---
'@mishka/app': minor
---

The App now reconciles open releases at startup and then every `MISHKA_RECONCILE_MINUTES` (60 by default), so that a missed webhook is made good: each is refreshed and its deploy runs are synced, as the bot, in the same per-release order as the webhooks. A current record gets no writes. A value of `MISHKA_RECONCILE_MINUTES` that is not a whole number from 1 to 35791 stops the App at startup.
