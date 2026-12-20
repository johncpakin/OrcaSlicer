import type { ShapeDef } from '../types';
export const shapes: Record<string, ShapeDef>;
export function ring(cx: number, cy: number, r: number, n?: number, rot?: number): Array<[number, number]>;
