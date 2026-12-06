const dateKey = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', month: '2-digit', day: '2-digit' });
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const full = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

export function LessonTime({ startsAt, endsAt, stacked }: { startsAt: string; endsAt: string; stacked?: boolean }) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (stacked && dateKey.format(start) === dateKey.format(end)) {
    return <span className="time-stack">
      <time dateTime={startsAt}>{clock.format(start)}</time>
      <span className="sr-only"> — </span>
      <time dateTime={endsAt}>{clock.format(end)}</time>
    </span>;
  }
  return <time dateTime={startsAt}>{dateKey.format(start) === dateKey.format(end)
    ? clock.formatRange(start, end) : full.formatRange(start, end)}</time>;
}
