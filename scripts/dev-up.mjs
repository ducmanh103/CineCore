import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

const rootDir = resolve(import.meta.dirname, '..');
const envPath = resolve(rootDir, '.env');
const envExamplePath = resolve(rootDir, '.env.example');
const prismaCli = resolve(rootDir, 'node_modules/prisma/build/index.js');
const schemaPath = resolve(rootDir, 'backend/prisma/schema.prisma');

const args = new Set(process.argv.slice(2));
const dbOnly = args.has('--db-only');
const noDocker = args.has('--no-docker');
const useWinShell = process.platform === 'win32';
const npmBin = useWinShell ? 'npm.cmd' : 'npm';

function parseEnvFile(filePath) {
  const vars = {};
  if (!existsSync(filePath)) return vars;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function parsePgHostPort(envVars) {
  const dbUrl = envVars.DATABASE_URL || '';
  try {
    const parsed = new URL(dbUrl);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port || envVars.POSTGRES_PORT || 5433),
    };
  } catch {
    return {
      host: '127.0.0.1',
      port: Number(envVars.POSTGRES_PORT || 5433),
    };
  }
}

function probeTcpPort(host, port, timeoutMs = 1500) {
  return new Promise((resolveProbe) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolveProbe(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function waitForPostgres(host, port, maxWaitMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const ok = await probeTcpPort(host, port);
    if (ok) {
      // Give PostgreSQL ~1s after port bind to complete recovery/init
      await new Promise((r) => setTimeout(r, 1000));
      return true;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

function runSyncOrFail(cmd, cmdArgs, env, label) {
  console.log(`\n👉 ${label}...`);
  const res = spawnSync(cmd, cmdArgs, {
    cwd: rootDir,
    env,
    stdio: 'inherit',
    shell: cmd !== process.execPath && useWinShell,
  });
  if (res.status !== 0) {
    console.error(`❌ Thất bại tại bước: ${label}`);
    process.exit(res.status || 1);
  }
}

async function main() {
  // 1. Ensure .env exists (never overwrite existing .env)
  if (!existsSync(envPath)) {
    if (!existsSync(envExamplePath)) {
      console.error('❌ Không tìm thấy .env hoặc .env.example.');
      process.exit(1);
    }
    copyFileSync(envExamplePath, envPath);
    console.log('✅ Đã tự tạo tệp .env từ .env.example');
  } else {
    console.log('ℹ️  Sử dụng tệp .env hiện có');
  }

  const fileEnv = parseEnvFile(envPath);
  const childEnv = { ...fileEnv, ...process.env };
  const { host: pgHost, port: pgPort } = parsePgHostPort(childEnv);

  // 2. Start PostgreSQL + Redis containers unless --no-docker
  if (!noDocker) {
    const dockerCheck = spawnSync('docker', ['compose', 'version'], {
      cwd: rootDir,
      stdio: 'ignore',
      shell: useWinShell,
    });
    if (dockerCheck.status !== 0) {
      console.error('❌ Không tìm thấy "docker compose".');
      console.error('   - Nếu bạn dùng Postgres/Redis cài trực tiếp hoặc Cloud DB: chạy lại với "npm run up -- --no-docker"');
      console.error('   - Nếu muốn chạy nhanh ở chế độ in-memory fallback (không cần DB): chạy "npm run dev"');
      process.exit(1);
    }

    runSyncOrFail(
      'docker',
      ['compose', '-f', 'docker-compose.local.yml', 'up', '-d'],
      childEnv,
      'Khởi động PostgreSQL 16 & Redis 7 bằng Docker',
    );
  }

  // 3. Wait for PostgreSQL port
  console.log(`\n⏳ Đang đợi PostgreSQL sẵn sàng tại ${pgHost}:${pgPort}...`);
  const pgReady = await waitForPostgres(pgHost, pgPort, 45000);
  if (!pgReady) {
    console.error(`❌ Quá thời gian chờ PostgreSQL tại ${pgHost}:${pgPort}.`);
    console.error('   Vui lòng kiểm tra container Docker hoặc DATABASE_URL trong .env.');
    process.exit(1);
  }
  console.log(`✅ PostgreSQL đã sẵn sàng tại ${pgHost}:${pgPort}`);

  // 4. Prisma generate + migrate deploy + idempotent seed (--if-empty)
  runSyncOrFail(
    process.execPath,
    [prismaCli, 'generate', `--schema=${schemaPath}`],
    childEnv,
    'Sinh Prisma Client',
  );
  runSyncOrFail(
    process.execPath,
    [prismaCli, 'migrate', 'deploy', `--schema=${schemaPath}`],
    childEnv,
    'Áp dụng Prisma Migrations (migrate deploy)',
  );
  runSyncOrFail(
    npmBin,
    ['--workspace=backend', 'run', 'prisma:seed', '--', '--if-empty'],
    childEnv,
    'Khởi tạo dữ liệu mẫu an toàn (--if-empty)',
  );

  if (dbOnly) {
    console.log('\n🎉 Hoàn tất khởi tạo Database & Redis!');
    return;
  }

  // 5. Start full-stack dev servers
  console.log('\n🚀 Khởi chạy Backend (NestJS) + Frontend (Vite)...\n');
  const devProc = spawn(npmBin, ['run', 'dev'], {
    cwd: rootDir,
    env: childEnv,
    stdio: 'inherit',
    shell: useWinShell,
  });

  const forwardSignal = (signal) => {
    if (!devProc.killed) devProc.kill(signal);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  devProc.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error('❌ Lỗi bootstrap:', err);
  process.exit(1);
});
