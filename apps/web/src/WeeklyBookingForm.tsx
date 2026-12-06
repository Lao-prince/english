import { useRef, useState, type FormEvent } from 'react';
import { localDateKey, shiftDay } from './LessonCalendar';
import { apiMessage } from './apiMessage';
import { Button, Field, Notice } from './ui';

export function WeeklyBookingForm({ studentId, token, close }: {
  studentId: string; token: string; close: () => void;
}) {
  const [firstDay, setFirstDay] = useState('');
  const [startTime, setStartTime] = useState('');
  const [weeks, setWeeks] = useState('4');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedCount, setSavedCount] = useState(0);
  const pending = useRef<{ key: string; lessons: { id: string; startsAt: string }[] } | null>(null);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || savedCount) return;
    setError('');
    const first = new Date(`${firstDay}T12:00`);
    const dates = Array.from({ length: Number(weeks) }, (_, index) => {
      const local = `${localDateKey(shiftDay(first, index * 7))}T${startTime}`;
      const instant = new Date(local);
      const time = [instant.getHours(), instant.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':');
      return local === `${localDateKey(instant)}T${time}` && Number.isFinite(instant.getTime()) ? instant.toISOString() : null;
    });
    if (dates.some((start) => !start)) {
      setError('Выберите другое время: в одну из дат указанное время недоступно в вашем часовом поясе.');
      return;
    }
    const key = JSON.stringify([timeZone, dates]);
    if (pending.current?.key !== key) {
      pending.current = { key, lessons: dates.flatMap((startsAt) => startsAt ? [{ startsAt, id: crypto.randomUUID() }] : []) };
    }
    setBusy(true);
    try {
      const response = await fetch('/api/schedule/bookings/weekly', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId, timeZone, lessons: pending.current.lessons }),
      });
      if (!response.ok) {
        setError(response.status === 409
          ? 'Не удалось создать серию: проверьте, свободно ли это время во все выбранные недели.'
          : await apiMessage(response, 'Не удалось создать серию занятий.'));
        return;
      }
      const { count }: { count: number } = await response.json();
      setSavedCount(count);
    } catch {
      setError('Нет связи с сервером. Повторите подтверждение с теми же датой и временем.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="confirmation" onSubmit={(event) => void submit(event)}>
    {error && <Notice tone="danger">{error}</Notice>}
    {savedCount ? <Notice tone="success">Создано занятий: {savedCount}. Ученик увидит их в расписании.</Notice> :
      <fieldset className="form-stack" disabled={busy}>
        <p>Занятия будут сразу забронированы за учеником на одно и то же время каждую неделю.</p>
        <Field label="Дата первого занятия">
          <input type="date" required min={localDateKey(new Date())} value={firstDay} onChange={(event) => setFirstDay(event.target.value)} />
        </Field>
        <Field label={`Время начала · ${timeZone}`}>
          <input type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} />
        </Field>
        <Field label="Количество недель">
          <input type="number" required min="2" max="12" value={weeks} onChange={(event) => setWeeks(event.target.value)} />
        </Field>
        <Button type="submit" variant="primary">Забронировать серию</Button>
      </fieldset>}
    <Button variant="quiet" disabled={busy} onClick={close}>Закрыть</Button>
  </form>;
}
