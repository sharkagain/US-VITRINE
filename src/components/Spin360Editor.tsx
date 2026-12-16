import type { Presentation } from '../illustration/admin-shoe';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { downloadApprovedPhoto } from '../admin-photo-import';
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
  productName,
  productColor,
  shoe,
}: {
  value: Spin360 | null;
  disabled: boolean;
  onChange: (value: Spin360 | null, source?: 'internet') => void;
  productName: string;
  productColor: string;
  shoe?: {
    sku: string;
    presentation: Presentation;
    setPresentation: (value: Presentation) => void;
    setShoeSku: (sku: string) => void;
    find: () => Promise<void>;
  };
  onUploadingChange: (uploading: boolean) => void;
}) {
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const [manufacturerSku, setManufacturerSku] = useState<string>();
  const codes =
    productName
      .match(/\b(?=[a-z\d-]*\d)[a-z\d-]{5,}\b/gi)
      ?.filter((part) => /[a-z]/i.test(part) && !/^US-\d+$/i.test(part)) ?? [];
  const exactSku =
    shoe?.sku ?? manufacturerSku ?? (codes.length === 1 ? codes[0] : '');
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
  async function uploadSeries(
    input: File[] | File | ((signal: AbortSignal) => Promise<File[]>),
  ) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    onUploadingChange(true);
    try {
      let ordered: File[];
      if (typeof input === 'function') ordered = await input(controller.signal);
      else if (Array.isArray(input)) ordered = input;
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
      onChange(
        { kind: 'frames', frames },
        typeof input === 'function' ? 'internet' : undefined,
      );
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
  async function importOnline(signal: AbortSignal) {
    setMessage('Ищем серию по артикулу и цвету…');
    const result = await api<{
      state: 'ready' | 'disabled' | 'not-found';
      frames?: string[];
    }>('/api/admin/internet-spin', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        sku: exactSku.trim(),
        color: productColor.trim(),
      }),
    });
    if (result.state === 'disabled')
      throw Error(
        'Каталог серий 360° не подключён. Добавьте своё видео или кадры.',
      );
    const urls = result.frames;
    if (
      result.state !== 'ready' ||
      !urls ||
      urls.length < spinMinFrames ||
      urls.length > spinMaxFrames
    )
      throw Error(
        'Точная серия 360° для этого артикула и цвета не найдена. Добавьте своё видео или кадры.',
      );
    let size = 0;
    const seen = new Set<string>();
    const photos: File[] = [];
    for (const url of urls) {
      setMessage(`Кадры поставщика: ${photos.length} из ${urls.length}`);
      const file = await downloadApprovedPhoto(url, signal);
      size += file.size;
      if (size > spinSeriesInputBytes)
        throw Error('Серия поставщика превышает 72 МБ.');
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
      ).join(',');
      if (seen.has(digest))
        throw Error('Серия поставщика содержит одинаковые кадры.');
      seen.add(digest);
      photos.push(file);
    }
    return photos;
  }
  return (
    <details className="notice">
      <summary>360°{value ? ` (${value.frames.length})` : ''}</summary>
      <label>
        Артикул производителя для 360°
        <input
          value={exactSku}
          readOnly={!!shoe && !!value}
          maxLength={64}
          disabled={disabled}
          onChange={(event) =>
            (shoe?.setShoeSku ?? setManufacturerSku)(event.currentTarget.value)
          }
        />
      </label>
      {shoe && (
        <label>
          Ракурс обуви
          <select
            disabled={disabled || !!value}
            value={shoe.presentation}
            onChange={(e) =>
              shoe.setPresentation(e.target.value as Presentation)
            }
          >
            <option value="pair">Пара</option>
            <option value="left-shoe">Левый</option>
            <option value="right-shoe">Правый</option>
          </select>
        </label>
      )}
      <button
        type="button"
        aria-disabled={disabled}
        aria-describedby="supplier-spin-feedback"
        onClick={() => {
          if (disabled || operation.current) return;
          if (
            (!shoe && !exactSku.trim()) ||
            /^US-\d+$/i.test(exactSku.trim())
          ) {
            setMessage(
              'Укажите артикул с бирки производителя, не артикул магазина.',
            );
            return;
          }
          if (!productColor.trim()) {
            setMessage('Укажите точный цвет в поле «Цвет» выше.');
            return;
          }
          if (shoe) {
            setMessage('Результат появится под кнопкой «Найти и обработать».');
            void shoe.find();
            return;
          }
          void uploadSeries(importOnline);
        }}
      >
        Найти 360° у поставщика
      </button>
      <p
        id="supplier-spin-feedback"
        className="admin-media-feedback"
        role="status"
        aria-atomic="true"
      >
        {message}
      </p>
      <p>Серия поставщика показывает модель, не состояние вашей вещи.</p>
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
    </details>
  );
}
