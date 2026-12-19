import type { Prisma, PrismaClient } from '@prisma/client';

export type Publication = {
  id: string;
  startsAt: string;
  durationMinutes: number;
  timeZone: string;
};
export type WeeklyBooking = {
  studentId: string;
  timeZone: string;
  lessons: Pick<Publication, 'id' | 'startsAt'>[];
};

export class ScheduleError extends Error {
  constructor(readonly statusCode: 400 | 404 | 409, message: string) {
    super(message);
  }
}

export function slotInterval(input: Publication) {
  const startsAt = new Date(input.startsAt);
  if (!Number.isFinite(startsAt.getTime()) || startsAt.toISOString() !== input.startsAt) {
    throw new ScheduleError(400, 'Use a canonical UTC start time.');
  }
  try {
    if (/^[+-]/.test(input.timeZone)) throw new RangeError();
    new Intl.DateTimeFormat('en', { timeZone: input.timeZone });
  } catch {
    throw new ScheduleError(400, 'Enter a valid IANA time zone.');
  }
  return { startsAt, endsAt: new Date(startsAt.getTime() + input.durationMinutes * 60_000) };
}

export function sameLessonDay(now: Date, startsAt: Date, timeZone: string) {
  const calendar = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
  return calendar.format(now) === calendar.format(startsAt);
}

export function weeklyIntervals(input: WeeklyBooking) {
  const { lessons, timeZone } = input;
  if (lessons.length < 1 || lessons.length > 12 || new Set(lessons.map(({ id }) => id)).size !== lessons.length) {
    throw new ScheduleError(400, 'Choose 1 to 12 distinct lessons.');
  }
  const intervals = lessons.map((lesson) => ({ id: lesson.id, ...slotInterval({ ...lesson, timeZone, durationMinutes: 60 }) }));
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    hourCycle: 'h23',
  });
  const wallTime = (instant: Date) => {
    const parts = Object.fromEntries(clock.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, instant.getUTCMilliseconds());
  };
  const first = wallTime(intervals[0].startsAt);
  if (intervals.some(({ startsAt }, index) => wallTime(startsAt) !== first + index * 7 * 86_400_000)) {
    throw new ScheduleError(400, 'Use the same local start time each week.');
  }
  return intervals;
}

const activeBookings = { where: { cancelledAt: null }, take: 1 };
const slotTimes = { startsAt: true, endsAt: true } as const;
type ScheduleAccount = { id: string; role: 'TEACHER' | 'STUDENT' };
type ProposalInput = { requestId: string; note: string } |
  { requestId: string; slotIds: string[]; reopenPreviousSlot: boolean };
const noticeDate = (startsAt: Date, timeZone: string) =>
  `${new Intl.DateTimeFormat('ru-RU', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(startsAt)} (${timeZone})`;
const moveHistory = {
  orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
  select: { id: true, fromStartsAt: true, fromEndsAt: true, toStartsAt: true, toEndsAt: true, createdAt: true },
};

export function availability(prisma: PrismaClient) {
  const slots = prisma.availabilitySlot;
  function writeCalendar<T>(write: (tx: Prisma.TransactionClient) => Promise<T>) {
    return prisma.$transaction(async (tx) => {
      // One teacher owns the calendar. Serialize writes while keeping reads concurrent.
      await tx.$executeRaw`LOCK TABLE "AvailabilitySlot" IN SHARE ROW EXCLUSIVE MODE`;
      return write(tx);
    }, { isolationLevel: 'ReadCommitted' });
  }

  async function move(tx: Prisma.TransactionClient, id: string, teacherId: string, input: { requestId: string; slotId: string; reopenPreviousSlot: boolean }) {
    const previous = await tx.bookingMove.findUnique({ where: { id: input.requestId } });
    if (previous) {
      if (previous.bookingId !== id || previous.teacherId !== teacherId || previous.toSlotId !== input.slotId ||
          previous.reopenedPreviousSlot !== input.reopenPreviousSlot) {
        throw new ScheduleError(409, 'This reschedule request ID is already in use.');
      }
      return previous;
    }
    const booking = await tx.booking.findUnique({ where: { id }, include: { slot: { select: slotTimes } } });
    if (!booking) throw new ScheduleError(404, 'This booking does not exist.');
    const now = new Date();
    if (booking.cancelledAt || booking.completedAt || booking.slot.startsAt <= now) {
      throw new ScheduleError(409, 'Only upcoming lessons can be rescheduled.');
    }
    if (booking.slotId === input.slotId) throw new ScheduleError(409, 'Choose a different slot.');
    const target = await tx.availabilitySlot.findUnique({
      where: { id: input.slotId }, include: { bookings: activeBookings },
    });
    if (!target) throw new ScheduleError(404, 'This slot does not exist.');
    if (target.closedAt || target.startsAt <= new Date() || target.bookings.length) {
      throw new ScheduleError(409, 'This time is no longer available.');
    }
    await tx.booking.update({ where: { id }, data: {
      slotId: target.id, originalSlotId: booking.originalSlotId ?? booking.slotId,
    } });
    await tx.availabilitySlot.update({ where: { id: booking.slotId }, data: {
      closedAt: input.reopenPreviousSlot ? null : now,
    } });
    return tx.bookingMove.create({ data: {
      id: input.requestId, bookingId: id, teacherId, fromSlotId: booking.slotId, toSlotId: target.id,
      fromStartsAt: booking.slot.startsAt, fromEndsAt: booking.slot.endsAt,
      toStartsAt: target.startsAt, toEndsAt: target.endsAt, reopenedPreviousSlot: input.reopenPreviousSlot,
      createdAt: now,
    } });
  }

  async function ownedBooking(tx: Prisma.TransactionClient, id: string, account: ScheduleAccount) {
    const booking = await tx.booking.findFirst({
      where: { id, studentId: account.role === 'STUDENT' ? account.id : undefined },
      include: {
        slot: { select: { startsAt: true, timeZone: true } },
        student: { select: { displayName: true, telegramName: true } },
      },
    });
    if (!booking) throw new ScheduleError(404, 'This booking does not exist.');
    return booking;
  }

  return {
    async requestLesson(studentId: string, date: string, timeZone: string) {
      const day = new Date(`${date}T00:00:00.000Z`);
      if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date || /^[+-]/.test(timeZone)) {
        throw new ScheduleError(400, 'Choose a valid lesson date and time zone.');
      }
      let today: string;
      try {
        today = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(new Date());
      } catch {
        throw new ScheduleError(400, 'Choose a valid lesson date and time zone.');
      }
      if (date < today) throw new ScheduleError(400, 'Choose today or a future date.');
      const [teacher, student] = await Promise.all([
        prisma.user.findFirst({ where: { role: 'TEACHER', telegramId: { not: null } }, orderBy: { id: 'asc' }, select: { id: true } }),
        prisma.user.findUnique({ where: { id: studentId }, select: { displayName: true, telegramName: true } }),
      ]);
      if (!teacher) throw new ScheduleError(404, 'The teacher has no Telegram account linked.');
      const label = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', dateStyle: 'full' }).format(day);
      const name = student?.displayName || student?.telegramName || 'Ученик';
      await prisma.scheduleNotice.createMany({ data: {
        id: `${studentId}:${date}:lesson-request`, recipientId: teacher.id,
        text: `English Space: ${name} предлагает провести занятие · ${label} (${timeZone}).`,
      }, skipDuplicates: true });
      return { queued: true };
    },
    list: () => slots.findMany({
      where: { closedAt: null, startsAt: { gt: new Date() }, bookings: { none: { cancelledAt: null } } },
      orderBy: { startsAt: 'asc' },
    }),
    bookWeekly(input: WeeklyBooking) {
      const intervals = weeklyIntervals(input);
      return writeCalendar(async (tx) => {
        const { studentId, timeZone } = input;
        const student = await tx.user.findFirst({ where: { id: studentId, role: 'STUDENT' }, select: { id: true } });
        if (!student) throw new ScheduleError(404, 'Student account not found.');
        const ids = intervals.map(({ id }) => id);
        const [existingSlots, existingBookings] = await Promise.all([
          tx.availabilitySlot.findMany({ where: { id: { in: ids } } }),
          tx.booking.findMany({ where: { id: { in: ids } }, select: { id: true, studentId: true, slotId: true, originalSlotId: true } }),
        ]);
        if (existingSlots.length || existingBookings.length) {
          const matches = intervals.every(({ id, startsAt, endsAt }) =>
            existingSlots.some((slot) => slot.id === id && slot.timeZone === timeZone &&
              +slot.startsAt === +startsAt && +slot.endsAt === +endsAt) &&
            existingBookings.some((booking) => booking.id === id && booking.studentId === studentId &&
              (booking.originalSlotId ?? booking.slotId) === id));
          if (!matches) throw new ScheduleError(409, 'Weekly booking request IDs are already in use.');
          return { count: intervals.length };
        }
        if (intervals[0].startsAt <= new Date()) throw new ScheduleError(400, 'A new slot must start in the future.');
        const conflict = await tx.availabilitySlot.findFirst({
          where: { closedAt: null, OR: intervals.map(({ startsAt, endsAt }) => ({
            startsAt: { lt: endsAt }, endsAt: { gt: startsAt },
          })) },
          select: { id: true },
        });
        if (conflict) throw new ScheduleError(409, 'A weekly lesson overlaps an open slot.');
        await tx.availabilitySlot.createMany({ data: intervals.map((interval) => ({ ...interval, timeZone })) });
        await tx.booking.createMany({ data: ids.map((id) => ({ id, slotId: id, studentId })) });
        return { count: intervals.length };
      });
    },
    async publish(input: Publication) {
      const { startsAt, endsAt } = slotInterval(input);
      return writeCalendar(async (tx) => {
        const existing = await tx.availabilitySlot.findUnique({ where: { id: input.id } });
        if (existing) {
          if (existing.startsAt.getTime() !== startsAt.getTime() ||
              existing.endsAt.getTime() !== endsAt.getTime() || existing.timeZone !== input.timeZone) {
            throw new ScheduleError(409, 'This publication ID already belongs to a different slot.');
          }
          return existing;
        }
        if (input.durationMinutes !== 60) throw new ScheduleError(400, 'New lessons must last 60 minutes.');
        if (startsAt <= new Date()) throw new ScheduleError(400, 'A new slot must start in the future.');
        const overlap = await tx.availabilitySlot.findFirst({
          where: { closedAt: null, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
          select: { id: true },
        });
        if (overlap) throw new ScheduleError(409, 'This time overlaps an open slot.');
        return tx.availabilitySlot.create({ data: { id: input.id, startsAt, endsAt, timeZone: input.timeZone } });
      });
    },
    close(id: string) {
      return writeCalendar(async (tx) => {
        const slot = await tx.availabilitySlot.findUnique({
          where: { id }, include: { bookings: { ...activeBookings, select: { id: true } } },
        });
        if (!slot) throw new ScheduleError(404, 'This slot does not exist.');
        if (slot.bookings.length) throw new ScheduleError(409, 'A booked slot cannot be closed.');
        if (slot.closedAt) {
          const { bookings: _bookings, ...closed } = slot;
          return closed;
        }
        return tx.availabilitySlot.update({ where: { id }, data: { closedAt: new Date() } });
      });
    },
    book(slotId: string, studentId: string, requestId?: string) {
      return writeCalendar(async (tx) => {
        const student = await tx.user.findFirst({ where: { id: studentId, role: 'STUDENT' }, select: { id: true } });
        if (!student) throw new ScheduleError(404, 'Student account not found.');
        const slot = await tx.availabilitySlot.findUnique({ where: { id: slotId }, include: { bookings: activeBookings } });
        if (!slot) throw new ScheduleError(404, 'This slot does not exist.');
        const times = { slotId, startsAt: slot.startsAt, endsAt: slot.endsAt };
        const previous = requestId
          ? await tx.booking.findUnique({ where: { id: requestId }, include: { slot: { select: slotTimes } } })
          : await tx.booking.findFirst({
            where: { studentId, OR: [{ slotId }, { originalSlotId: slotId }] },
            orderBy: { createdAt: 'desc' }, include: { slot: { select: slotTimes } },
          });
        if (previous) {
          if (previous.studentId !== studentId || (requestId && (previous.originalSlotId ?? previous.slotId) !== slotId)) {
            throw new ScheduleError(409, 'This booking request ID is already in use.');
          }
          return { id: previous.id, slotId: previous.slotId, ...previous.slot };
        }
        const [active] = slot.bookings;
        if (active || slot.closedAt || slot.startsAt <= new Date()) {
          throw new ScheduleError(409, 'This time is no longer available.');
        }
        const { id } = await tx.booking.create({ data: { id: requestId, slotId, studentId }, select: { id: true } });
        return { id, ...times };
      });
    },
    cancel(id: string, studentId: string, acceptSameDayCharge: boolean) {
      return writeCalendar(async (tx) => {
        const booking = await tx.booking.findFirst({
          where: { id, studentId },
          include: { slot: { select: { startsAt: true, timeZone: true } } },
        });
        if (!booking) throw new ScheduleError(404, 'This booking does not exist.');
        const { cancelledAt, chargeApplies } = booking;
        if (booking.cancelledByTeacher) throw new ScheduleError(409, 'The teacher already cancelled this lesson.');
        if (cancelledAt) return { id, cancelledAt, chargeApplies };

        const now = new Date();
        if (booking.slot.startsAt <= now) throw new ScheduleError(409, 'The lesson has already started.');
        const charge = sameLessonDay(now, booking.slot.startsAt, booking.slot.timeZone);
        if (charge && !acceptSameDayCharge) {
          throw new ScheduleError(409, 'Same-day cancellation is chargeable. Review and confirm the charge.');
        }
        if (charge) await tx.availabilitySlot.update({ where: { id: booking.slotId }, data: { closedAt: now } });
        return tx.booking.update({
          where: { id },
          data: { cancelledAt: now, chargeApplies: charge },
          select: { id: true, cancelledAt: true, chargeApplies: true },
        });
      });
    },
    cancelByTeacher(id: string, reopenSlot: boolean, reason?: string) {
      return writeCalendar(async (tx) => {
        const booking = await tx.booking.findUnique({
          where: { id }, include: { slot: { select: { startsAt: true } } },
        });
        if (!booking) throw new ScheduleError(404, 'This booking does not exist.');
        if (booking.cancelledAt) {
          if (!booking.cancelledByTeacher) throw new ScheduleError(409, 'The student already cancelled this lesson.');
          return {
            id, cancelledAt: booking.cancelledAt, reopenedSlot: booking.reopenedOnCancellation,
            reason: booking.cancellationReason,
          };
        }
        const cancelledAt = new Date();
        if (booking.completedAt || booking.slot.startsAt <= cancelledAt) {
          throw new ScheduleError(409, 'The lesson has already started.');
        }
        const sharedReason = reason?.trim() || null;
        await tx.booking.update({ where: { id }, data: {
          cancelledAt, cancelledByTeacher: true, reopenedOnCancellation: reopenSlot,
          cancellationReason: sharedReason, chargeApplies: false,
        } });
        await tx.availabilitySlot.update({
          where: { id: booking.slotId }, data: { closedAt: reopenSlot ? null : cancelledAt },
        });
        return { id, cancelledAt, reopenedSlot: reopenSlot, reason: sharedReason };
      });
    },
    async proposal(id: string, account: ScheduleAccount) {
      const booking = await ownedBooking(prisma, id, account);
      const current = await prisma.rescheduleProposal.findFirst({ where: { bookingId: id, closedAt: null } });
      if (!current) return { proposal: null, timeZone: booking.slot.timeZone };
      const options = await slots.findMany({
        where: { id: { in: current.slotIds } }, orderBy: { startsAt: 'asc' },
        select: { id: true, startsAt: true, endsAt: true, closedAt: true, bookings: activeBookings },
      });
      return {
        timeZone: booking.slot.timeZone,
        proposal: {
          id: current.id, note: current.note,
          options: options.map(({ id: slotId, startsAt, endsAt, closedAt, bookings }) => ({
            id: slotId, startsAt, endsAt, available: !closedAt && !bookings.length && startsAt > new Date(),
          })),
        },
      };
    },
    propose(id: string, account: ScheduleAccount, input: ProposalInput) {
      return writeCalendar(async (tx) => {
        const booking = await ownedBooking(tx, id, account);
        const teacher = account.role === 'TEACHER';
        const note = 'note' in input ? input.note.trim() : null;
        const slotIds = 'slotIds' in input ? [...input.slotIds].sort() : [];
        const reopenPreviousSlot = 'reopenPreviousSlot' in input && input.reopenPreviousSlot;
        if (teacher !== ('slotIds' in input) || (!teacher && !note)) throw new ScheduleError(400, 'Invalid reschedule proposal.');
        const previous = await tx.rescheduleProposal.findUnique({ where: { id: input.requestId } });
        if (previous) {
          if (previous.bookingId !== id || previous.teacherId !== (teacher ? account.id : null) ||
              previous.note !== note || previous.reopenPreviousSlot !== reopenPreviousSlot ||
              previous.slotIds.join() !== slotIds.join()) throw new ScheduleError(409, 'This reschedule request ID is already in use.');
          return { id: previous.id };
        }
        const now = new Date();
        if (booking.cancelledAt || booking.completedAt || booking.slot.startsAt <= now) {
          throw new ScheduleError(409, 'Only upcoming lessons can be rescheduled.');
        }
        const options = await tx.availabilitySlot.findMany({
          where: { id: { in: slotIds }, closedAt: null, startsAt: { gt: now }, bookings: { none: { cancelledAt: null } } },
          select: { startsAt: true, timeZone: true }, orderBy: { startsAt: 'asc' },
        });
        if (options.length !== slotIds.length) throw new ScheduleError(409, 'This time is no longer available.');
        await tx.rescheduleProposal.updateMany({ where: { bookingId: id, closedAt: null }, data: { closedAt: now } });
        await tx.rescheduleProposal.create({ data: {
          id: input.requestId, bookingId: id, teacherId: teacher ? account.id : null, note, slotIds, reopenPreviousSlot,
        } });
        const recipientId = teacher ? booking.studentId :
          (await tx.user.findFirst({ where: { role: 'TEACHER' }, select: { id: true } }))?.id;
        const studentName = booking.student.displayName ?? booking.student.telegramName ?? 'Ученик';
        const originalTime = noticeDate(booking.slot.startsAt, booking.slot.timeZone);
        if (recipientId) await tx.scheduleNotice.create({ data: {
          id: `${input.requestId}:proposed`, recipientId,
          text: teacher
            ? `English Space: новое время для урока ${originalTime}. Откройте «Занятия» и выберите вариант.\n${options.map((slot) => noticeDate(slot.startsAt, slot.timeZone)).join('\n')}`
            : `English Space: ${studentName} просит перенести урок ${originalTime}. Пожелания доступны в карточке занятия.`,
        } });
        return { id: input.requestId };
      });
    },
    acceptProposal(id: string, account: ScheduleAccount, proposalId: string, slotId: string) {
      return writeCalendar(async (tx) => {
        const booking = await ownedBooking(tx, id, account);
        const offer = await tx.rescheduleProposal.findUnique({ where: { id: proposalId } });
        if (!offer || offer.bookingId !== id || !offer.teacherId || !offer.slotIds.includes(slotId) ||
            (offer.closedAt && offer.selectedSlotId !== slotId)) throw new ScheduleError(409, 'This proposal is no longer available.');
        const result = await move(tx, id, offer.teacherId, {
          requestId: offer.id, slotId, reopenPreviousSlot: offer.reopenPreviousSlot,
        });
        if (!offer.closedAt) {
          await tx.rescheduleProposal.update({
            where: { id: offer.id }, data: { closedAt: new Date(), selectedSlotId: slotId },
          });
          const target = await tx.availabilitySlot.findUniqueOrThrow({ where: { id: slotId }, select: { timeZone: true } });
          await tx.scheduleNotice.create({ data: {
            id: `${offer.id}:accepted`, recipientId: offer.teacherId,
            text: `English Space: ${booking.student.displayName ?? booking.student.telegramName ?? 'Ученик'} — новое время урока подтверждено: ${noticeDate(result.toStartsAt, target.timeZone)}.`,
          } });
        }
        return result;
      });
    },
    async history(studentId: string) {
      const bookings = await prisma.booking.findMany({
        where: { studentId, OR: [
          { cancelledAt: { not: null } }, { completedAt: { not: null } },
        ] },
        orderBy: [{ slot: { startsAt: 'desc' } }, { id: 'desc' }],
        take: 30,
        select: {
          id: true, cancelledAt: true, cancelledByTeacher: true, cancellationReason: true, chargeApplies: true,
          slot: { select: { startsAt: true, endsAt: true } },
          moves: moveHistory,
        },
      });
      return bookings.map(({ id, cancelledAt, cancelledByTeacher, cancellationReason, chargeApplies, slot, moves }) => ({
        id, ...slot, cancelledAt, cancellationReason, chargeApplies, ...(moves?.length && { moves }),
        status: cancelledByTeacher ? 'CANCELLED_BY_TEACHER' as const
          : cancelledAt ? 'CANCELLED_BY_STUDENT' as const : 'COMPLETED' as const,
      }));
    },
    async upcoming(account: { id: string; role: 'TEACHER' | 'STUDENT' }) {
      const teacher = account.role === 'TEACHER';
      const now = new Date();
      const bookings = await prisma.booking.findMany({
        where: { studentId: teacher ? undefined : account.id, cancelledAt: null, slot: { startsAt: { gt: now } } },
        orderBy: { slot: { startsAt: 'asc' } },
        select: {
          id: true, slotId: true, slot: { select: { startsAt: true, endsAt: true, timeZone: true } },
          moves: moveHistory,
          rescheduleProposals: { where: { closedAt: null }, take: 1, select: { teacherId: true } },
          student: teacher ? { select: {
            id: true, telegramId: true, displayName: true, telegramName: true, telegramUsername: true, telegramAvatarUrl: true,
          } } : false,
        },
      });
      return bookings.map(({ id, slotId, slot, student, moves, rescheduleProposals }) => ({
        id, slotId, startsAt: slot.startsAt, endsAt: slot.endsAt,
        ...(moves.length && { moves }),
        ...(rescheduleProposals.length && { reschedulePending: rescheduleProposals[0].teacherId ? 'OFFER' : 'REQUEST' }),
        ...(student
          ? {
            studentReference: student.telegramId?.toString() ?? student.id,
            studentDisplayName: student.displayName ?? student.telegramName ??
              (student.telegramUsername ? `@${student.telegramUsername}` : null),
            studentAvatarUrl: student.telegramAvatarUrl,
          }
          : { cancellationChargeApplies: sameLessonDay(now, slot.startsAt, slot.timeZone) }),
      }));
    },
  };
}
