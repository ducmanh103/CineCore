# syntax=docker/dockerfile:1

# ==========================================
# Stage 1: Install & build backend + Prisma + seed
# ==========================================
FROM node:20-alpine AS builder
WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
COPY scripts/postinstall.mjs ./scripts/postinstall.mjs
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
COPY backend/prisma ./backend/prisma

RUN npm ci --workspace=backend --include-workspace-root

COPY backend ./backend

RUN node node_modules/prisma/build/index.js generate --schema=backend/prisma/schema.prisma \
 && npm --workspace=backend run build \
 && npx --workspace=backend tsc prisma/seed.ts --outDir dist-seed --module commonjs --target ES2022 --esModuleInterop --skipLibCheck

# ==========================================
# Stage 2: Migrator target (runs prisma migrate deploy & idempotent seed)
# ==========================================
FROM node:20-alpine AS migrator
WORKDIR /app

RUN apk add --no-cache openssl

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/prisma ./backend/prisma
COPY --from=builder /app/backend/dist-seed ./backend/dist-seed

# ==========================================
# Stage 3: Production dependencies only
# ==========================================
FROM node:20-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts/postinstall.mjs ./scripts/postinstall.mjs
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

RUN npm ci --omit=dev --workspace=backend --include-workspace-root

# ==========================================
# Stage 4: Lean production NestJS runtime
# ==========================================
FROM node:20-alpine AS runner
WORKDIR /app

RUN apk add --no-cache openssl \
 && mkdir -p /app/backend/uploads \
 && chown -R node:node /app

ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/prisma/schema.prisma ./backend/prisma/schema.prisma

USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "backend/dist/main.js"]
