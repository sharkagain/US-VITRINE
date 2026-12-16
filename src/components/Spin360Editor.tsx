import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import {
  canExtractSpinVideo,
  extractSpinFrames,
  spinVideoFrameCount,
} from '../spin-video';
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
  const videoInput = useRef<HTMLInputElement>(null);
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
    await uploadSeries(ordered);
  }
  async function uploadSeries(input: File[] | File) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    onUploadingChange(true);
    try {
      let ordered: File[];
      if (Array.isArray(input)) ordered = input;
      else {
        setMessage('Читаем видео…');
        ordered = await extractSpinFrames(input, controller.signal, (done) =>
          setMessage(`Извлечено кадров: ${done} из ${spinVideoFrameCount}`),
        );
      }
      const frames: string[] = [];
      for (const file of ordered) {
        if (controller.signal.aborted)
          throw new DOMException('Загрузка отменена', 'AbortError');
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
        if (controller.signal.aborted)
          throw new DOMException('Загрузка отменена', 'AbortError');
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
      <summary>360°{value ? ` (${value.frames.length})` : ''}</summary>
      {canExtractSpinVideo() ? (
        <>
          <button
            type="button"
            disabled={disabled}
            onClick={() => videoInput.current?.click()}
            aria-label="Выбрать видео 360°"
          >
            Из видео
          </button>
          <input
            type="file"
            ref={videoInput}
            hidden
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            aria-label="Видео 360°"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void uploadSeries(file);
            }}
          />
          <p>
            Один плавный оборот, 3–20 секунд и до 40 МБ. 24 настоящих кадра.
          </p>
        </>
      ) : (
        <p>Извлечение видео здесь недоступно. Загрузите отдельные фото.</p>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        aria-label={value ? 'Заменить серию 360°' : 'Загрузить кадры 360°'}
      >
        Из фотографий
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
      <p>Фото: 12–36 кадров, порядок по именам файлов.</p>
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
