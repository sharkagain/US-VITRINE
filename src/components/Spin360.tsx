const localFrame = /^\/uploads\/[a-z\d_-]+\.(?:webp|jpe?g|png)$/i;
export function validViewerFrames(value: unknown): string[] | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('kind' in value) ||
    value.kind !== 'frames' ||
    !('frames' in value) ||
    !Array.isArray(value.frames)
  )
    return;
  const frames: unknown[] = value.frames;
  if (
    frames.length < 12 ||
    frames.length > 36 ||
    new Set(frames).size !== frames.length ||
    !frames.every(
      (url): url is string => typeof url === 'string' && localFrame.test(url),
    )
  )
    return;
  return frames;
}

export function SpinSlider({
  count,
  index,
  select,
  staticAngles = false,
}: {
  count: number;
  staticAngles?: boolean;
  index: number;
  select: (next: number) => void;
}) {
  return (
    <input
      className="gallery-spin-slider"
      type="range"
      min={0}
      max={count - 1}
      step={1}
      value={index}
      aria-label={staticAngles ? 'Ракурсы' : 'Обзор 360°'}
      aria-valuetext={
        staticAngles
          ? index === 0
            ? 'Перед'
            : 'Спинка'
          : `Кадр ${index + 1} из ${count}`
      }
      onChange={(event) => select(event.currentTarget.valueAsNumber)}
    />
  );
}
