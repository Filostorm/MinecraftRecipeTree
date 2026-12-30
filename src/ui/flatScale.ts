/**
 * Shows a view larger or smaller within its own plane. A plain `scale` does so in depth as well,
 * and iOS flattens one such view inside another into a picture of a third of the sharpness.
 */
export function flatScale<Scale>(scale: Scale) {
  return [{scaleX: scale}, {scaleY: scale}];
}
