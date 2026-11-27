import type { SyntheticEvent } from "react";

const FALLBACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#f4f5f7"/><g fill="none" stroke="#c9ced6" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="m110 45-55 30 55 30 55-30-55-30Z"/><path d="M55 75v50l55 30 55-30V75"/><path d="M110 105v50"/></g></svg>`;

export const IMAGE_FALLBACK = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(FALLBACK_SVG)}`;

/** Swap a dead/blocked remote image for a neutral local placeholder. */
export function handleImageError(e: SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.src === IMAGE_FALLBACK) return;
  img.onerror = null;
  img.src = IMAGE_FALLBACK;
}
