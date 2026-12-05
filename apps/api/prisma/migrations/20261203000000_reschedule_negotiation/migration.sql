CREATE TABLE "RescheduleProposal" (
    "id" UUID PRIMARY KEY,
    "bookingId" UUID NOT NULL REFERENCES "Booking" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "teacherId" UUID,
    "note" TEXT,
    "slotIds" UUID[] NOT NULL,
    "reopenPreviousSlot" BOOLEAN NOT NULL DEFAULT false,
    "selectedSlotId" UUID,
    "closedAt" TIMESTAMPTZ(3),
    CONSTRAINT "RescheduleProposal_payload_check" CHECK (
        ("teacherId" IS NULL AND "note" IS NOT NULL AND cardinality("slotIds") = 0)
        OR ("teacherId" IS NOT NULL AND "note" IS NULL AND cardinality("slotIds") BETWEEN 1 AND 5)
    ),
    CONSTRAINT "RescheduleProposal_selection_check" CHECK (
        "selectedSlotId" IS NULL OR ("closedAt" IS NOT NULL AND "selectedSlotId" = ANY("slotIds"))
    )
);
CREATE INDEX "RescheduleProposal_bookingId_closedAt_idx" ON "RescheduleProposal" ("bookingId", "closedAt");
CREATE UNIQUE INDEX "RescheduleProposal_one_open_idx" ON "RescheduleProposal" ("bookingId") WHERE "closedAt" IS NULL;

CREATE TABLE "ScheduleNotice" (
    "id" TEXT PRIMARY KEY,
    "recipientId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "state" "ReminderState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "ScheduleNotice_state_nextAttemptAt_idx" ON "ScheduleNotice" ("state", "nextAttemptAt");
