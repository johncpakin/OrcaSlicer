/* Inspector state and the handle both views render from, plus the header pieces they share (back, expand, close). */
import { useState, type ReactNode } from 'react';
import { openInPrepare } from '../../app/nav';
import { Button, ButtonGroup, IconButton, type ButtonProps, type ButtonVariant } from '../../components/Button';
import { Menu, type MenuItem } from '../../components/Menu';
import type { ToastKind } from '../../components/Toast';
import type { Model } from '../../data/model';
import type { MediaView } from './MediaViewer';

export type Kind = 'part' | 'print';
export interface StackItem { kind: Kind; id: string; ver?: number | null }
export interface St {
  kind: Kind; id: string;
  /** ids ↑/↓ step through */
  list: string[];
  /** where the back arrow goes (part → one of its prints → back) */
  stack: StackItem[];
  /** selected version (part view) */
  ver: number | null;
  view: MediaView | null;
  photo: number;
  /** run picked in "Compare with…" (print view) */
  compare: string | null;
}
export interface OpenOpts { list?: string[]; stack?: StackItem[]; versionNo?: number | null }

export interface View {
  m: Model; st: St;
  set(patch: Partial<St>): void;
  /** re-render after an in-place model mutation (verdict, tags, version added) */
  refresh(): void;
  open(kind: Kind, id: string, o?: OpenOpts): void;
  push(kind: Kind, id: string, o?: OpenOpts): void;
  pop(): void;
  close(): void;
  toast: (msg: string, kind?: ToastKind) => void;
  dialog(node: ReactNode | null): void;
  expanded: boolean;
  setExpanded(v: boolean): void;
}

export function BackButton({ x }: { x: View }) {
  const s = x.st.stack[x.st.stack.length - 1]; if (!s) return null;
  const name = s.kind === 'part' ? x.m.partById(s.id)?.name : `print ${s.id}`;
  return <IconButton icon="arrowLeft" className="back" title={`Back to ${name}`} aria-label="Back" onClick={x.pop} />;
}

export function HeadTail({ x }: { x: View }) {
  // the panel's own controls: always its top-right corner, apart from what acts on the part or print
  return <div className="win">
    <IconButton icon={x.expanded ? 'minus' : 'expand'} title={`${x.expanded ? 'Shrink' : 'Expand'} (F)`} aria-label={x.expanded ? 'Shrink' : 'Expand'} onClick={() => x.setExpanded(!x.expanded)} />
    <IconButton icon="x" title="Close (Esc)" aria-label="Close" onClick={x.close} />
  </div>;
}

/** an icon button (`.o2-iconbtn`) or a `.btn` that opens an action menu */
export function MenuTrigger({ items, iconBtn, ...btn }: { items: MenuItem[]; iconBtn?: boolean } & ButtonProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => setAnchor(anchor ? null : e.currentTarget);
  return <>
    {iconBtn ? <IconButton icon="more" title="More" aria-label="More" aria-haspopup="menu" aria-expanded={!!anchor} onClick={toggle} />
      : <Button {...btn} aria-haspopup="menu" aria-expanded={!!anchor} onClick={toggle} />}
    {anchor && <Menu anchor={anchor} items={items} onClose={() => setAnchor(null)} />}
  </>;
}

/** Split primary/secondary button for Prepare: click imports geometry onto current plate; caret opens all modes. */
export function PrepareSplitButton({
  partId, versionNo, is3mf, variant = 'default', label = 'Add to plate', toast,
}: {
  partId: string; versionNo: number; is3mf: boolean; variant?: ButtonVariant; label?: string; toast: View['toast'];
}) {
  const items: MenuItem[] = [
    { label: 'Add to current plate', icon: 'plus', hint: 'geometry only', onClick: () => void openInPrepare(partId, versionNo, toast, 'add') },
    { label: 'Open in new project', icon: 'layers', hint: 'keeps your presets', onClick: () => void openInPrepare(partId, versionNo, toast, 'new_plate') },
    ...(is3mf ? [
      { sep: true as const },
      { label: 'Open 3MF with its settings', icon: 'sliders' as const, hint: 'replaces project', onClick: () => void openInPrepare(partId, versionNo, toast, 'project') },
    ] : []),
  ];
  return (
    <ButtonGroup>
      <Button variant={variant} icon="layers" title="Import geometry onto the current plate (keeps your printer & presets)"
        onClick={() => void openInPrepare(partId, versionNo, toast, 'add')}>
        {label}
      </Button>
      <MenuTrigger variant={variant} icon="chevronDown" iconOnly className="split-caret"
        title="More ways to open in Prepare" aria-label="Open in Prepare options" items={items} />
    </ButtonGroup>
  );
}
