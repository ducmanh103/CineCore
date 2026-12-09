-- Phase 3: Chain Operations, Seat Designer, Emergency Showtime Cancellation, POS Shifts, Branch-Scoped RBAC

-- 1. Extend RoleName enum & create Phase 3 enums
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'THEATER_MANAGER';

DO $$ BEGIN
  CREATE TYPE "RoomStatus" AS ENUM ('ACTIVE', 'MAINTENANCE', 'INACTIVE');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ShowtimeStatus" AS ENUM ('SCHEDULED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- 2. Alter users (theater assignment)
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "theater_id" INTEGER;

CREATE INDEX IF NOT EXISTS "users_theater_id_idx" ON "users"("theater_id");

DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "users_theater_id_fkey"
    FOREIGN KEY ("theater_id") REFERENCES "theaters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- 3. Alter theaters
ALTER TABLE "theaters"
  ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "open_time" TEXT NOT NULL DEFAULT '08:00',
  ADD COLUMN IF NOT EXISTS "close_time" TEXT NOT NULL DEFAULT '23:30';

-- 4. Alter rooms
ALTER TABLE "rooms"
  ADD COLUMN IF NOT EXISTS "status" "RoomStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "rows_count" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS "cols_count" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS "cleaning_buffer_minutes" INTEGER NOT NULL DEFAULT 20;

-- 5. Alter showtimes
ALTER TABLE "showtimes"
  ADD COLUMN IF NOT EXISTS "status" "ShowtimeStatus" NOT NULL DEFAULT 'SCHEDULED',
  ADD COLUMN IF NOT EXISTS "cancel_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "showtimes_status_idx" ON "showtimes"("status");

-- 6. Create pos_shifts table
CREATE TABLE IF NOT EXISTS "pos_shifts" (
  "id" SERIAL NOT NULL,
  "staff_id" INTEGER NOT NULL,
  "theater_id" INTEGER NOT NULL,
  "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
  "opening_cash" DECIMAL(12,2) NOT NULL,
  "closing_cash" DECIMAL(12,2),
  "expected_cash" DECIMAL(12,2),
  "cash_variance" DECIMAL(12,2),
  "cash_sales" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "qr_sales" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "card_sales" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "orders_count" INTEGER NOT NULL DEFAULT 0,
  "notes" TEXT,
  "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_shifts_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_shifts_theater_id_fkey" FOREIGN KEY ("theater_id") REFERENCES "theaters"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "pos_shifts_staff_id_status_idx" ON "pos_shifts"("staff_id", "status");
CREATE INDEX IF NOT EXISTS "pos_shifts_theater_id_status_idx" ON "pos_shifts"("theater_id", "status");

-- 7. Alter orders (link to shift)
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "shift_id" INTEGER;

CREATE INDEX IF NOT EXISTS "orders_shift_id_idx" ON "orders"("shift_id");

DO $$ BEGIN
  ALTER TABLE "orders" ADD CONSTRAINT "orders_shift_id_fkey"
    FOREIGN KEY ("shift_id") REFERENCES "pos_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
