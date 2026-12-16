export type ShapeProfile =
  'sweatshirt' | 'tshirt' | 'hoodie' | 'jacket' | 'shoe';
export const shapeProfiles: ShapeProfile[];
export function profileFromCategory(value?: string): ShapeProfile | undefined;
export function previewPolicy(
  profile: ShapeProfile | undefined,
  realSeriesReady: boolean,
  pilotCategories?: boolean,
): 'real-series' | 'approximation' | 'photos';
