import { backmergePrecheck } from './backmerge.js';
import type { BuiltinPrecheck } from './check.js';
import { commitsPrecheck } from './commits.js';
import { envKeysPrecheck } from './env-keys.js';
import { migrationsPrecheck } from './migrations.js';

/** The built-in checks, in the order they run and are listed. */
export const BUILTIN_PRECHECKS: readonly BuiltinPrecheck[] = [
  commitsPrecheck,
  backmergePrecheck,
  migrationsPrecheck,
  envKeysPrecheck,
];
