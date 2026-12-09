-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'REFUND_PENDING', 'REFUNDED', 'NEEDS_REFUND_REVIEW');

-- CreateEnum
CREATE TYPE "BookingChannel" AS ENUM ('ONLINE', 'POS_COUNTER');

-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('ACTIVE', 'MAINTENANCE', 'DISABLED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'TELEGRAM');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('SENT', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'CHECKED_IN';

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'POS_CARD';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'VIETQR';

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'NEEDS_REFUND_REVIEW';

-- AlterTable seats
ALTER TABLE "seats"
ADD COLUMN IF NOT EXISTS "status" "SeatStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN IF NOT EXISTS "is_aisle_after" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "couple_group_id" TEXT;

-- CreateTable orders
CREATE TABLE IF NOT EXISTS "orders" (
    "id" SERIAL NOT NULL,
    "booking_code" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "staff_id" INTEGER,
    "showtime_id" INTEGER NOT NULL,
    "channel" "BookingChannel" NOT NULL DEFAULT 'ONLINE',
    "total_amount" DECIMAL(12,2) NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "held_until" TIMESTAMP(3),
    "customer_email" TEXT,
    "ticket_email_sent_at" TIMESTAMP(3),
    "bypassed_orphan_seat_rule" BOOLEAN NOT NULL DEFAULT false,
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- AlterTable tickets
ALTER TABLE "tickets"
ADD COLUMN IF NOT EXISTS "order_id" INTEGER,
ADD COLUMN IF NOT EXISTS "qr_token" TEXT,
ADD COLUMN IF NOT EXISTS "checked_in_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "checked_in_by" INTEGER;

-- AlterTable payments
ALTER TABLE "payments"
ADD COLUMN IF NOT EXISTS "order_id" INTEGER,
ADD COLUMN IF NOT EXISTS "ipn_received_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "vnp_amount_verified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable refund_requests
CREATE TABLE IF NOT EXISTS "refund_requests" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "processed_by" INTEGER,
    "processed_at" TIMESTAMP(3),
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable notification_logs
CREATE TABLE IF NOT EXISTS "notification_logs" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER,
    "user_id" INTEGER,
    "channel" "NotificationChannel" NOT NULL,
    "type" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL,
    "error_message" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "orders_booking_code_key" ON "orders"("booking_code");
CREATE INDEX IF NOT EXISTS "orders_user_id_idx" ON "orders"("user_id");
CREATE INDEX IF NOT EXISTS "orders_showtime_id_idx" ON "orders"("showtime_id");
CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "orders"("status");
CREATE INDEX IF NOT EXISTS "orders_channel_idx" ON "orders"("channel");

CREATE UNIQUE INDEX IF NOT EXISTS "tickets_qr_token_key" ON "tickets"("qr_token");
CREATE INDEX IF NOT EXISTS "tickets_order_id_idx" ON "tickets"("order_id");
CREATE INDEX IF NOT EXISTS "tickets_qr_token_idx" ON "tickets"("qr_token");

CREATE UNIQUE INDEX IF NOT EXISTS "payments_order_id_key" ON "payments"("order_id");

CREATE INDEX IF NOT EXISTS "refund_requests_order_id_idx" ON "refund_requests"("order_id");
CREATE INDEX IF NOT EXISTS "refund_requests_user_id_idx" ON "refund_requests"("user_id");
CREATE INDEX IF NOT EXISTS "refund_requests_status_idx" ON "refund_requests"("status");

CREATE INDEX IF NOT EXISTS "notification_logs_order_id_idx" ON "notification_logs"("order_id");
CREATE INDEX IF NOT EXISTS "notification_logs_user_id_idx" ON "notification_logs"("user_id");
CREATE INDEX IF NOT EXISTS "notification_logs_channel_idx" ON "notification_logs"("channel");

-- Update Partial Unique Index (Zero Overbooking across PENDING, BOOKED, CHECKED_IN)
DROP INDEX IF EXISTS "UQ_Ticket_Showtime_Seat";
CREATE UNIQUE INDEX "UQ_Ticket_Showtime_Seat"
ON "tickets" ("showtime_id", "seat_id")
WHERE "status" IN ('PENDING', 'BOOKED', 'CHECKED_IN');

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_showtime_id_fkey" FOREIGN KEY ("showtime_id") REFERENCES "showtimes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tickets" ADD CONSTRAINT "tickets_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_checked_in_by_fkey" FOREIGN KEY ("checked_in_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_processed_by_fkey" FOREIGN KEY ("processed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
