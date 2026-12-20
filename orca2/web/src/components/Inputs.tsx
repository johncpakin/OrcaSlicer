import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './Icon';

export function Input({ sm, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { sm?: boolean }) {
  return <input className={cx('input', sm && 'sm', className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('textarea', className)} {...rest} />;
}

/** Search box (`.search`): icon + input + optional shortcut hint. */
export function Search({ kbd, inputRef, ...rest }: InputHTMLAttributes<HTMLInputElement> & { kbd?: string; inputRef?: Ref<HTMLInputElement> }) {
  return <div className="search"><Icon name="search" /><input ref={inputRef} className="input" type="search" autoComplete="off" {...rest} />{kbd && <kbd>{kbd}</kbd>}</div>;
}

/** Label + control + hint (`.field`). */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <span className="hint">{hint}</span>}</div>;
}

/** Number with a unit (`.num-input`). */
export function NumInput({ unit, ...rest }: InputHTMLAttributes<HTMLInputElement> & { unit: string }) {
  return <span className="num-input"><input inputMode="decimal" {...rest} /><span className="unit">{unit}</span></span>;
}

/** On/off switch (`.switch[aria-checked]`). */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}
