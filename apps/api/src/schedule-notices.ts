import type { PrismaClient } from '@prisma/client';
import { sendReminder } from './telegram-reminder.js';

export function scheduleNotices(prisma: PrismaClient, token: string, warn: () => void, botUsername?: string) {
  const bot = botUsername && /^[A-Za-z0-9_]{5,32}$/.test(botUsername) ? botUsername : null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  async function tick() {
    try {
      const now = new Date();
      await prisma.scheduleNotice.updateMany({
        where: { state: 'SENDING', claimedAt: { lt: new Date(now.getTime() - 120_000) } },
        data: { state: 'UNKNOWN' },
      });
      const pending = await prisma.scheduleNotice.findMany({
        where: { state: 'PENDING', nextAttemptAt: { lte: now } },
        orderBy: { nextAttemptAt: 'asc' }, take: 10,
      });
      for (const notice of pending) {
        if (stopped) break;
        const { count } = await prisma.scheduleNotice.updateMany({
          where: { id: notice.id, state: 'PENDING', nextAttemptAt: { lte: now } },
          data: { state: 'SENDING', claimedAt: new Date(), attempts: { increment: 1 } },
        });
        if (!count) continue;
        let buttons: { text: string; url: string }[] | undefined;
        if (notice.id.endsWith(':proposed')) {
          const proposal = await prisma.rescheduleProposal.findUnique({
            where: { id: notice.id.split(':')[0] },
            select: { id: true, bookingId: true, slotIds: true, closedAt: true,
              booking: { select: { cancelledAt: true, slot: { select: { startsAt: true } } } },
            },
          });
          if (!proposal || proposal.closedAt || proposal.booking.cancelledAt || proposal.booking.slot.startsAt <= new Date()) {
            await prisma.scheduleNotice.updateMany({ where: { id: notice.id, state: 'SENDING' }, data: { state: 'SKIPPED' } });
            continue;
          }
          if (bot && proposal.slotIds.length) {
            const options = await prisma.availabilitySlot.findMany({
              where: { id: { in: proposal.slotIds }, closedAt: null, startsAt: { gt: new Date() },
                bookings: { none: { cancelledAt: null } } },
              orderBy: { startsAt: 'asc' }, select: { id: true, startsAt: true, timeZone: true },
            });
            buttons = options.map(({ id, startsAt, timeZone }) => ({
              text: new Intl.DateTimeFormat('ru-RU', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(startsAt),
              url: `https://t.me/${bot}?startapp=move_${proposal.bookingId}_${proposal.id}_${id}`,
            }));
          }
        }
        const recipient = await prisma.user.findUnique({ where: { id: notice.recipientId }, select: { telegramId: true } });
        const result = recipient?.telegramId ? await sendReminder(token, recipient.telegramId, notice.text, fetch, buttons)
          : { state: 'FAILED' as const };
        const nextAttemptAt = result.state === 'PENDING'
          ? new Date(Date.now() + 1000 * result.retrySeconds) : undefined;
        const state = result.state === 'PENDING' && notice.attempts >= 2 ? 'FAILED' : result.state;
        await prisma.scheduleNotice.updateMany({
          where: { id: notice.id, state: 'SENDING' }, data: { state, nextAttemptAt },
        });
      }
    } catch {
      warn();
    } finally {
      if (!stopped) timer = setTimeout(() => { current = tick(); }, 5000).unref();
    }
  }
  let current = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}
