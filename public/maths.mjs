export const clamp = (n, min = 0, max = 1) => Math.min(max, Math.max(min, n));

/** Width of the glass for a track of this width, in CSS pixels. */
export const diameter = (width) => clamp(width * 0.452, 132, 192);

export const pxPerSecond = (width) => 1.5 * clamp(width / 4.8, 59, 100);
