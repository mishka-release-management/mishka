#!/usr/bin/env node
import { createContext } from './context.js';
import { run } from './program.js';

process.exitCode = await run(process.argv.slice(2), createContext());
