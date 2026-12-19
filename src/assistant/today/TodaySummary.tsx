import { ChevronRight, type LucideIcon } from 'lucide-react';

export function TodaySummary({ icon: Icon, label, badge }: {
  icon: LucideIcon;
  label: string;
  badge: string | number;
}) {
  return (
    <summary className="pip-today-summary">
      <span className="pip-today-symbol"><Icon size={17} aria-hidden="true" /></span>
      <span className="pip-today-label">
        {label}
        <span className="pip-today-badge">{badge}</span>
      </span>
      <ChevronRight className="pip-today-chevron" size={18} aria-hidden="true" />
    </summary>
  );
}
