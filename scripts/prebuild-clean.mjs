import { lstatSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Check each path component before reading inside it. A link or junction
// at either level must be removed, never used as the build cache.
const keepCache = process.env.INRCY_KEEP_NEXT_CACHE === '1'
  && lstatSync('.next', { throwIfNoEntry: false })?.isDirectory()
  && lstatSync('.next/cache', { throwIfNoEntry: false })?.isDirectory();
const targets = keepCache
  ? readdirSync('.next').filter(name => name !== 'cache').map(name => join('.next', name))
  : ['.next'];
targets.push('tsconfig.tsbuildinfo');

for (const target of targets) {
  const absolutePath = resolve(process.cwd(), target);
  const entry = lstatSync(absolutePath, { throwIfNoEntry: false });
  if (!entry) continue;

  if (entry.isSymbolicLink()) unlinkSync(absolutePath);
  else rmSync(absolutePath, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 250,
  });

  console.log(`[prebuild-clean] removed ${target}`);
}
