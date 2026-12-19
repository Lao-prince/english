# Phase 2 availability

See [Calendar and one-hour lessons](CALENDAR.md) for the date picker and the fixed duration of new slots.

The teacher publishes and closes one-off slots. Approved students see upcoming open slots in their device time zone. See [Student booking](BOOKING.md) for reservations and how booking affects availability.

An open slot can become closed. Closing is terminal and safe to retry. Slots start in the future, have a positive duration, and open intervals cannot overlap. Adjacent intervals may touch. The calendar form uses the teacher's device IANA zone and submits an explicit UTC instant. The slot retains the input zone. A nonexistent local time is rejected by the form. When a local time occurs twice, the form uses the earlier instant.

PostgreSQL stores starts, ends and closure times as UTC instants. A check constraint enforces positive intervals. Publication serializes calendar writes in a transaction, and a partial GiST exclusion constraint enforces the overlap rule. An immutable client-generated UUID identifies each publication attempt, allowing retries to return the original record. The database has one teacher, so overlap is checked across all open slots.

All routes require a signed session for a currently approved account. `GET /api/schedule/slots` lists upcoming open intervals for both roles. `POST /api/schedule/slots` is teacher-only and accepts `id`, UTC `startsAt`, positive integer `durationMinutes`, and IANA `timeZone`. It returns the slot with `id`, `startsAt`, `endsAt`, `timeZone`, and `closedAt`. A repeated identical request returns the same slot. `POST /api/schedule/slots/:id/close` is teacher-only and returns the original closure on retry.

Invalid input or a new slot starting in the past returns 400. New slots require 60 minutes. Missing or stale sessions return 401, student mutations return 403, missing slots return 404, and an overlap or reused ID with different details returns 409.

Run `npm test` for time validation. Set `TEST_DATABASE_URL` to a separate, migrated test database to also run the PostgreSQL concurrency and retry test.

## Student lesson requests

A student can request a lesson from the empty availability state. `POST /api/schedule/lesson-requests` accepts a calendar `date` and an IANA `timeZone`, validates the date in that zone and queues a notice for the teacher. A unique notice ID deduplicates requests per student and date. Invalid or past dates return 400, an unavailable Telegram recipient returns 404, and delivery uses the existing schedule notice worker.

## Weekly booking series

The teacher's lesson dialog can publish a single open slot or assign a lesson directly to a student. For direct assignment it uses the same atomic booking endpoint with one occurrence or a weekly series. A one-off assignment accepts one item in `lessons` and follows the same conflict and retry rules. Weekly repetition requires a student and 2–12 occurrences.

A teacher selects an existing student, the first date, a local start time and 2–12 consecutive weeks. The form generates the dates in the teacher's device IANA zone. Each hour-long lesson becomes an active booking immediately and uses the existing cancellation, transfer and credit rules. A series ends after its last scheduled lesson.

`POST /api/schedule/bookings/weekly` accepts `studentId`, `timeZone` and an ordered `lessons` array with an operation UUID and a canonical UTC `startsAt` per item. The server verifies the weekly cadence in the supplied zone. The calendar transaction creates the slots and owned bookings together using the existing tables and overlap constraint. Identical operation IDs retry without creating new lessons. Invalid input returns 400, an unknown student returns 404, and a collision or conflicting ID returns 409. Any conflict rolls back the full series. Nonexistent local times require a different start time.
