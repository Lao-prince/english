import { ReschedulePanel } from './ReschedulePanel';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, EmptyState, Field, Icon, IconButton, LoadingState, Notice, Panel } from './ui';
import { LessonMoves, type LessonMove } from './LessonMoves';
import { StudentAvatar } from './StudentAvatar';
import { apiMessage } from './apiMessage';
import { LessonTime } from './LessonTime';
import { LessonCalendar, localDateKey, shiftDay, startOfWeek, type CalendarMarker } from './LessonCalendar';

type Slot = { id: string; startsAt: string; endsAt: string; timeZone: string };
type Booking = Pick<Slot, 'id' | 'startsAt' | 'endsAt'> & {
  slotId: string; studentReference?: string; studentDisplayName?: string | null; cancellationChargeApplies?: boolean;
  moves?: LessonMove[];
  reschedulePending?: 'OFFER' | 'REQUEST';
  studentAvatarUrl?: string | null;
};
const endpoint = '/api/schedule/slots';
const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const viewerZoneLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: viewerZone, timeZoneName: 'longGeneric' })
  .formatToParts().find(({ type }) => type === 'timeZoneName')?.value ?? viewerZone;
const display = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const fullDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full' });
const keyFor = (entry: Slot | Booking) => localDateKey(new Date(entry.startsAt));

function groupByDay<T extends Slot | Booking>(entries: T[]) {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const key = keyFor(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups];
}

export function Schedule({ teacher, token, view, todayRequest }: {
  teacher: boolean; token: string; view: 'schedule' | 'lessons' | 'students' | 'subscription'; todayRequest: number;
}) {
  const [linkedMove] = useState(() => {
    if (teacher) return null;
    const data = window.Telegram?.WebApp?.initData ?? '';
    const parts = new URLSearchParams(data).get('start_param')?.split('_');
    if (parts?.length !== 4 || parts[0] !== 'move' ||
        !parts.slice(1).every((part) => /^[a-f0-9-]{36}$/.test(part))) return null;
    return { bookingId: parts[1], proposalId: parts[2], slotId: parts[3] };
  });
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [selected, setSelected] = useState<{ slotId: string; requestId: string } | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [reopenSlot, setReopenSlot] = useState(false);
  const [moving, setMoving] = useState<string | null>(linkedMove?.bookingId ?? null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [slotDay, setSlotDay] = useState(() => new Date());
  const [lessonDay, setLessonDay] = useState(() => new Date());
  const [startTime, setStartTime] = useState('');
  const [showPublisher, setShowPublisher] = useState(false);
  const publisher = useRef<HTMLDialogElement>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => {
    if (!todayRequest) return;
    setLessonDay(new Date());
  }, [todayRequest]);
  useEffect(() => {
    if (view !== 'schedule') publisher.current?.close();
  }, [view]);
  const day = view === 'lessons' ? lessonDay : slotDay;
  const todayKey = localDateKey(new Date());
  const dayKey = localDateKey(day);
  const slotGroups = groupByDay(slots?.filter((entry) => teacher ? keyFor(entry) === dayKey : keyFor(entry) >= dayKey) ?? []);
  const weekStart = startOfWeek(day);
  const weekStartKey = localDateKey(weekStart);
  const nextWeekKey = localDateKey(shiftDay(weekStart, 7));
  const weekBookings = bookings?.filter((entry) => keyFor(entry) >= weekStartKey && keyFor(entry) < nextWeekKey);
  const visibleBookings = teacher ? weekBookings : bookings;
  const dayPriority = (key: string) => !teacher && key === todayKey ? 0 : key === dayKey ? 1 : 2;
  const bookingGroups = groupByDay(visibleBookings ?? []).sort(([left], [right]) => dayPriority(left) - dayPriority(right));
  const calendarVisible = view === 'lessons' || view === 'schedule';
  const needsReply = (booking: Booking) => booking.reschedulePending === (teacher ? 'REQUEST' : 'OFFER');
  const markers = new Map<string, Set<CalendarMarker>>();
  function markDate(entry: Slot | Booking, marker: CalendarMarker) {
    const key = keyFor(entry);
    const dayMarkers = markers.get(key) ?? new Set<CalendarMarker>();
    dayMarkers.add(marker);
    markers.set(key, dayMarkers);
  }
  if (view === 'lessons') {
    for (const booking of bookings ?? []) {
      markDate(booking, 'lesson');
      if (needsReply(booking)) markDate(booking, 'action');
    }
  } else if (view === 'schedule') {
    for (const slot of slots ?? []) markDate(slot, 'availability');
  }
  const nextTeacherSlot = teacher && slots?.find((entry) => keyFor(entry) > dayKey);

  useEffect(() => {
    if (view === 'students' || view === 'subscription') return;
    const controller = new AbortController();
    const options = { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal };
    Promise.all([fetch(endpoint, options), fetch('/api/schedule/bookings', options)])
      .then(async ([available, upcoming]) => {
        if (!available.ok || !upcoming.ok) throw new Error();
        const [slotList, bookingList] = await Promise.all([available.json(), upcoming.json()]);
        if (!controller.signal.aborted) {
          setSlots(slotList);
          setBookings(bookingList);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Не удалось загрузить расписание. Обновите его и попробуйте снова.');
      });
    return () => controller.abort();
  }, [revision, token, view]);

  async function mutate(url: string, body?: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const headers = new Headers({ Authorization: `Bearer ${token}` });
      if (body) headers.set('Content-Type', 'application/json');
      const response = await fetch(url, { method: 'POST', headers, body: body && JSON.stringify(body) });
      if (!response.ok) {
        setError(await apiMessage(response, 'Не удалось сохранить изменения. Попробуйте ещё раз.'));
        if (response.status === 409) setRevision((value) => value + 1);
        return null;
      }
      setRevision((value) => value + 1);
      return response;
    } catch {
      setError('Нет связи с сервером. Попробуйте ещё раз.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = `${dayKey}T${startTime}`;
    const local = new Date(start);
    const pad = (value: number) => String(value).padStart(2, '0');
    const calendar = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}T${pad(local.getHours())}:${pad(local.getMinutes())}`;
    if (calendar !== start || !Number.isFinite(local.getTime())) {
      setError('Укажите корректные дату и время.');
      return;
    }

    const details = { startsAt: local.toISOString(), durationMinutes: 60, timeZone: viewerZone };
    const key = JSON.stringify(details);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    if (await mutate(endpoint, { id: pending.current.id, ...details })) {
      pending.current = null;
      setStartTime('');
      setShowPublisher(false);
      publisher.current?.close();
      setNotice('Время открыто для записи.');
    }
  }

  async function teacherCancel(event: FormEvent<HTMLFormElement>, bookingId: string) {
    event.preventDefault();
    const response = await mutate(`/api/schedule/bookings/${bookingId}/teacher-cancel`, {
      reopenSlot, reason: cancellationReason.trim() || undefined,
    });
    if (!response) return;
    const result: { reopenedSlot: boolean } = await response.json();
    setCancelling(null);
    setNotice(result.reopenedSlot ? 'Урок отменён. Время снова доступно для записи.' : 'Урок отменён. Время закрыто для записи.');
  }

  return (
    <section className="schedule-stack" hidden={!calendarVisible} aria-label="Расписание уроков">
      <div className="section-tools">
        <p className="muted">Часовой пояс: <strong>{viewerZoneLabel}</strong></p>
        <IconButton icon="refresh" label="Обновить расписание" variant="quiet" onClick={() => {
          setError('');
          setRevision((value) => value + 1);
        }} />
      </div>
      <LessonCalendar key={`${view}-${todayRequest}`} selected={day} onSelect={view === 'lessons' ? setLessonDay : setSlotDay} markers={markers}
        weekOnly={teacher && view === 'lessons'} />
      {error && !showPublisher && <Notice tone="danger">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="schedule-stack" hidden={view !== 'schedule'}>
        {teacher && <div className="actions">
          <Button variant="primary" aria-haspopup="dialog" aria-controls="slot-publisher" onClick={() => {
            setError('');
            publisher.current?.showModal();
            setShowPublisher(true);
          }}><Icon name="plus" />Добавить время</Button>
        </div>}
        {teacher && <dialog ref={publisher} id="slot-publisher" className="slot-dialog" aria-labelledby="slot-dialog-title"
          onCancel={(event) => { if (busy) event.preventDefault(); }}
          onClose={() => setShowPublisher(false)}>
          <Panel className="slot-form">
            <h2 id="slot-dialog-title">Открыть запись</h2>
            <p className="muted">{fullDay.format(slotDay)}</p>
            {showPublisher && error && <Notice tone="danger">{error}</Notice>}
            <form onSubmit={publish}>
              <fieldset disabled={busy} className="form-stack">
                <Field label="Время начала">
                  <input type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} />
                </Field>
                <p className="muted">Урок длится 1 час.</p>
                <div className="actions">
                  <Button variant="primary" type="submit">Открыть запись</Button>
                  <Button variant="quiet" onClick={() => publisher.current?.close()}>Закрыть</Button>
                </div>
              </fieldset>
            </form>
          </Panel>
        </dialog>}
        <section aria-labelledby="availability-heading" className="list-section">
          <h2 id="availability-heading">Свободное время</h2>
          {slots === null && !error && <LoadingState label="Загружаем расписание…" />}
          {slots && !slotGroups.some(([key]) => key === dayKey) && <EmptyState icon="schedule" title="На эту дату нет свободного времени">
            {teacher ? 'Можно открыть запись на выбранную дату.' : 'Выберите другой день в календаре.'}
          </EmptyState>}
          {slotGroups.map(([key, daySlots]) => (
            <section key={key} className="agenda-group">
              <h3 className="agenda-date">{key === todayKey ? 'Сегодня' : fullDay.format(new Date(daySlots[0].startsAt))}</h3>
              <ul className="lesson-cards">{daySlots.map((slot) => (
                <li key={slot.id} className="item-row lesson-card">
                  <p className="slot-time"><LessonTime {...slot} stacked /></p>
                  {teacher ? <Button variant="quiet" disabled={busy}
                    aria-label={`Закрыть запись на ${display.format(new Date(slot.startsAt))}`}
                    onClick={() => void mutate(`${endpoint}/${slot.id}/close`)}>Закрыть</Button>
                    : selected?.slotId === slot.id ? (
                      <div className="actions">
                        <Button variant="primary" disabled={busy} onClick={async () => {
                          if (await mutate(`${endpoint}/${slot.id}/book?requestId=${selected.requestId}`)) {
                            setSelected(null);
                            setNotice('Вы записаны на урок.');
                          }
                        }}>Подтвердить запись</Button>
                        <Button variant="quiet" disabled={busy} onClick={() => setSelected(null)}>Назад</Button>
                      </div>
                    ) : <Button variant="primary" disabled={busy}
                      aria-label={`Записаться на урок на ${display.format(new Date(slot.startsAt))}`}
                      onClick={() => {
                        setSelected({ slotId: slot.id, requestId: crypto.randomUUID() });
                        setNotice('');
                        setError('');
                      }}>Записаться <Icon name="arrow" /></Button>}
                </li>
              ))}</ul>
            </section>
          ))}
        </section>
      </div>
      <section aria-label="Предстоящие записи" className="list-section" hidden={view !== 'lessons'}>
        {bookings === null && !error && <LoadingState label="Загружаем уроки…" />}
        {!teacher && !!visibleBookings?.length && !bookingGroups.some(([key]) => key === todayKey) &&
          <section className="agenda-group">
            <h3 className="agenda-date">Сегодня</h3>
            <p className="muted">Предстоящих занятий нет.</p>
          </section>}
        {!!visibleBookings?.length && (teacher || dayKey !== todayKey) && !bookingGroups.some(([key]) => key === dayKey) &&
          <p className="muted">На выбранный день уроков нет.</p>}
        {visibleBookings?.length === 0 && <EmptyState icon="lessons" title={teacher ? 'На этой неделе нет предстоящих уроков' : 'Предстоящих занятий пока нет'}>
          {teacher ? 'Свободное время можно добавить в разделе «Слоты».' : 'Свободное время можно посмотреть в разделе «Запись».'}
        </EmptyState>}
        {bookingGroups.map(([key, group]) => (
          <section key={key} className="agenda-group">
            <h3 className="agenda-date">{key === todayKey ? 'Сегодня' : fullDay.format(new Date(group[0].startsAt))}</h3>
            <ul className="lesson-cards">{group.map((booking) => (
              <li key={booking.id} className="item-row lesson-row lesson-card lesson-card--booked">
                <div className="agenda-event">
                  <p className="agenda-time"><LessonTime {...booking} stacked /></p>
                  <div className="lesson-card-main">
                    {teacher ? <StudentAvatar name={booking.studentDisplayName} url={booking.studentAvatarUrl} /> :
                      <span className="icon-tile"><Icon name="lessons" /></span>}
                    <div>
                      <p className="item-title">{booking.studentDisplayName ?? 'Урок английского'}</p>
                      {booking.studentReference && !booking.studentDisplayName && <p className="muted">ID ученика: {booking.studentReference}</p>}
                    </div>
                  </div>
                </div>
                {needsReply(booking) && <p className="agenda-action">
                  {teacher ? 'Ученик просит перенести урок' : 'Преподаватель предложил новое время'}
                </p>}
                {teacher && (cancelling === booking.id ? (
                  <form className="confirmation" onSubmit={(event) => void teacherCancel(event, booking.id)}>
                    <p>Урок будет отменён без списания занятия у ученика.</p>
                    <Field label="Причина для ученика (необязательно)">
                      <textarea maxLength={200} rows={2} value={cancellationReason} disabled={busy}
                        onChange={(event) => setCancellationReason(event.target.value)} />
                    </Field>
                    <label className="actions">
                      <input type="checkbox" checked={reopenSlot} disabled={busy}
                        onChange={(event) => setReopenSlot(event.target.checked)} />
                      Снова открыть время для записи
                    </label>
                    <div className="actions">
                      <Button type="submit" variant="danger" disabled={busy}>Подтвердить отмену</Button>
                      <Button variant="quiet" disabled={busy} onClick={() => setCancelling(null)}>Оставить урок</Button>
                    </div>
                  </form>
                ) : moving !== booking.id && <div className="actions">
                  <Button variant="quiet" disabled={busy} onClick={() => {
                    setMoving(booking.id);
                    setCancelling(null);
                    setNotice('');
                    setError('');
                  }}>{booking.reschedulePending === 'REQUEST' ? 'Запрос на перенос' : 'Предложить перенос'}</Button>
                  <Button variant="quiet" disabled={busy} onClick={() => {
                    setMoving(null);
                    setCancelling(booking.id);
                    setCancellationReason('');
                    setReopenSlot(false);
                    setNotice('');
                    setError('');
                  }}>Отменить урок</Button>
                </div>)}
                {!teacher && moving !== booking.id && cancelling !== booking.id && (
                  <Button variant={booking.reschedulePending === 'OFFER' ? 'primary' : 'quiet'}
                    onClick={() => { setMoving(booking.id); setCancelling(null); }}>
                    {booking.reschedulePending === 'OFFER' ? 'Выбрать новое время' : 'Запросить перенос'}
                  </Button>
                )}
                {moving === booking.id && <ReschedulePanel key={booking.id} teacher={teacher} token={token}
                  preferred={linkedMove?.bookingId === booking.id ? linkedMove : undefined}
                  bookingId={booking.id} slots={slots ?? []} close={() => setMoving(null)}
                  changed={(message, startsAt) => {
                    setMoving(null);
                    if (startsAt) setLessonDay(new Date(startsAt));
                    setNotice(message);
                    setRevision((value) => value + 1);
                  }} />}
                {!teacher && (cancelling === booking.id ? (
                  <div className="confirmation">
                    <Notice tone={booking.cancellationChargeApplies ? 'warning' : 'info'}>
                      {booking.cancellationChargeApplies
                        ? 'По времени преподавателя урок уже сегодня. При отмене он будет считаться оплаченным.'
                        : 'До дня урока по времени преподавателя отмена бесплатна.'}
                    </Notice>
                    <div className="actions">
                      <Button variant="danger" disabled={busy} onClick={async () => {
                        const response = await mutate(`/api/schedule/bookings/${booking.id}/cancel`, {
                          acceptSameDayCharge: booking.cancellationChargeApplies === true,
                        });
                        if (response) {
                          const { chargeApplies }: { chargeApplies: boolean } = await response.json();
                          setCancelling(null);
                          setNotice(chargeApplies
                            ? 'Урок отменён. Отмена отмечена как платная.'
                            : 'Урок отменён без списания.');
                        }
                      }}>{booking.cancellationChargeApplies ? 'Отменить со списанием' : 'Подтвердить отмену'}</Button>
                      <Button variant="quiet" disabled={busy} onClick={() => setCancelling(null)}>Оставить урок</Button>
                    </div>
                  </div>
                ) : <Button variant="quiet" disabled={busy}
                  aria-label={`Отменить урок на ${display.format(new Date(booking.startsAt))}`}
                  onClick={() => { setMoving(null); setCancelling(booking.id); setNotice(''); setError(''); }}>Отменить урок</Button>)}
                {!!booking.moves?.length && <LessonMoves moves={booking.moves} />}
              </li>
            ))}</ul>
          </section>
        ))}
      </section>
      {view === 'schedule' && nextTeacherSlot && !slotGroups.length && (
        <Button onClick={() => setSlotDay(new Date(nextTeacherSlot.startsAt))}>
          Перейти к дате со свободным временем <Icon name="arrow" />
        </Button>
      )}
    </section>
  );
}
