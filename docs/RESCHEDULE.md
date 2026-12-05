# Reschedule negotiation

The original booking stays in place while the parties negotiate. A student can send a free-text preference in the teacher's calendar time zone, including ranges and exclusions. The teacher interprets it and offers one to five existing free slots. The student accepts one exact time. The server validates the slot again and moves the original booking atomically. Options are not reserved. If another booking takes an option, it becomes unavailable. The original slot closes after acceptance unless the teacher chose to reopen it.

Each booking can have one open proposal. A new preference or offer supersedes the previous open record. Accepting an offer closes it and records the selected slot. Cancelled, completed, or started lessons cannot be negotiated. Retrying an accepted choice returns the same move. Role and ownership checks apply throughout.

- GET and POST `/api/schedule/bookings/:id/proposal` read the current proposal or submit one. Students submit `{ requestId, note }`. Teachers submit `{ requestId, slotIds, reopenPreviousSlot }`.
- POST `/api/schedule/bookings/:id/proposal/accept` accepts `{ proposalId, slotId }` and is limited to the booking owner.
- Malformed payloads return 400, invalid sessions 401, foreign bookings 404, and stale proposals, expired lessons, or unavailable choices 409.

Preference submission, offer submission and acceptance enqueue Telegram messages in the same transaction. An independent production dispatcher delivers those messages. Scheduled lesson reminders keep their existing separate switch. Telegram delivery failure does not roll back a negotiation.

With the existing optional bot username configured and Main Mini App enabled, Telegram messages include a button for each still-free option. The link opens the booking and highlights the selected time for confirmation. Without that setup, students can choose from the same options directly in Lessons.
