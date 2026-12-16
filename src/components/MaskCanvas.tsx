import { useEffect, useRef, useState } from 'react';
import type { BrushStroke, PhotoBackground } from '../../shared/photo';
export function MaskCanvas({
  source,
  mask,
  cleanup,
  strokes,
  tool,
  radius,
  onStroke,
  background,
}: {
  source: string;
  mask: string;
  cleanup: number;
  strokes: BrushStroke[];
  tool: 'restore' | 'erase' | null;
  radius: number;
  onStroke: (stroke: BrushStroke) => void;
  background: PhotoBackground;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    cache = useRef<{ pixels: ImageData; alpha: Uint8Array } | null>(null),
    current = useRef<BrushStroke | null>(null);
  const [revision, setRevision] = useState(0),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    cache.current = null;
    const load = async () => {
      try {
        const a = new Image(),
          b = new Image();
        a.src = source;
        b.src = mask;
        await Promise.all([a.decode(), b.decode()]);
        if (!alive) return;
        const ratio = Math.min(
            1,
            720 / Math.max(a.naturalWidth, a.naturalHeight),
          ),
          w = Math.round(a.naturalWidth * ratio),
          h = Math.round(a.naturalHeight * ratio);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(a, 0, 0, w, h);
        const pixels = ctx.getImageData(0, 0, w, h);
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(b, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data,
          alpha = new Uint8Array(w * h);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        cache.current = { pixels, alpha };
        setRevision((v) => v + 1);
        setError('');
      } catch {
        if (alive) setError('Не удалось открыть маску. Повторите обработку.');
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [source, mask]);
  useEffect(() => {
    const stored = cache.current,
      c = canvas.current;
    if (!stored || !c) return;
    const { width: w, height: h } = stored.pixels;
    c.width = w;
    c.height = h;
    const mc = document.createElement('canvas');
    mc.width = w;
    mc.height = h;
    const ctx = mc.getContext('2d', { willReadFrequently: true })!,
      gray = ctx.createImageData(w, h);
    const lut = Array.from({ length: 256 }, (_, i) =>
      Math.round(255 * Math.pow(i / 255, 1 + cleanup * 0.45)),
    );
    for (let i = 0; i < stored.alpha.length; i++) {
      const j = i * 4,
        a = lut[stored.alpha[i]];
      gray.data[j] = a;
      gray.data[j + 1] = a;
      gray.data[j + 2] = a;
      gray.data[j + 3] = 255;
    }
    ctx.putImageData(gray, 0, 0);
    for (const stroke of [
      ...strokes,
      ...(current.current ? [current.current] : []),
    ]) {
      ctx.strokeStyle = ctx.fillStyle =
        stroke.mode === 'restore' ? 'white' : 'black';
      ctx.lineWidth = stroke.radius * 2 * Math.max(w, h);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      stroke.points.forEach(([x, y], i) =>
        i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h),
      );
      ctx.stroke();
      const [x, y] = stroke.points[0];
      ctx.beginPath();
      ctx.arc(x * w, y * h, stroke.radius * Math.max(w, h), 0, Math.PI * 2);
      ctx.fill();
    }
    const data = ctx.getImageData(0, 0, w, h).data,
      out = new ImageData(new Uint8ClampedArray(stored.pixels.data), w, h);
    for (let i = 0; i < stored.alpha.length; i++)
      out.data[i * 4 + 3] = data[i * 4];
    c.getContext('2d')!.putImageData(out, 0, 0);
  }, [strokes, cleanup, revision]);
  const point = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)),
      Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)),
    ];
  };
  return (
    <>
      <span className={`mask-preview surface-${background}`}>
        <canvas
          ref={canvas}
          role="img"
          aria-label="Редактируемая маска товара"
          className={`mask-canvas surface-${background} ${tool ? 'painting' : ''}`}
          data-mask-url={mask}
          onPointerDown={(e) => {
            if (!tool || strokes.length >= 80) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            current.current = { mode: tool, radius, points: [point(e)] };
            setRevision((v) => v + 1);
          }}
          onPointerMove={(e) => {
            if (!current.current || current.current.points.length >= 200)
              return;
            current.current.points.push(point(e));
            setRevision((v) => v + 1);
          }}
          onPointerUp={() => {
            if (current.current) {
              onStroke(current.current);
              current.current = null;
            }
          }}
          onPointerCancel={() => {
            current.current = null;
            setRevision((v) => v + 1);
          }}
        />
      </span>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
