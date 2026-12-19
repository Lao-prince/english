import { useRef, useState } from 'react';
import { Button } from './ui';

const shortDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' });
const fullDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full' });
const monthLabel = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const weekdays = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

export function localDateKey(value: Date) {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

export function shiftDay(value: Date, days: number) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate() + days, 12);
}

const markerLabels = {
  lesson: 'есть уроки',
  availability: 'есть свободное время',
  action: 'есть перенос, который требует ответа',
};

export type CalendarMarker = keyof typeof markerLabels;

export function startOfWeek(value: Date) {
  return shiftDay(value, -((value.getDay() + 6) % 7));
}

export function LessonCalendar({ selected, onSelect, markers, lessonColorsByDate, zoneLabel }: {
  selected: Date; onSelect: (value: Date) => void; markers: Map<string, Set<CalendarMarker>>;
  lessonColorsByDate: Map<string, number[]>; zoneLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const didSwipe = useRef(false);
  const track = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  const [offset, setOffset] = useState(0);
  const todayKey = localDateKey(new Date());
  const selectedKey = localDateKey(selected);
  const month = new Date(selected.getFullYear(), selected.getMonth() + monthOffset, 1, 12);
  const title = monthLabel.format(expanded ? month : selected);

  function select(value: Date) {
    onSelect(value);
    setMonthOffset(0);
  }

  function toggleMonth() {
    if (animation.current) return;
    setMonthOffset(0);
    setExpanded(!expanded);
  }

  function movePeriod(direction: -1 | 1) {
    if (expanded) setMonthOffset((value) => value + direction);
    else select(shiftDay(selected, 7 * direction));
  }

  function finishSwipe(direction: -1 | 0 | 1) {
    const element = track.current;
    if (!element || animation.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOffset(0);
      if (direction) movePeriod(direction);
      return;
    }
    const width = element.clientWidth;
    const moving = element.animate([
      { transform: `translateX(${-width + offset}px)` },
      { transform: `translateX(${-width - direction * width}px)` },
    ], { duration: 190, easing: 'ease-out', fill: 'forwards' });
    animation.current = moving;
    void moving.finished.then(() => {
      animation.current = null;
      if (!element.isConnected) return;
      setOffset(0);
      if (direction) movePeriod(direction);
      moving.cancel();
    }, () => { animation.current = null; });
  }

  return (
    <section className="lesson-calendar" aria-label="Календарь занятий">
      <div className="calendar-toolbar">
        <div className="calendar-heading">
          <button type="button" className="calendar-title" aria-expanded={expanded} aria-controls="lesson-calendar-days"
            onClick={toggleMonth}>{title[0].toLocaleUpperCase('ru-RU') + title.slice(1)}</button>
          <p className="muted">Часовой пояс: <strong>{zoneLabel}</strong></p>
        </div>
        <div className="actions calendar-arrows">
          <Button className="calendar-arrow" variant="quiet" aria-label={expanded ? 'Предыдущий месяц' : 'Предыдущая неделя'}
            onClick={() => { if (!animation.current) movePeriod(-1); }}><span className="design-icon design-icon--chevron" aria-hidden="true" /></Button>
          <Button className="calendar-arrow calendar-arrow--next" variant="quiet" aria-label={expanded ? 'Следующий месяц' : 'Следующая неделя'}
            onClick={() => { if (!animation.current) movePeriod(1); }}><span className="design-icon design-icon--chevron" aria-hidden="true" /></Button>
          <Button className="calendar-switch" aria-label={expanded ? 'Показать неделю' : 'Показать месяц'}
            aria-expanded={expanded} aria-controls="lesson-calendar-days" onClick={toggleMonth}>
            <span className="design-icon design-icon--calendar" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="calendar-viewport" id="lesson-calendar-days"
        onTouchStart={(event) => {
          if (animation.current) return;
          didSwipe.current = false;
          const touch = event.touches[0];
          touchStart.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchMove={(event) => {
          const start = touchStart.current;
          if (!start || event.touches.length !== 1) return;
          const x = event.touches[0].clientX - start.x;
          const y = event.touches[0].clientY - start.y;
          if (!didSwipe.current && (Math.abs(x) < 8 || Math.abs(x) < Math.abs(y) * 1.5)) return;
          didSwipe.current = true;
          const width = track.current?.clientWidth ?? 0;
          setOffset(Math.max(-width, Math.min(width, x)));
        }}
        onTouchCancel={() => { touchStart.current = null; if (offset) finishSwipe(0); }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          const end = event.changedTouches[0];
          touchStart.current = null;
          if (!start || !end || event.touches.length) return;
          const x = end.clientX - start.x;
          if (didSwipe.current) finishSwipe(Math.abs(x) < 44 ? 0 : x < 0 ? 1 : -1);
        }}
        onClickCapture={(event) => {
          if (!didSwipe.current || event.detail === 0) return;
          didSwipe.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}>
        <div ref={track} className="calendar-track" style={{ transform: `translateX(calc(-100% + ${offset}px))` }}>
        {[-1, 0, 1].map((period) => {
          const first = expanded ? new Date(month.getFullYear(), month.getMonth() + period, 1, 12)
            : shiftDay(startOfWeek(selected), period * 7);
          const empty = expanded ? (first.getDay() + 6) % 7 : 0;
          const count = expanded ? new Date(first.getFullYear(), first.getMonth() + 1, 0, 12).getDate() : 7;
          return <div key={period} className="calendar-grid" data-expanded={expanded} inert={period !== 0}>
        {expanded && weekdays.map((day) => <span className="calendar-weekday" key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: empty }, (_, index) => <span className="calendar-blank" key={`empty-${index}`} />)}
        {Array.from({ length: count }, (_, index) => {
          const day = shiftDay(first, index);
          const key = localDateKey(day);
          const dayMarkers = [...(markers.get(key) ?? [])];
          const lessonColors = lessonColorsByDate.get(key) ?? [];
          const lessonCount = lessonColors.length;
          return <button key={key} type="button" className="calendar-day" aria-pressed={key === selectedKey}
            data-weekend={day.getDay() === 0 || day.getDay() === 6 || undefined}
            aria-current={key === todayKey ? 'date' : undefined}
            aria-label={[fullDay.format(day), ...dayMarkers.map((marker) =>
              marker === 'lesson' ? `занятий: ${lessonCount}` : markerLabels[marker])].join(', ')}
            onClick={() => select(day)}>
            {!expanded && <span className="calendar-weekday">{shortDay.format(day)}</span>}
            <span className="calendar-number">{day.getDate()}</span>
            <span className="calendar-markers" aria-hidden="true">
              {dayMarkers.map((marker) => marker === 'lesson' ? (
                <span key={marker} className="calendar-lesson-track" data-count={Math.min(lessonCount, 4)}>
                  {lessonColors.slice(0, 4).map((color, index) => <span key={index} data-lesson-color={color} />)}
                </span>
              ) : <span className={`calendar-marker calendar-marker--${marker}`} key={marker} />)}
            </span>
          </button>;
        })}
          </div>;
        })}
        </div>
      </div>
    </section>
  );
}
