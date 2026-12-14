---
'@mishka-release/core': minor
---

Add `sampleHookInput` and `parseHookInput`, and let `runHook` send exact input bytes (`inputText`) and be stopped with an `AbortSignal` (`signal`). An outcome now has `noResult` when the hook gave no valid result.
