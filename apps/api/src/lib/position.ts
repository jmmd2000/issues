import { generateKeyBetween } from "fractional-indexing";

export function positionAfter(prev: string | null) {
  return generateKeyBetween(prev, null);
}

export function positionBetween(prev: string | null, next: string | null) {
  return generateKeyBetween(prev, next);
}
