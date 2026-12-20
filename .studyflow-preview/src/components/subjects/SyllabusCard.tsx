import type { ComponentType, ReactNode } from 'react';
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { Badge } from '../ui/badge';
import { tone } from '../work/Controls';

interface Props {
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
  icon: Icon, title, meta, color, value, label, quantity, percent, footer,
  archived, onOpen, onEdit, onArchive, onDelete,
}: Props) {
  return (
    <Card className="syllabus-card" style={tone(color)}>
      <div className="syllabus-heading">
        <span className="syllabus-icon"><Icon className="size-5" /></span>
        <div className="min-w-0">
          <div className="truncate" title={meta}>{meta}</div>
          <h2><button type="button" onClick={onOpen} title={title}>{title}</button></h2>
        </div>
        {value && <Badge className="work-subject font-mono-num">{value}</Badge>}
        <div className="gl-menu">
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${title}`}><MoreHorizontal /></Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} aria-label={title}>
              <DropdownMenu.Item onSelect={onEdit}><Pencil />Edit</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={onArchive}>
                {archived ? <><ArchiveRestore />Restore</> : <><Archive />Archive</>}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item className="work-danger" onSelect={onDelete}><Trash2 />Delete</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      </div>
      <div className="syllabus-meter">
        <div><span>{label}</span><strong>{quantity}</strong></div>
        <Progress value={percent} aria-label={label} />
      </div>
      <footer>{footer}</footer>
    </Card>
  );
}
