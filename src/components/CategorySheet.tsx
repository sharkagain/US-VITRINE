import { useEffect, useRef } from 'react';
import { Check, X } from 'lucide-react';
import { haptic } from '../platform';
export function CategorySheet({
  group,
  options,
  current,
  onChange,
  onDismiss,
}: {
  group: string;
  options: { label: string; count: number }[];
  current: string;
  onChange: (name: string) => void;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="category-sheet"
      ref={ref}
      aria-label={group}
      onCancel={onDismiss}
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div>
        <div className="sheet-heading">
          <h2>{group}</h2>
          <button aria-label="Закрыть категории" onClick={onDismiss}>
            <X size={20} />
          </button>
        </div>
        {options.map(({ label, count }) => (
          <button
            type="button"
            className="sheet-choice"
            key={label}
            aria-pressed={current === label}
            onClick={() => {
              haptic();
              onChange(label);
            }}
          >
            <span>
              {label === group
                ? group === 'Аксессуары'
                  ? 'Все аксессуары'
                  : group === 'Обувь'
                    ? 'Вся обувь'
                    : 'Вся одежда'
                : label}
            </span>
            {current === label && <Check size={16} aria-hidden="true" />}
            <small>{count}</small>
          </button>
        ))}
      </div>
    </dialog>
  );
}
