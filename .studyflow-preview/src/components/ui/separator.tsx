import { Separator as Primitive } from 'radix-ui';

export function Separator() {
  return <Primitive.Root data-slot="separator" decorative className="h-px w-full shrink-0 bg-[var(--border-subtle)]" />;
}
