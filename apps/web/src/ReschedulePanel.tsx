import { useEffect, useRef, useState } from 'react';
import { apiMessage } from './apiMessage';
import { Button, Field, LoadingState, Notice } from './ui';

type Slot = { id: string; startsAt: string };
type Proposal = { id: string; note: string | null; options: (Slot & { available: boolean })[] };
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

export function ReschedulePanel({ bookingId, teacher, token, slots, close, changed, preferred }: {
  bookingId: string; teacher: boolean; token: string; slots: Slot[];
  close: () => void; changed: (message: string, startsAt?: string) => void;
  preferred?: { proposalId: string; slotId: string };
}) {
  const endpoint = `/api/schedule/bookings/${bookingId}/proposal`;
  const [proposal, setProposal] = useState<Proposal | null | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [timeZone, setTimeZone] = useState('');
  const [reopenPreviousSlot, setReopen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const pending = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data: { proposal: Proposal | null; timeZone: string } = await response.json();
        if (!controller.signal.aborted) {
          setProposal(data.proposal);
          setTimeZone(data.timeZone);
        }
      }).catch(() => {
        if (!controller.signal.aborted) setError('Не удалось загрузить варианты переноса.');
      });
    return () => controller.abort();
  }, [endpoint, revision, token]);

  async function send(slotId?: string) {
    const body = teacher ? { slotIds: selected, reopenPreviousSlot } : { note: note.trim() };
    const key = JSON.stringify(body);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const response = await fetch(slotId ? `${endpoint}/accept` : endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(slotId ? { proposalId: proposal?.id, slotId } : { ...body, requestId: pending.current.id }),
      });
      if (!response.ok) {
        setError(await apiMessage(response, 'Не удалось сохранить перенос.'));
        if (response.status === 409) setRevision((value) => value + 1);
        return;
      }
      if (slotId) {
        const result: { toStartsAt: string } = await response.json();
        changed('Новое время подтверждено.', result.toStartsAt);
      } else {
        changed(teacher ? 'Варианты отправлены ученику.' : 'Пожелание отправлено преподавателю.');
      }
    } catch {
      setError('Нет связи с сервером. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="confirmation" aria-label="Согласование переноса">
    {error && <Notice tone="danger">{error}</Notice>}
    {proposal === undefined && !error && <LoadingState label="Загружаем варианты…" />}
    {proposal === undefined && error && <Button onClick={() => { setError(''); setRevision((value) => value + 1); }}>Загрузить снова</Button>}
    {proposal?.note && <p className="muted">Пожелание ученика: {proposal.note}</p>}
    {!!proposal?.options.length && <>
      <p className="item-title">{teacher ? 'Предложенные варианты' : 'Выберите подходящее время'}</p>
      <ul className="lesson-cards">
        {proposal.options.map((slot) => <li className="section-tools" key={slot.id}>
          <span>{date.format(new Date(slot.startsAt))}</span>
          {!teacher && <Button variant={preferred?.proposalId === proposal.id && preferred.slotId === slot.id ? 'primary' : 'secondary'}
            disabled={busy || !slot.available} onClick={() => void send(slot.id)}>
            {slot.available ? 'Выбрать' : 'Время недоступно'}
          </Button>}
        </li>)}
      </ul>
    </>}
    {proposal !== undefined && <form className="confirmation" onSubmit={(event) => {
      event.preventDefault();
      void send();
    }}>
      {teacher ? <>
        <fieldset disabled={busy}>
          <legend>Предложите до пяти свободных слотов</legend>
          {slots.length ? <div className="reschedule-options">
            {slots.map((slot) => <label key={slot.id} className="section-tools">
              <time className="slot-time" dateTime={slot.startsAt}>{date.format(new Date(slot.startsAt))}</time>
              <input type="checkbox" checked={selected.includes(slot.id)}
                disabled={selected.length === 5 && !selected.includes(slot.id)}
                onChange={(event) => setSelected(event.target.checked
                  ? [...selected, slot.id] : selected.filter((id) => id !== slot.id))} />
            </label>)}
          </div> : <p className="muted">Свободных слотов нет. Добавьте их в разделе «Слоты».</p>}
        </fieldset>
        <label className="actions"><input type="checkbox" checked={reopenPreviousSlot}
          disabled={busy} onChange={(event) => setReopen(event.target.checked)} />Открыть прежнее время после подтверждения</label>
      </> : <Field label={proposal?.options.length ? 'Нужны другие варианты?' : 'Когда вам удобно?'}>
        <textarea required maxLength={600} rows={3} value={note} disabled={busy}
          placeholder="Например: в субботу после 14:00 или в любой день, кроме понедельника, после 18:00"
          onChange={(event) => setNote(event.target.value)} />
      </Field>}
      {!teacher && timeZone && <p className="muted">Укажите время по часовому поясу урока ({timeZone}) или назовите свой.</p>}
      <p className="muted">Пока новое время не подтверждено, прежняя запись действует.</p>
      <Button type="submit" variant="primary" disabled={busy || (teacher ? !selected.length : !note.trim())}>
        {teacher ? 'Отправить варианты' : 'Отправить пожелание'}
      </Button>
    </form>}
    <Button variant="quiet" disabled={busy} onClick={close}>Закрыть</Button>
  </section>;
}
