import {
  Children,
  isValidElement,
  useRef,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Select } from 'radix-ui';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import './picker.css';

type OptionProps = {
  children?: ReactNode;
  value?: string | number;
  disabled?: boolean;
};
type Props = {
  value: string | number;
  onValueChange: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
  'aria-label'?: string;
  icon?: ReactNode;
};

// Preserve numeric and empty option values, including “None” and “All subjects”.
// Radix reserves the empty string for an unselected field.
export function Picker({
  children,
  value,
  onValueChange,
  disabled,
  icon,
  'aria-label': label,
}: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const node=popup.current;
    if (!open || !node) return;
    const close=()=>setOpen(false);
    node.addEventListener('picker-close',close);
    return ()=>node.removeEventListener('picker-close',close);
  },[open]);
  const options = Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    const text = Children.toArray(child.props.children).join('').trim();
    return [
      {
        key: 'v:' + String(child.props.value ?? text),
        text,
        disabled: child.props.disabled,
      },
    ];
  });
  const selected = options.find((o) => o.key === 'v:' + String(value));
  return (
    <Select.Root
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      value={selected?.key ?? ''}
      onValueChange={(next) => {
        if (next.startsWith('v:')) onValueChange(next.slice(2));
      }}
    >
      <Select.Trigger
        type="button"
        ref={trigger}
        className="sf-picker"
        aria-label={label}
      >
        {icon}
        <span>{selected?.text || 'Select…'}</span>
        <ChevronDown size={16} aria-hidden />
      </Select.Trigger>
      {open && (
        <Select.Portal
          container={trigger.current?.closest<HTMLElement>(
            'dialog,.phone,#intro',
          )}
        >
          <Select.Content ref={popup}
            className="sf-options"
            position="popper"
            sideOffset={5}
            collisionPadding={10}
            align="start"
            aria-label={label}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            <Select.ScrollUpButton className="sf-scroll-option">
              <ChevronUp size={16} />
            </Select.ScrollUpButton>
            <Select.Viewport className="sf-option-list">
              {options.map((option) => (
                <Select.Item
                  key={option.key}
                  value={option.key}
                  disabled={option.disabled}
                  textValue={option.text}
                  className="sf-option"
                >
                  <Select.ItemText>{option.text}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check size={17} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
            <Select.ScrollDownButton className="sf-scroll-option">
              <ChevronDown size={16} />
            </Select.ScrollDownButton>
          </Select.Content>
        </Select.Portal>
      )}
    </Select.Root>
  );
}
