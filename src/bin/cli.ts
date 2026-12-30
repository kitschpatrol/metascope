#!/usr/bin/env node

import { enableCompileCache } from 'node:module'

// Node compiles static imports before this module runs. Load the command
// dynamically so its code comes from the cache after the first run.
enableCompileCache()

const { run } = await import('./command')
await run()
