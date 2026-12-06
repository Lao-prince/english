import { useState } from 'react';
import { Button, Icon, IconButton } from './ui';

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
const markerNames = { lesson: 'Урок', availability: 'Свободное время', action: 'Нужен ответ' };

export type CalendarMarker = keyof typeof markerLabels;

export function startOfWeek(value: Date) {
  return shiftDay(value, -((value.getDay() + 6) % 7));
}

export function LessonCalendar({ selected, onSelect, markers, weekOnly }: {
  selected: Date; onSelect: (value: Date) => void; markers: Map<string, Set<CalendarMarker>>; weekOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);
  const today = new Date();
  const todayKey = localDateKey(today);
  const selectedKey = localDateKey(selected);
  const month = new Date(selected.getFullYear(), selected.getMonth() + monthOffset, 1, 12);
  const first = expanded ? month : startOfWeek(selected);
  const empty = expanded ? (month.getDay() + 6) % 7 : 0;
  const count = expanded ? new Date(month.getFullYear(), month.getMonth() + 1, 0, 12).getDate() : 7;
  const visibleMarkers = new Set(
    Array.from({ length: count }, (_, index) => [...(markers.get(localDateKey(shiftDay(first, index))) ?? [])]).flat(),
  );

  function select(value: Date) {
    onSelect(value);
    setMonthOffset(0);
    setExpanded(false);
  }

  return (
    <section className="lesson-calendar" aria-label="Календарь занятий">
      <div className="calendar-toolbar">
        {weekOnly ? <strong>{monthLabel.format(selected)}</strong> :
        <Button variant="quiet" className="calendar-toggle" aria-expanded={expanded} aria-controls="lesson-calendar-days"
          onClick={() => { setMonthOffset(0); setExpanded(!expanded); }}>
          <Icon name="schedule" />
          <span>{monthLabel.format(expanded ? month : selected)}</span>
          <Icon name={expanded ? 'up' : 'down'} />
        </Button>}
        <div className="actions calendar-arrows">
          <IconButton icon="left" label={expanded ? 'Предыдущий месяц' : 'Предыдущая неделя'} variant="quiet"
            onClick={() => expanded ? setMonthOffset((value) => value - 1) : select(shiftDay(selected, -7))} />
          <IconButton icon="right" label={expanded ? 'Следующий месяц' : 'Следующая неделя'} variant="quiet"
            onClick={() => expanded ? setMonthOffset((value) => value + 1) : select(shiftDay(selected, 7))} />
        </div>
      </div>
      <div className="calendar-grid" id="lesson-calendar-days" data-expanded={expanded}>
        {expanded && weekdays.map((day) => <span className="calendar-weekday" key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: empty }, (_, index) => <span key={`empty-${index}`} />)}
        {Array.from({ length: count }, (_, index) => {
          const day = shiftDay(first, index);
          const key = localDateKey(day);
          const dayMarkers = [...(markers.get(key) ?? [])];
          return <button key={key} type="button" className="calendar-day" aria-pressed={key === selectedKey}
            aria-current={key === todayKey ? 'date' : undefined}
            aria-label={[fullDay.format(day), ...dayMarkers.map((marker) => markerLabels[marker])].join(', ')}
            onClick={() => select(day)}>
            {!expanded && <span className="calendar-weekday">{shortDay.format(day)}</span>}
            <span className="calendar-number">{day.getDate()}</span>
            <span className="calendar-markers" aria-hidden="true">
              {dayMarkers.map((marker) => <span className={`calendar-marker calendar-marker--${marker}`} key={marker} />)}
            </span>
          </button>;
        })}
      </div>
      {visibleMarkers.size > 0 && <ul className="calendar-legend">
        {[...visibleMarkers].map((marker) => <li key={marker}>
          <span className={`calendar-marker calendar-marker--${marker}`} aria-hidden="true" />
          {markerNames[marker]}
        </li>)}
      </ul>}
      <div className="section-tools calendar-footer">
        <strong>{fullDay.format(selected)}</strong>
        {selectedKey !== todayKey && <Button variant="quiet" onClick={() => select(today)}>Сегодня</Button>}
      </div>
    </section>
  );
}
