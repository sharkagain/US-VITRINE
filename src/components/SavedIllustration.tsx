import { useEffect, useState } from 'react';
import { savedIllustrationFrame } from '../api';
import { SpinSlider } from './Spin360';
import './illustration-pilot.css';

export function SavedIllustration({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Сохранённая 3D-визуализация</summary>
      {open && <FramePreview id={id} />}
    </details>
  );
}

function FramePreview({ id }: { id: string }) {
  const [index, setIndex] = useState(0);
  const [frame, setFrame] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setFrame(undefined);
    setFailed(false);
    void savedIllustrationFrame(id, index, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setFrame(url);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, index]);
  return (
    <section
      className="illustration-pilot"
      aria-label="Сохранённая 3D-визуализация"
    >
      <p>3D-визуализация. Боковые ракурсы приблизительные.</p>
      {frame && !failed ? (
        <img
          className="illustration-stage"
          src={frame}
          alt={`Ракурс ${index + 1} из 24`}
          onError={() => setFailed(true)}
        />
      ) : (
        <p role="status">
          {failed ? 'Сохранённый ракурс недоступен.' : 'Загружаем ракурс…'}
        </p>
      )}
      <SpinSlider count={24} index={index} select={setIndex} />
    </section>
  );
}
