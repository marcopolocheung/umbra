/**
 * The territories' engraved hatches (M6) as SVG patterns, ids `${prefix}-hki` and so on.
 * They draw in `currentColor`, so each SVG that holds them sets its own ink: the map's
 * route ink on the map, the UI's ink in the key.
 */
export function HatchDefs({ prefix, origin }: { prefix: string; origin?: { x: number; y: number } }) {
  // Anchored to a point on the map (when given), so the lines travel with the land as it pans.
  const t = origin ? `translate(${(origin.x % 8).toFixed(1)} ${(origin.y % 8).toFixed(1)})` : undefined;
  return (
    <defs>
      <pattern id={`${prefix}-hki`} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform={t}>
        <path d="M0 8L8 0M-2 2L2 -2M6 10L10 6" stroke="currentColor" strokeWidth="1.2" />
      </pattern>
      <pattern id={`${prefix}-kln`} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform={t}>
        <circle cx="4" cy="4" r="1.3" fill="currentColor" />
      </pattern>
      <pattern id={`${prefix}-nt`} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform={t}>
        <path d="M0 4H8" stroke="currentColor" strokeWidth="1.1" />
      </pattern>
      <pattern id={`${prefix}-lan`} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform={t}>
        <path d="M0 0L8 8M8 0L0 8" stroke="currentColor" strokeWidth="0.9" />
      </pattern>
    </defs>
  );
}
