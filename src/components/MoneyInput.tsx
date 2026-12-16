import type { ComponentProps } from 'react';

type Props = Omit<ComponentProps<'input'>, 'value' | 'type' | 'step'> & {
  value: string;
};

/** Keep the exact original in draft state until the user actually edits it. */
export function MoneyInput({ value, onChange, ...props }: Props) {
  return (
    <input
      {...props}
      type="number"
      inputMode="numeric"
      step="1"
      value={value === '' ? '' : String(Math.round(Number(value)))}
      onChange={(event) => {
        const input = event.currentTarget;
        if (!input.validity.badInput && /^\d*$/.test(input.value))
          onChange?.(event);
      }}
    />
  );
}
