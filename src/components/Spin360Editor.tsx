import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import {
  spinFrameInputBytes,
  spinMaxFrames,
  spinMinFrames,
  spinSeriesInputBytes,
  type Spin360,
} from '../../shared/spin360';

const filenameOrder = new Intl.Collator('ru', { numeric: true });

export function Spin360Editor({
  value,
  disabled,
  onChange,
  onUploadingChange,
}: {
  value: Spin360 | null;
  disabled: boolean;
  onChange: (value: Spin360 | null) => void;
  onUploadingChange: (uploading: boolean) => void;
}) {
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  useEffect(() => () => operation.current?.abort(), []);
  async function upload(files: FileList | null) {
    if (!files || operation.current) return;
    const ordered = Array.from(files).sort((a, b) =>
      filenameOrder.compare(a.name, b.name),
    );
    if (ordered.length < spinMinFrames || ordered.length > spinMaxFrames) {
      setMessage('Выберите от 12 до 36 кадров одной вещи.');
      return;
    }
    if (
      new Set(ordered.map((f) => f.name.toLocaleLowerCase())).size !==
      ordered.length
    ) {
      setMessage('У каждого кадра должно быть своё имя файла.');
      return;
    }
    if (
      ordered.some((file) => file.size > spinFrameInputBytes) ||
      ordered.reduce((total, file) => total + file.size, 0) >
        spinSeriesInputBytes
    ) {
      setMessage('До 8 МБ на кадр и до 72 МБ на серию.');
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    onUploadingChange(true);
    try {
      const frames: string[] = [];
      for (const file of ordered) {
        setMessage(`Загружено кадров: ${frames.length} из ${ordered.length}`);
        const body = new FormData();
        body.append('image', file);
        const { url } = await api<{ url: string }>(
          '/api/admin/images/spin-frame',
          {
            method: 'POST',
            body,
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        frames.push(url);
      }
      onChange({ kind: 'frames', frames });
      setMessage(
        'Серия готова. Чтобы добавить её к товару, сохраните карточку.',
      );
    } catch (error) {
      setMessage(
        controller.signal.aborted
          ? 'Загрузка отменена, старая серия без изменений.'
          : error instanceof Error
            ? error.message + ' Старая серия без изменений.'
            : 'Не удалось загрузить серию.',
      );
    } finally {
      operation.current = null;
      onUploadingChange(false);
    }
  }
  return (
    <details className="notice">
      <summary>
        360° · реальные кадры{value ? ` (${value.frames.length})` : ''}
      </summary>
      <p>
        Поверните вещь или снимите её по кругу. Лучше 24 кадра с одинакового
        расстояния. Порядок задаётся именами: 01, 02, …
      </p>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {value ? 'Заменить серию 360°' : 'Загрузить кадры 360°'}
      </button>
      <input
        type="file"
        ref={input}
        hidden
        multiple
        accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif"
        aria-label="Кадры 360°"
        onChange={(event) => {
          void upload(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      {operation.current && (
        <button type="button" onClick={() => operation.current?.abort()}>
          Отменить загрузку 360°
        </button>
      )}
      {value && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onChange(null);
            setMessage('Серия будет убрана после сохранения карточки.');
          }}
        >
          Убрать 360° из карточки
        </button>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
