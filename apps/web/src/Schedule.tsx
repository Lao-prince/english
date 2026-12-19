import { ReschedulePanel } from './ReschedulePanel';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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

function dismissLessonMenu(button: HTMLButtonElement) {
  const menu = button.closest('details');
  if (!menu) return;
  menu.open = false;
  menu.querySelector('summary')?.focus();
}

function LessonActionDialog({ title, children, close, busy }: {
  title: string; children: ReactNode; close: () => void; busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="slot-dialog lesson-action-dialog" aria-label={title} onCancel={(event) => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <Panel>
      <h2>{title}</h2>
      {children}
    </Panel>
  </dialog>;
}
const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const viewerZoneLabel = viewerZone === 'Europe/Moscow' ? 'Москва' : new Intl.DateTimeFormat('ru-RU', { timeZone: viewerZone, timeZoneName: 'longGeneric' })
  .formatToParts().find(({ type }) => type === 'timeZoneName')?.value ?? viewerZone;
const display = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const fullDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full' });
const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long' });
const datedWeekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', month: 'long', day: 'numeric' });
type StudentOption = { id: string; displayName: string | null; telegramName: string | null; telegramUsername: string | null };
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

export function Schedule({ teacher, token, view, refreshRequest, onRefresh }: {
  teacher: boolean; token: string; view: 'schedule' | 'lessons' | 'students' | 'subscription';
  refreshRequest: number; onRefresh: () => void;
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
  const [requestedDates, setRequestedDates] = useState<Set<string>>(() => new Set());
  const [formDate, setFormDate] = useState('');
  const [studentId, setStudentId] = useState('');
  const [repeat, setRepeat] = useState(false);
  const [students, setStudents] = useState<StudentOption[] | null>(null);
  const [showPublisher, setShowPublisher] = useState(false);
  const publisher = useRef<HTMLDialogElement>(null);
  const scheduleRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      for (const menu of scheduleRoot.current?.querySelectorAll<HTMLDetailsElement>('.lesson-actions[open]') ?? []) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);
  const pending = useRef<{ key: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!refreshRequest) return;
    setError('');
    const today = new Date();
    setSlotDay(today);
    setLessonDay(today);
  }, [refreshRequest]);
  useEffect(() => {
    publisher.current?.close();
  }, [view]);
  useEffect(() => {
    if (!teacher || !showPublisher) return;
    const controller = new AbortController();
    fetch('/api/students', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result: StudentOption[] = await response.json();
        if (!controller.signal.aborted) setStudents(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Не удалось загрузить список учеников. Откройте форму ещё раз.');
      });
    return () => controller.abort();
  }, [teacher, showPublisher, token]);
  const day = view === 'lessons' ? lessonDay : slotDay;
  const todayKey = localDateKey(new Date());
  const endOfCurrentWeek = localDateKey(shiftDay(startOfWeek(new Date()), 7));
  const dayKey = localDateKey(day);
  const slotGroups = groupByDay(slots?.filter((entry) => teacher ? keyFor(entry) === dayKey : keyFor(entry) >= dayKey) ?? []);
  const weekStart = startOfWeek(day);
  const weekStartKey = localDateKey(weekStart);
  const nextWeekKey = localDateKey(shiftDay(weekStart, 7));
  const weekBookings = bookings?.filter((entry) => keyFor(entry) >= weekStartKey && keyFor(entry) < nextWeekKey);
  const visibleBookings = teacher ? weekBookings : bookings;
  const lessonColors = new Map((bookings ?? []).map(({ id }, index) => [id, index % 3]));
  const dayPriority = (key: string) => !teacher && key === todayKey ? 0 : key === dayKey ? 1 : 2;
  const bookingGroups = groupByDay(visibleBookings ?? []).sort(([left], [right]) => dayPriority(left) - dayPriority(right));
  const calendarVisible = view === 'lessons' || view === 'schedule';
  const needsReply = (booking: Booking) => booking.reschedulePending === (teacher ? 'REQUEST' : 'OFFER');
  const markers = new Map<string, Set<CalendarMarker>>();
  const lessonColorsByDate = new Map<string, number[]>();
  function markDate(entry: Slot | Booking, marker: CalendarMarker) {
    const key = keyFor(entry);
    const dayMarkers = markers.get(key) ?? new Set<CalendarMarker>();
    dayMarkers.add(marker);
    markers.set(key, dayMarkers);
  }
  if (view === 'lessons') {
    for (const booking of bookings ?? []) {
      markDate(booking, 'lesson');
      const key = keyFor(booking);
      const colors = lessonColorsByDate.get(key) ?? [];
      colors.push(lessonColors.get(booking.id) ?? 0);
      lessonColorsByDate.set(key, colors);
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
  }, [revision, refreshRequest, token, view]);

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
    if (busy) return;
    const count = repeat ? Number(new FormData(event.currentTarget).get('weeks')) : 1;
    if (repeat && (!studentId || !Number.isInteger(count) || count < 2 || count > 12)) return;
    const first = new Date(`${formDate}T12:00`);
    const pad = (value: number) => String(value).padStart(2, '0');
    const dates: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const start = `${localDateKey(shiftDay(first, index * 7))}T${startTime}`;
      const local = new Date(start);
      const clock = `${pad(local.getHours())}:${pad(local.getMinutes())}`;
      if (!Number.isFinite(local.getTime()) || `${localDateKey(local)}T${clock}` !== start || local <= new Date()) {
        setError('Выберите будущее время, доступное в вашем часовом поясе во все даты.');
        return;
      }
      dates.push(local.toISOString());
    }
    const key = JSON.stringify([studentId, viewerZone, dates]);
    if (pending.current?.key !== key) pending.current = { key, ids: dates.map(() => crypto.randomUUID()) };
    const { ids } = pending.current;
    const lessons = dates.map((startsAt, index) => ({ id: ids[index], startsAt }));
    const response = studentId
      ? await mutate('/api/schedule/bookings/weekly', { studentId, timeZone: viewerZone, lessons })
      : await mutate(endpoint, { ...lessons[0], durationMinutes: 60, timeZone: viewerZone });
    if (response) {
      pending.current = null;
      setStartTime('');
      setSlotDay(first);
      setLessonDay(first);
      setShowPublisher(false);
      publisher.current?.close();
      setNotice(studentId ? (repeat ? 'Серия занятий назначена.' : 'Занятие назначено.') : 'Время открыто для записи.');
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
    <section ref={scheduleRoot} className="schedule-stack" hidden={!calendarVisible} aria-label="Расписание уроков">
      <div className="schedule-desktop-refresh">
        <IconButton icon="refresh" label="Обновить расписание" variant="quiet" onClick={onRefresh} />
      </div>
      <LessonCalendar key={`${view}-${refreshRequest}`} selected={day} onSelect={view === 'lessons' ? setLessonDay : setSlotDay}
        markers={markers} lessonColorsByDate={lessonColorsByDate} zoneLabel={viewerZoneLabel} />
      {error && !showPublisher && <Notice tone="danger">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
        {teacher && calendarVisible && <div className="actions">
          <Button variant="primary" aria-haspopup="dialog" aria-controls="slot-publisher" onClick={() => {
            setError('');
            setFormDate(localDateKey(day));
            setStudentId('');
            setRepeat(false);
            publisher.current?.showModal();
            setShowPublisher(true);
          }}><Icon name="plus" />Добавить занятие</Button>
        </div>}
        {teacher && <dialog ref={publisher} id="slot-publisher" className="slot-dialog" aria-labelledby="slot-dialog-title"
          onCancel={(event) => { if (busy) event.preventDefault(); }}
          onClose={() => setShowPublisher(false)}>
          <Panel className="slot-form">
            <h2 id="slot-dialog-title">Новое занятие</h2>
            {showPublisher && error && <Notice tone="danger">{error}</Notice>}
            <form onSubmit={publish}>
              <fieldset disabled={busy} className="form-stack">
                <Field label="Дата">
                  <input type="date" required min={todayKey} value={formDate} onChange={(event) => setFormDate(event.target.value)} />
                </Field>
                <Field label="Время начала">
                  <input type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} />
                </Field>
                <p className="muted">Продолжительность · 1 час</p>
                <Field label="Кому назначить">
                  <select value={studentId} onChange={(event) => { setStudentId(event.target.value); setRepeat(false); }}>
                    <option value="">Открыть для записи</option>
                    {students?.map((student) => <option key={student.id} value={student.id}>
                      {student.displayName || student.telegramName || student.telegramUsername || student.id}
                    </option>)}
                  </select>
                </Field>
                <Field label="Повтор">
                  <select value={repeat ? 'weekly' : 'once'} disabled={!studentId}
                    onChange={(event) => setRepeat(event.target.value === 'weekly')}>
                    <option value="once">Без повтора</option>
                    <option value="weekly">Каждую неделю</option>
                  </select>
                </Field>
                {repeat && <Field label="Количество недель">
                  <input name="weeks" type="number" min="2" max="12" defaultValue="4" required />
                </Field>}
                <div className="actions">
                  <Button variant="primary" type="submit">{studentId ? 'Назначить' : 'Открыть запись'}</Button>
                  <Button variant="quiet" onClick={() => publisher.current?.close()}>Закрыть</Button>
                </div>
              </fieldset>
            </form>
          </Panel>
        </dialog>}
      <div className="schedule-stack" hidden={view !== 'schedule'}>
        <section aria-labelledby="availability-heading" className="list-section">
          <h2 id="availability-heading">Свободное время</h2>
          {slots === null && !error && <LoadingState label="Загружаем расписание…" />}
          {slots && !slotGroups.some(([key]) => key === dayKey) && (
            <div className="list-section">
              <EmptyState icon="schedule" title="На эту дату нет свободного времени">
                {teacher ? 'Можно открыть запись на выбранную дату.' :
                  dayKey < todayKey ? 'Выберите другую дату.' : 'Выберите другую дату или предложите занятие преподавателю.'}
              </EmptyState>
              {!teacher && dayKey >= todayKey && <Button variant="primary" disabled={busy || requestedDates.has(dayKey)}
                onClick={async () => {
                  if (await mutate('/api/schedule/lesson-requests', { date: dayKey, timeZone: viewerZone })) {
                    setRequestedDates((dates) => new Set(dates).add(dayKey));
                    setNotice('Предложение поставлено в очередь на отправку преподавателю.');
                  }
                }}>
                {requestedDates.has(dayKey) ? 'Предложение принято' : 'Предложить занятие на этот день'}
              </Button>}
            </div>
          )}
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
            <h3 className="agenda-date">{key === todayKey ? 'Сегодня' :
              (key < endOfCurrentWeek ? weekday : datedWeekday).format(new Date(group[0].startsAt))}</h3>
            <ul className="lesson-cards">{group.map((booking) => (
              <li key={booking.id} data-lesson-color={lessonColors.get(booking.id)}
                className={`item-row lesson-row lesson-card lesson-card--booked${teacher ? '' : ' lesson-row--student'}`}>
                <div className="agenda-event">
                  <p className="agenda-time"><LessonTime {...booking} stacked /></p>
                  {teacher && <div className="lesson-card-main">
                    <StudentAvatar name={booking.studentDisplayName} url={booking.studentAvatarUrl} />
                    <div>
                      {booking.studentDisplayName && <p className="item-title">{booking.studentDisplayName}</p>}
                      {booking.studentReference && !booking.studentDisplayName && <p className="muted">ID ученика: {booking.studentReference}</p>}
                    </div>
                  </div>}
                </div>
                {needsReply(booking) && <p className="agenda-action">
                  {teacher ? 'Ученик просит перенести урок' : 'Преподаватель предложил новое время'}
                </p>}
                {view === 'lessons' && teacher && cancelling === booking.id && (
                  <LessonActionDialog title="Отменить занятие" close={() => setCancelling(null)} busy={busy}>
                  {error && <Notice tone="danger">{error}</Notice>}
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
                  </LessonActionDialog>
                )}
                  <details className="lesson-actions" onToggle={(event) => {
                    if (!event.currentTarget.open) return;
                    const trigger = event.currentTarget.querySelector('summary');
                    if (!trigger) return;
                    const bounds = trigger.getBoundingClientRect();
                    const panel = event.currentTarget.querySelector('.lesson-actions-panel');
                    const height = panel?.getBoundingClientRect().height ?? 0;
                    const viewportTop = window.visualViewport?.offsetTop ?? 0;
                    const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
                    event.currentTarget.dataset.placement = bounds.bottom + height + 4 > viewportBottom && bounds.top - viewportTop >= height + 4 ? 'above' : 'below';
                  }} onKeyDown={(event) => {
                    if (event.key !== 'Escape' || !event.currentTarget.open) return;
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary')?.focus();
                  }}>
                    <summary aria-label={`Действия для урока на ${display.format(new Date(booking.startsAt))}`}>
                      <span className="design-icon design-icon--more" aria-hidden="true" />
                    </summary>
                    <div className="lesson-actions-panel">
                      <Button variant="quiet" disabled={busy} onClick={(event) => {
                        dismissLessonMenu(event.currentTarget);
                        setMoving(booking.id);
                        setCancelling(null);
                        setError('');
                        setNotice('');
                      }}>
                        {teacher ? (booking.reschedulePending === 'REQUEST' ? 'Запрос на перенос' : 'Предложить перенос') :
                          booking.reschedulePending === 'OFFER' ? 'Выбрать новое время' : 'Запрос на перенос'}
                      </Button>
                      <Button variant="quiet" className="lesson-cancel-action" disabled={busy}
                        onClick={(event) => {
                          dismissLessonMenu(event.currentTarget);
                          setMoving(null);
                          setCancelling(booking.id);
                          setCancellationReason('');
                          setReopenSlot(false);
                          setNotice('');
                          setError('');
                        }}>Отменить</Button>
                    </div>
                  </details>
                {view === 'lessons' && moving === booking.id && <LessonActionDialog
                  title={teacher ? 'Перенос занятия' : booking.reschedulePending === 'OFFER' ? 'Выбрать новое время' : 'Запрос на перенос'}
                  close={() => setMoving(null)} busy={busy}>
                  <ReschedulePanel key={booking.id} teacher={teacher} token={token}
                  preferred={linkedMove?.bookingId === booking.id ? linkedMove : undefined}
                  bookingId={booking.id} slots={slots ?? []} close={() => setMoving(null)}
                  changed={(message, startsAt) => {
                    setMoving(null);
                    if (startsAt) setLessonDay(new Date(startsAt));
                    setNotice(message);
                    setRevision((value) => value + 1);
                  }} />
                </LessonActionDialog>}
                {view === 'lessons' && !teacher && cancelling === booking.id && (
                  <LessonActionDialog title="Отменить занятие" close={() => setCancelling(null)} busy={busy}>
                  <div className="confirmation">
                    {error && <Notice tone="danger">{error}</Notice>}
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
                  </LessonActionDialog>
                )}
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
