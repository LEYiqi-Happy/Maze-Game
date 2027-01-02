import type { Direction } from "./rules";

const KEY_DIRECTIONS: Record<string, Direction> = {
  w: "up",
  s: "down",
  a: "left",
  d: "right",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};

const CODE_DIRECTIONS: Record<string, Direction> = {
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export function directionFromEvent(event: KeyboardEvent): Direction | null {
  const fromKey = KEY_DIRECTIONS[event.key.toLowerCase()];
  if (fromKey !== undefined) {
    return fromKey;
  }
  return CODE_DIRECTIONS[event.code] ?? null;
}

export function eventKeyId(event: KeyboardEvent): string {
  return event.code || event.key.toLowerCase();
}
