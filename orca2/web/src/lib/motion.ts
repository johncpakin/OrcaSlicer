import { durationsFor, easings } from '@orca2/design-system/tokens';

/** prefers-reduced-motion, read live (the user can flip it while the app runs). */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Durations (ms) for the current motion preference, from the design tokens. */
export function motion() {
  return durationsFor(reducedMotion());
}

export { easings };

/** Element.animate if available (jsdom and old webviews lack it). */
export function animate(el: Element | null | undefined, kf: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  return el && 'animate' in el ? el.animate(kf, opts) : null;
}
