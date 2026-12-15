import type { CSSProperties } from 'react';
// Deterministic positions avoid layout changes and per-frame JavaScript.
const flakes = Array.from({ length: 20 }, (_, i) => ({
  particle: i % 5 === 4,
  style: {
    '--snow-x': `${(i * 37 + 3) % 100}%`,
    '--snow-size': `${i % 5 === 4 ? 1 + (i % 3) : 6 + (i % 9)}px`,
    '--snow-opacity': 0.25 + (i % 9) * 0.05,
    '--snow-duration': `${10 + (i % 11)}s`,
    '--snow-delay': `${-((i * 7) % 20)}s`,
    '--snow-turn': `${i % 2 ? -180 : 180}deg`,
  } as CSSProperties,
}));
export function Snowfall({ preview = false }: { preview?: boolean }) {
  return (
    <div
      className={`us-winter ${preview ? 'winter-preview' : ''}`}
      aria-hidden="true"
      data-testid={preview ? 'snow-preview' : 'snowfall'}
    >
      {flakes.map(({ particle, style }, i) => (
        <span className="winter-fall" style={style} key={i}>
          <span className="winter-sway">
            {particle ? (
              <i className="winter-particle" />
            ) : (
              <svg
                className="winter-flake"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
              >
                <path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7M9 4.5 12 7l3-2.5M9 19.5l3-2.5 3 2.5M4 10l3.7-1.5-.3-4M20 14l-3.7 1.5.3 4M4 14l3.7 1.5-.3 4M20 10l-3.7-1.5.3-4" />
              </svg>
            )}
          </span>
        </span>
      ))}
    </div>
  );
}
