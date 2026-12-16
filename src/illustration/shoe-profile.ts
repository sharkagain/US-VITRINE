type Identity = {
  brand: string;
  manufacturerStyle: string;
  manufacturerColor: string;
  presentation: 'left-shoe' | 'right-shoe' | 'pair' | 'unknown';
};

type Frame = { angle: number; localPath: string };
type ApprovedSource = {
  identity: Identity;
  // Only from a verified supplier record with rights to use the frames.
  licensed: boolean;
  // Explicit attestation that the source is photography, not a reconstruction.
  evidence: 'real-ordered' | 'illustration';
  frames: readonly Frame[];
};

const normalize = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toUpperCase();
const validStyle = (value: string) =>
  /^[A-Z0-9][A-Z0-9._/-]{3,63}$/.test(value) &&
  /\d/.test(value) &&
  !/^US-\d+$/.test(value);
const framePath =
  /^\/uploads\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-f360\.webp$/;

function key(item: Identity) {
  const values = [
    item.brand,
    item.manufacturerStyle,
    item.manufacturerColor,
  ].map(normalize);
  if (!values[0] || !validStyle(values[1]) || !values[2]) return null;
  return JSON.stringify(values);
}
function complete(frames: readonly Frame[], requireLocal = true) {
  if (
    frames.length < 12 ||
    frames.length > 36 ||
    frames[0].angle !== 0 ||
    new Set(frames.map((frame) => frame.localPath)).size !== frames.length
  )
    return false;
  const maxGap = (360 / frames.length) * 1.5;
  return (
    frames.every(
      ({ angle, localPath }, i) =>
        Number.isFinite(angle) &&
        angle >= 0 &&
        angle < 360 &&
        (!requireLocal || framePath.test(localPath)) &&
        (!i ||
          (angle > frames[i - 1].angle &&
            angle - frames[i - 1].angle <= maxGap)),
    ) && 360 - frames[frames.length - 1].angle <= maxGap
  );
}

export type ShoeAction =
  | { kind: 'keep-real' }
  | { kind: 'reference'; label: 'Фото модели'; frames: readonly Frame[] }
  | { kind: 'gallery'; reason: 'two-views-do-not-establish-shoe-geometry' };

// Shoes never enter a two-view renderer. Exact model photography, if present,
// remains separate from the store's photographs of the actual item.
export function chooseShoeAction(
  item: Identity,
  hasCurrentRealSpin: boolean,
  source?: ApprovedSource,
): ShoeAction {
  if (hasCurrentRealSpin) return { kind: 'keep-real' };
  const id = key(item);
  if (
    id &&
    source?.licensed === true &&
    source.evidence === 'real-ordered' &&
    key(source.identity) === id &&
    item.presentation !== 'unknown' &&
    source.identity.presentation === item.presentation &&
    complete(source.frames)
  )
    return { kind: 'reference', label: 'Фото модели', frames: source.frames };
  return {
    kind: 'gallery',
    reason: 'two-views-do-not-establish-shoe-geometry',
  };
}

export function matchesShoeSource(item: Identity, source: ApprovedSource) {
  const id = key(item);
  return Boolean(
    id &&
    source.licensed === true &&
    source.evidence === 'real-ordered' &&
    key(source.identity) === id &&
    item.presentation !== 'unknown' &&
    source.identity.presentation === item.presentation &&
    complete(source.frames, false),
  );
}
