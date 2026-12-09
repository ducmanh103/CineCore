-- Remove legacy ticket-category discount rules (U22, CHILD, SENIOR)
DELETE FROM "pricing_rules"
WHERE "ticket_category" IN ('U22', 'CHILD', 'SENIOR')
   OR "name" IN ('Đồng giá U22 ngày thường (2D)', 'Ưu đãi Trẻ em', 'Ưu đãi Người cao tuổi');

-- Drop ticket_category columns from tickets and pricing_rules
ALTER TABLE "tickets" DROP COLUMN IF EXISTS "ticket_category";
ALTER TABLE "pricing_rules" DROP COLUMN IF EXISTS "ticket_category";

-- Drop unused TicketCategory enum
DROP TYPE IF EXISTS "TicketCategory";
