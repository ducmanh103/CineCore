-- CreateEnum
CREATE TYPE "MembershipTier" AS ENUM ('MEMBER', 'U22', 'VIP', 'VVIP');
CREATE TYPE "TicketCategory" AS ENUM ('ADULT', 'U22', 'CHILD', 'SENIOR');
CREATE TYPE "DayType" AS ENUM ('ALL', 'WEEKDAY', 'WEDNESDAY', 'WEEKEND', 'HOLIDAY');
CREATE TYPE "TimeSlot" AS ENUM ('ALL', 'MORNING', 'AFTERNOON', 'EVENING', 'LATE_NIGHT');
CREATE TYPE "PriceAdjustmentType" AS ENUM ('FIXED_PRICE', 'SURCHARGE');
CREATE TYPE "ConcessionCategory" AS ENUM ('COMBO', 'POPCORN', 'DRINK', 'SNACK');
CREATE TYPE "ConcessionPickupStatus" AS ENUM ('NONE', 'PENDING', 'PREPARING', 'PICKED_UP', 'CANCELLED');
CREATE TYPE "PointTransactionType" AS ENUM ('EARN', 'REDEEM', 'REFUND_REDEEM', 'ADJUST');

-- AlterTable users
ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "date_of_birth" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "membership_tier" "MembershipTier" NOT NULL DEFAULT 'MEMBER',
ADD COLUMN IF NOT EXISTS "loyalty_points" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "total_spent_year" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable orders
ALTER TABLE "orders"
ADD COLUMN IF NOT EXISTS "ticket_subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "concession_subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "points_used" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "points_discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "points_earned" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "points_awarded_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "concession_pickup_status" "ConcessionPickupStatus" NOT NULL DEFAULT 'NONE';

-- AlterTable tickets
ALTER TABLE "tickets"
ADD COLUMN IF NOT EXISTS "ticket_category" "TicketCategory" NOT NULL DEFAULT 'ADULT';

-- CreateTable pricing_rules
CREATE TABLE IF NOT EXISTS "pricing_rules" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "screen_type" TEXT,
    "seat_type" "SeatType",
    "day_type" "DayType" NOT NULL DEFAULT 'ALL',
    "time_slot" "TimeSlot" NOT NULL DEFAULT 'ALL',
    "ticket_category" "TicketCategory" NOT NULL DEFAULT 'ADULT',
    "adjustment_type" "PriceAdjustmentType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 10,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable holiday_calendars
CREATE TABLE IF NOT EXISTS "holiday_calendars" (
    "id" SERIAL NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holiday_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable concession_items
CREATE TABLE IF NOT EXISTS "concession_items" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "category" "ConcessionCategory" NOT NULL DEFAULT 'COMBO',
    "image_url" TEXT,
    "price" DECIMAL(12,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "concession_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable theater_concession_stocks
CREATE TABLE IF NOT EXISTS "theater_concession_stocks" (
    "id" SERIAL NOT NULL,
    "theater_id" INTEGER NOT NULL,
    "item_id" INTEGER NOT NULL,
    "stock_quantity" INTEGER NOT NULL DEFAULT 100,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "theater_concession_stocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable order_concession_items
CREATE TABLE IF NOT EXISTS "order_concession_items" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "item_id" INTEGER NOT NULL,
    "item_name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "total_price" DECIMAL(12,2) NOT NULL,
    "pickup_status" "ConcessionPickupStatus" NOT NULL DEFAULT 'PENDING',
    "picked_up_at" TIMESTAMP(3),
    "picked_up_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_concession_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable point_transactions
CREATE TABLE IF NOT EXISTS "point_transactions" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "order_id" INTEGER,
    "type" "PointTransactionType" NOT NULL,
    "points" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "point_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "orders_concession_pickup_status_idx" ON "orders"("concession_pickup_status");
CREATE INDEX IF NOT EXISTS "pricing_rules_is_active_priority_idx" ON "pricing_rules"("is_active", "priority");
CREATE UNIQUE INDEX IF NOT EXISTS "holiday_calendars_date_key" ON "holiday_calendars"("date");
CREATE UNIQUE INDEX IF NOT EXISTS "concession_items_slug_key" ON "concession_items"("slug");
CREATE INDEX IF NOT EXISTS "concession_items_is_active_sort_order_idx" ON "concession_items"("is_active", "sort_order");
CREATE UNIQUE INDEX IF NOT EXISTS "theater_concession_stocks_theater_id_item_id_key" ON "theater_concession_stocks"("theater_id", "item_id");
CREATE INDEX IF NOT EXISTS "theater_concession_stocks_theater_id_idx" ON "theater_concession_stocks"("theater_id");
CREATE INDEX IF NOT EXISTS "order_concession_items_order_id_idx" ON "order_concession_items"("order_id");
CREATE INDEX IF NOT EXISTS "order_concession_items_pickup_status_idx" ON "order_concession_items"("pickup_status");
CREATE INDEX IF NOT EXISTS "point_transactions_user_id_idx" ON "point_transactions"("user_id");
CREATE INDEX IF NOT EXISTS "point_transactions_order_id_idx" ON "point_transactions"("order_id");

-- AddForeignKey
ALTER TABLE "theater_concession_stocks" ADD CONSTRAINT "theater_concession_stocks_theater_id_fkey" FOREIGN KEY ("theater_id") REFERENCES "theaters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "theater_concession_stocks" ADD CONSTRAINT "theater_concession_stocks_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "concession_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "order_concession_items" ADD CONSTRAINT "order_concession_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_concession_items" ADD CONSTRAINT "order_concession_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "concession_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_concession_items" ADD CONSTRAINT "order_concession_items_picked_up_by_fkey" FOREIGN KEY ("picked_up_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "point_transactions" ADD CONSTRAINT "point_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "point_transactions" ADD CONSTRAINT "point_transactions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
