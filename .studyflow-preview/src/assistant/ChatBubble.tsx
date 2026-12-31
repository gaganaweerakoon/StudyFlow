import type { ReactNode } from 'react';
import { CalendarDays, Clock3, ChevronRight, ListChecks } from 'lucide-react';
import type { commandResultLines, CommandLink } from './commands';

type Result = ReturnType<typeof commandResultLines>;
export function ScheduleReply({
  lines,
  renderLink,
}: {
  lines: Result['lines'];
  renderLink: (link: CommandLink) => ReactNode;
}) {
  const [first, ...rows] = lines;
  const [, date, ...subject] = first.text.split(' · ');
  const longDate = new Date(date + 'T12:00:00');
  const formatted = Number.isFinite(longDate.getTime())
    ? longDate.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : date;
  return (
    <section className="pip-agenda" aria-label="Agenda">
      <div className="pip-agenda-title">
        <CalendarDays />
        <h3>
          {formatted}
          {subject.length > 0 ? ' · ' + subject.join(' · ') : ''}
        </h3>
      </div>
      {rows.map(({ text, link, before, after }, index) => {
        const heading = text.match(/^(Scheduled sessions|Open deadlines) · (\d+)$/);
        if (heading) {
          const Icon = heading[1] === 'Scheduled sessions' ? Clock3 : ListChecks;
          return (
            <div className="pip-agenda-label" key={index}>
              <Icon />
              {heading[1]}
              <span>{heading[2]}</span>
            </div>
          );
        }
        const time = (before ?? text).match(/^• (\d\d:\d\d) · /);
        return (
          <div key={index} className="pip-agenda-row">
            {time && <time>{time[1]}</time>}
            {link ? renderLink(link) : <span>{text.slice(time?.[0].length ?? 0)}</span>}
            {after && <small>{after}</small>}
            {link && <ChevronRight aria-hidden />}
          </div>
        );
      })}
    </section>
  );
}
