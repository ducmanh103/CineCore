import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const rootDir = resolve(import.meta.dirname, '..');
const prismaCli = resolve(rootDir, 'node_modules/prisma/build/index.js');
const schemaPath = resolve(rootDir, 'backend/prisma/schema.prisma');

if (!existsSync(prismaCli) || !existsSync(schemaPath)) {
  process.exit(0);
}

console.log('⚙️  [postinstall] Generating Prisma Client...');
const result = spawnSync(process.execPath, [prismaCli, 'generate', `--schema=${schemaPath}`], {
  cwd: rootDir,
  stdio: 'inherit',
});

if (result.status !== 0) {
  console.warn('⚠️  [postinstall] Prisma generate failed cleanly skipped; run "npm run prisma:generate" manually if needed.');
}
