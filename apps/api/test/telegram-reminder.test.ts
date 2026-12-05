import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { lessonReminders } from '../src/lesson-reminders.js';
import { availability } from '../src/availability.js';
import { reminderText, sendReminder } from '../src/telegram-reminder.js';

test('reminder text uses the lesson time zone', () => {
  const text = reminderText(new Date('2032-01-01T22:30:00Z'), 'Europe/Moscow');
  assert.match(text, /2 января/);
  assert.match(text, /01:30/);
  assert.match(text, /Europe\/Moscow/);
});

const url = process.env.TEST_DATABASE_URL;
test('two reminder workers claim once per recipient and rescheduling preserves the booking',
  { skip: !url && 'Set TEST_DATABASE_URL to an isolated migrated PostgreSQL database' }, async () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const teacher = randomUUID();
    const student = randomUUID();
    const slotId = randomUUID();
    const targetId = randomUUID();
    const bookingId = randomUUID();
    const stops: (() => Promise<void>)[] = [];
    const sent: bigint[] = [];
    let failed = false;
    try {
      await prisma.user.createMany({ data: [
        { id: teacher, role: 'TEACHER', telegramId: 9007199000000001n },
        { id: student, role: 'STUDENT', telegramId: 9007199000000002n },
      ] });
      const now = Date.now();
      const startsAt = new Date(now + 600_000);
      await prisma.availabilitySlot.create({
        data: { id: slotId, startsAt, endsAt: new Date(now + 900_000), timeZone: 'UTC' },
      });
      await prisma.booking.create({ data: { id: bookingId, slotId, studentId: student } });
      const start = () => lessonReminders(prisma, 'synthetic-token', () => { failed = true; }, async (_token, chatId, text) => {
        if (text === reminderText(startsAt, 'UTC')) sent.push(chatId);
        return { state: 'SENT' };
      });
      stops.push(start(), start());
      for (let i = 0; i < 100 && sent.length < 2 && !failed; i += 1) await setTimeout(30);
      await Promise.all(stops.map((stop) => stop()));
      assert.equal(failed, false);
      assert.deepEqual(sent.sort(), [9007199000000001n, 9007199000000002n]);
      assert.equal(await prisma.lessonReminder.count({ where: { bookingId, state: 'SENT' } }), 2);
      const calendar = availability(prisma);
      await calendar.publish({
        id: targetId, startsAt: new Date(now + 4 * 3_600_000).toISOString(), durationMinutes: 60, timeZone: 'UTC',
      });
      const teacherAccount = { id: teacher, role: 'TEACHER' } as const;
      const studentAccount = { id: student, role: 'STUDENT' } as const;
      const preference = { requestId: randomUUID(), note: 'Any Saturday after 14:00' };
      await calendar.propose(bookingId, studentAccount, preference);
      assert.equal((await calendar.proposal(bookingId, teacherAccount)).proposal?.note, preference.note);
      const input = { requestId: randomUUID(), slotIds: [targetId], reopenPreviousSlot: true };
      await calendar.propose(bookingId, teacherAccount, input);
      assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).slotId, slotId);
      assert.equal((await calendar.proposal(bookingId, studentAccount)).proposal?.options[0].id, targetId);
      await assert.rejects(calendar.acceptProposal(bookingId, { ...studentAccount, id: randomUUID() }, input.requestId, targetId),
        { statusCode: 404 });
      const [move, retry] = await Promise.all([
        calendar.acceptProposal(bookingId, studentAccount, input.requestId, targetId),
        calendar.acceptProposal(bookingId, studentAccount, input.requestId, targetId),
      ]);
      assert.deepEqual(move, retry);
      assert.equal(move.fromSlotId, slotId);
      assert.equal((await calendar.book(slotId, student, bookingId)).slotId, targetId);
      assert.equal(await prisma.creditEntry.count({ where: { bookingId } }), 0);
      assert.ok((await calendar.list()).some(({ id }) => id === slotId));
      const [upcoming] = await calendar.upcoming({ id: student, role: 'STUDENT' });
      assert.equal(upcoming.id, bookingId);
      assert.equal(upcoming.moves?.length, 1);
      await calendar.book(slotId, student, randomUUID());
      await assert.rejects(calendar.propose(bookingId, teacherAccount, {
        requestId: randomUUID(), slotIds: [slotId], reopenPreviousSlot: false,
      }), { statusCode: 409 });
      assert.equal(await prisma.scheduleNotice.count({ where: { recipientId: { in: [teacher, student] } } }), 3);
    } finally {
      await Promise.all(stops.map((stop) => stop()));
      try {
        await prisma.scheduleNotice.deleteMany({ where: { recipientId: { in: [teacher, student] } } });
        await prisma.bookingMove.deleteMany({ where: { bookingId } });
        await prisma.booking.deleteMany({ where: { studentId: student, slotId: { in: [slotId, targetId] } } });
        await prisma.availabilitySlot.deleteMany({ where: { id: { in: [slotId, targetId] } } });
        await prisma.user.deleteMany({ where: { id: { in: [teacher, student] } } });
      } finally {
        await prisma.$disconnect();
      }
    }
  });

test('Telegram reminders distinguish confirmed delivery, refusal, rate limits, and unknown delivery', async () => {
  const send = (status: number, body: object) =>
    sendReminder('synthetic-token', 123n, 'Synthetic reminder', async (url, init) => {
      assert.equal(url, 'https://api.telegram.org/botsynthetic-token/sendMessage');
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), { chat_id: 123, text: 'Synthetic reminder' });
      return Response.json(body, { status });
    });
  assert.deepEqual(await send(200, { ok: true }), { state: 'SENT' });
  assert.deepEqual(await send(403, { ok: false }), { state: 'FAILED' });
  assert.deepEqual(await send(429, { ok: false, parameters: { retry_after: 45 } }), { state: 'PENDING', retrySeconds: 45 });
  assert.deepEqual(await send(502, { ok: false }), { state: 'UNKNOWN' });
  assert.deepEqual(await send(200, {}), { state: 'UNKNOWN' });
  const option = { text: 'Synthetic time', url: 'https://t.me/ExampleBot?startapp=move_fixture' };
  assert.deepEqual(await sendReminder('synthetic-token', 123n, 'Synthetic reminder', async (_url, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)).reply_markup, { inline_keyboard: [[option]] });
    return Response.json({ ok: true });
  }, [option]), { state: 'SENT' });
  assert.deepEqual(await sendReminder('synthetic-token', 123n, 'Synthetic reminder', async () => {
    throw new Error('Synthetic timeout');
  }), { state: 'UNKNOWN' });
});
