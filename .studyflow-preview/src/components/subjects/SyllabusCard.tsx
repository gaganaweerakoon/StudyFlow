import { useRef, type ComponentType, type ReactNode } from 'react';
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { Badge } from '../ui/badge';
import { tone } from '../work/Controls';

interface Props {
  chapter?: boolean;
  topics: { completed: number; total: number };
  icon: ComponentType<{ className?: string }>;
  title: string;
  meta: string;
  color: string;
  value: string;
  label: string;
  quantity: string;
  percent: number;
  footer: ReactNode;
  archived?: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}

export function SyllabusCard({
  topics, chapter, icon: Icon, title, meta, color, value, label, quantity, percent, footer,
  archived, onOpen, onEdit, onArchive, onDelete,
}: Props) {
  const completion = topics.total ? Math.round(100 * topics.completed / topics.total) : 0;
  const trigger = useRef<HTMLButtonElement>(null);
  function openDialog(open: () => void) {
    // Let the native dialog restore focus to a button that survives menu dismissal.
    trigger.current?.focus({ preventScroll: true });
    open();
  }

  return (
    <Card className={chapter ? "syllabus-card chapter-card" : "syllabus-card course-card"} style={tone(color)}>
      <div className="syllabus-heading">
        {!chapter && <span className="syllabus-icon"><Icon className="size-5" /></span>}
        <div className="min-w-0">
          <div className="truncate" title={meta}>{meta}</div>
          <h2><button type="button" onClick={onOpen} title={title}>{title}</button></h2>
        </div>
        {value && <Badge className="work-subject font-mono-num">{value}</Badge>}
        <div className="gl-menu">
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={`Actions for ${title}`}><MoreHorizontal /></Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} aria-label={title}>
              <DropdownMenu.Item onSelect={() => openDialog(onEdit)}><Pencil />Edit</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={onArchive}>
                {archived ? <><ArchiveRestore />Restore</> : <><Archive />Archive</>}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item className="work-danger" onSelect={() => openDialog(onDelete)}><Trash2 />Delete</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      </div>
      <div className="topic-summary">
        <div className="topic-ring">
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <circle cx="24" cy="24" r="21" />
            {completion > 0 && <circle cx="24" cy="24" r="21" pathLength="100"
              strokeDasharray={`${completion} 100`} strokeLinecap="round" />}
          </svg>
          {topics.total ? `${completion}%` : '–'}
        </div>
        <div>
          <strong>{chapter ? label : 'Syllabus progress'}</strong>
          <div>{topics.total ? `${topics.completed} of ${topics.total} topics` : 'No topics yet'}</div>
        </div>
      </div>
      {!chapter && <div className="syllabus-meter">
        <div><span>{label}</span><strong>{quantity}</strong></div>
        <Progress value={percent} aria-label={label} />
      </div>}
      <footer>{footer}</footer>
    </Card>
  );
}
