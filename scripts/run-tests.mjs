import { readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const rootDir = resolve(import.meta.dirname, '..');
const backendDir = resolve(rootDir, 'backend');
const testOutDir = resolve(backendDir, '.test-dist');
const testsCompiledDir = resolve(testOutDir, 'src/modules/bookings/__tests__');
const useWinShell = process.platform === 'win32';
const npxBin = useWinShell ? 'npx.cmd' : 'npx';

function cleanup() {
  try {
    rmSync(testOutDir, { recursive: true, force: true });
  } catch {}
}

cleanup();

try {
  console.log('🔨 Compiling backend TypeScript for tests...');
  const tscRes = spawnSync(
    npxBin,
    ['--workspace=backend', 'tsc', '-p', 'tsconfig.json', '--outDir', '.test-dist'],
    {
      cwd: rootDir,
      stdio: 'inherit',
      shell: useWinShell,
    },
  );
  if (tscRes.status !== 0) {
    process.exit(tscRes.status || 1);
  }

  const testFiles = readdirSync(testsCompiledDir)
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => resolve(testsCompiledDir, f));

  if (testFiles.length === 0) {
    console.error('❌ No compiled *.test.js files found.');
    process.exit(1);
  }

  console.log(`🧪 Running ${testFiles.length} test suites...`);
  const nodeTestRes = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  process.exit(nodeTestRes.status ?? 1);
} finally {
  cleanup();
}
