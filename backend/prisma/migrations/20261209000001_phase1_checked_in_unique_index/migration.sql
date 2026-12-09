-- Update Partial Unique Index after TicketStatus 'CHECKED_IN' has been committed (avoids PostgreSQL 55P04)
DROP INDEX IF EXISTS "UQ_Ticket_Showtime_Seat";
CREATE UNIQUE INDEX "UQ_Ticket_Showtime_Seat"
ON "tickets" ("showtime_id", "seat_id")
WHERE "status" IN ('PENDING', 'BOOKED', 'CHECKED_IN');
