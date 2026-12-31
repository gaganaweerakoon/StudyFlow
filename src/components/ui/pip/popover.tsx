import { Popover as Primitive } from 'radix-ui';
import { createContext, useContext, type ComponentProps } from 'react';

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;

// A React portal can render Pip into another document while keeping the same providers.
export const PopoverHost = createContext<HTMLElement | undefined>(undefined);

export function PopoverContent(props: ComponentProps<typeof Primitive.Content>) {
  const container = useContext(PopoverHost);
  return (
    <Primitive.Portal container={container}>
      <Primitive.Content
        data-slot="popover-content"
        sideOffset={4}
        onOpenAutoFocus={(event) => {
          // Radix's default focus search uses the opener's document.
          if (!container || container === document.body) return;
          const first = (event.target as HTMLElement).querySelector<HTMLElement>(
            'button:enabled, input:enabled, select:enabled',
          );
          if (first) {
            event.preventDefault();
            first.focus();
          }
        }}
        {...props}
      />
    </Primitive.Portal>
  );
}
