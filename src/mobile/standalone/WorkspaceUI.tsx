import { StudyArt, type StudyTool } from './StudyTools';
import { type ReactNode } from 'react';
import { Plus, X, ChevronRight, type LucideIcon } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs';

export function LibraryBar({
  tool,
  label,
  count,
  add,
  open,
  expanded,
}: {
  tool: StudyTool;
  label: string;
  count: number;
  add: string;
  open: () => void;
  expanded?: boolean;
}) {
  return (
    <div className="ws-bar study-bar" data-tool={tool}>
      <StudyArt tool={tool} />
      <h2>
        {label} <span className="ws-count">{count}</span>
      </h2>
      <Button type="button" className="primary" aria-expanded={expanded} onClick={open}>
        {expanded ? <X /> : <Plus />}
        {add}
      </Button>
    </div>
  );
}
export function LibraryRow({
  icon: Icon,
  title,
  children,
  onClick,
  aside,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  onClick: () => void;
  aside?: ReactNode;
}) {
  return (
    <Button type="button" variant="ghost" className="ws-row" onClick={onClick}>
      <span className="ws-icon">
        <Icon />
      </span>
      <span className="ws-copy">
        <strong>{title}</strong>
        {children}
      </span>
      {aside}
      <ChevronRight />
    </Button>
  );
}
export function Segments({
  label,
  values,
  value,
  change,
  disabled,
}: {
  label: string;
  values: string[];
  value: string;
  change: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Tabs className="ws-tabs" value={value} onValueChange={change}>
      <TabsList aria-label={label}>
        {values.map((v) => (
          <TabsTrigger disabled={disabled} key={v} value={v}>
            {v}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
export function Metrics({ values }: { values: [string, string | number][] }) {
  return (
    <Card className="ws-metrics">
      {values.map(([label, value]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </Card>
  );
}
