/* Library dialogs (mockups/index.html): Import (closes at once; the scan shows in the sidebar, F4), name prompts
   (new collection, rename), and the duplicates review (nothing is deleted without confirmation). */
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { SrcChip } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { Empty } from '../../components/Card';
import { Icon } from '../../components/Icon';
import { PartThumb } from '../../components/Thumb';
import type { ToastKind } from '../../components/Toast';
import type { Orca2dClient } from '../../api/client';
import type { Model } from '../../data/model';
import { cx } from '../../lib/cx';
import { ConfirmDialog } from '../inspector/dialogs';
import { folderName, latest } from './logic';

export function NameDialog({ title, label = 'Name', initial = '', placeholder, ok, note, onOk, onClose }: {
  title: string; label?: string; initial?: string; placeholder?: string; ok: string; note?: string; onOk: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = setTimeout(() => input.current?.select(), 30); return () => clearTimeout(t); }, []);
  const go = () => { const t = v.trim(); if (!t) { input.current?.focus(); return; } onClose(); onOk(t); };
  return (
    <Dialog open title={title} size="narrow" onClose={onClose}
      footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go}>{ok}</Button></>}>
      <label className="field"><span>{label}</span>
        <input ref={input} className="input" value={v} placeholder={placeholder} autoComplete="off" onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
      </label>
      {note && <p className="small faint rename-note">{note}</p>}
    </Dialog>
  );
}

const MODEL_EXT = /\.(stl|3mf|step|stp|obj|drc)$/i;
/** the folder a dropped file sat in ("Models/Toys"), so a dropped folder keeps its structure as collections */
const FOLDER = new WeakMap<File, string>();
const readEntries = (dir: FileSystemDirectoryEntry) => new Promise<FileSystemEntry[]>((done) => {
  const reader = dir.createReader(), all: FileSystemEntry[] = [];
  const next = () => reader.readEntries((batch) => (batch.length ? (all.push(...batch), next()) : done(all)), () => done(all));
  next();
});
async function entryFiles(entry: FileSystemEntry | null): Promise<File[]> {
  if (!entry) return [];
  if (entry.isFile) {
    const file = await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no));
    FOLDER.set(file, entry.fullPath.split('/').filter(Boolean).slice(0, -1).join('/'));
    return [file];
  }
  return (await Promise.all((await readEntries(entry as FileSystemDirectoryEntry)).map(entryFiles))).flat();
}
/** The model files in a drop, looking inside dropped folders. */
export async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((it) => it.webkitGetAsEntry?.() ?? null);   // read synchronously: items die with the event
  const files = entries.some(Boolean) ? (await Promise.all(entries.map(entryFiles))).flat() : [...dt.files];
  return files.filter((f) => MODEL_EXT.test(f.name));
}

/** watching: the imported folder, which is watched for new and changed files from now on */
export interface ImportResult { added: number; existing: number; failed: number; watching?: string }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Import: choose a folder (orca2d reads the whole tree where it is; subfolders become nested collections, and the
    folder is watched from then on, so new and changed files come in later), or pick or drop files (uploaded one by
    one). Stays open with a progress bar while it runs. */
export function ImportDialog({ client, initial = [], onDone, onClose }: { client: Orca2dClient | null; initial?: File[]; onDone: (r: ImportResult) => void; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>(initial);
  const [folder, setFolder] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number; current?: string } | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const add = (more: File[]) => { setFolder(null); setFiles((cur) => [...cur, ...more.filter((f) => MODEL_EXT.test(f.name) && !cur.some((c) => c.name === f.name && c.size === f.size && FOLDER.get(c) === FOLDER.get(f)))]); };
  const chooseFolder = async () => {
    setError('');
    try { const path = await client?.pickFolder(); if (path) { setFolder(path); setFiles([]); } }
    catch { setError('Could not open the folder dialog. Drop the folder here instead.'); }
  };
  const run = async () => {
    if (!client) { setError('The library service is not running, so nothing can be imported.'); return; }
    const r: ImportResult = { added: 0, existing: 0, failed: 0 };
    try {
      if (folder) {
        let job = await client.startImport(folder);
        while (job.state === 'running') { setBusy({ done: job.done, total: job.total, current: job.current }); await wait(400); job = await client.importStatus(job.id); }
        if (job.state === 'failed') throw new Error(job.detail);
        Object.assign(r, { added: job.added ?? 0, existing: job.existing ?? 0, failed: job.failed ?? 0 });
        r.watching = folder;   // an imported folder is watched from then on (orca2d does that as part of the import)
      } else {
        for (const [i, f] of files.entries()) {
          setBusy({ done: i, total: files.length, current: f.name });
          try { if ((await client.uploadPart(f, FOLDER.get(f))).existing) r.existing++; else r.added++; } catch { r.failed++; }
        }
      }
      onClose(); onDone(r);
    } catch (e) {
      setBusy(null); setError(`The import stopped: ${e instanceof Error && e.message ? e.message : 'the library service did not answer'}`);
    }
  };
  const ready = !!folder || files.length > 0;
  return (
    <Dialog open title="Import" onClose={busy ? () => {} : onClose}
      footer={<>
        <span className="spacer" /><Button disabled={!!busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!ready || !!busy} onClick={() => void run()}>
          {folder ? 'Import folder' : files.length > 1 ? `Import ${files.length} files` : 'Import'}
        </Button>
      </>}>
      <div className="col gap-4">
        <div className={cx('dropzone', over && 'over')} tabIndex={0}
          onDragEnter={(e) => { e.preventDefault(); setOver(true); }} onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void droppedFiles(e.dataTransfer).then(add); }}>
          <Icon name="folderPlus" /><strong>Drop files or a folder here</strong>
          <span>STL, 3MF, STEP and OBJ. A folder brings in everything inside it; its subfolders become collections.</span>
          <div className="row gap-2">
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void chooseFolder()}>Choose folder…</Button>
            <Button size="sm" disabled={!!busy} onClick={() => input.current?.click()}>Choose files…</Button>
          </div>
          <input ref={input} type="file" multiple hidden accept=".stl,.3mf,.step,.stp,.obj,.drc"
            onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </div>
        {folder && <div className="imp-picked"><Icon name="folder" size="sm" /><code>{folder}</code></div>}
        {folder && <p className="small muted">New and changed files in this folder are added by themselves from now on.</p>}
        {files.length > 0 && (
          <div className="col gap-2">
            {files.slice(0, 6).map((f) => <div key={`${FOLDER.get(f) ?? ''}/${f.name}/${f.size}`} className="imp-picked"><Icon name="box" size="sm" /><code>{f.name}</code></div>)}
            {files.length > 6 && <div className="imp-picked"><span className="faint">and {files.length - 6} more</span></div>}
          </div>
        )}
        {busy && (
          <div className="imp-progress">
            <progress value={busy.done} max={Math.max(1, busy.total)} />
            <span>{busy.total ? `${busy.done} of ${busy.total}` : 'Looking for models…'}{busy.current ? ` · ${busy.current}` : ''}</span>
          </div>
        )}
        {error && <p className="small faint">{error}</p>}
      </div>
    </Dialog>
  );
}

export function DuplicatesDialog({ m, onChange, onClose, toast }: { m: Model; onChange: () => void; onClose: () => void; toast: (msg: string, kind?: ToastKind) => void }) {
  const [, bump] = useState(0);
  const [confirm, setConfirm] = useState<{ i: number; keep: 'a' | 'b' } | null>(null);
  const done = (i: number, msg: string) => { m.data.duplicates.splice(i, 1); bump((n) => n + 1); onChange(); toast(msg, 'ok'); };
  const side = (id?: string, file?: string) => {
    const p = id ? m.partById(id) : undefined;
    const prints = p ? m.printsForPart(p.id).length : 0;
    return (
      <div className="side">
        {p ? <PartThumb part={p} shape="sq" /> : <div className="nothumb"><Icon name="box" /></div>}
        <div className="t"><b>{p ? p.name : folderName(file ?? '')}</b><span>{p ? `${latest(p)?.fileName ?? p.id} · ${prints} ${prints === 1 ? 'print' : 'prints'}` : file}</span></div>
      </div>
    );
  };
  const c = confirm && m.data.duplicates[confirm.i];
  const gone = c ? (confirm!.keep === 'a' ? (c.b ? m.partById(c.b)?.name : c.bFile) : m.partById(c.a)?.name) ?? '' : '';
  return (
    <>
      <Dialog open title="Duplicates" onClose={onClose}
        footer={<><span className="small faint grow">Found by the file-hash and geometry scan. Keeping one moves the other to the Trash.</span><Button onClick={onClose}>Done</Button></>}>
        {!m.data.duplicates.length ? <Empty icon="check" title="No duplicates left">The next folder scan checks again.</Empty> : (
          <div className="dup-list">
            {m.data.duplicates.map((d, i) => (
              <div className="dup" key={d.a + (d.b ?? d.bFile)}>
                <div className="why"><SrcChip kind="file" label="File scan" />{d.reason}</div>
                {side(d.a)}{side(d.b, d.bFile)}
                <div className="acts">
                  <Button size="sm" onClick={() => done(i, 'Kept both · this pair will not be flagged again')}>Keep both</Button>
                  <Button size="sm" onClick={() => setConfirm({ i, keep: 'a' })}>Keep left</Button>
                  <Button size="sm" onClick={() => setConfirm({ i, keep: 'b' })}>Keep right</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Dialog>
      {confirm && c && (
        <ConfirmDialog title={`Move ${gone} to the Trash?`} ok="Move to Trash" danger onClose={() => setConfirm(null)}
          onOk={() => {
            const drop = confirm.keep === 'a' ? c.b : c.a;
            if (drop) m.data.parts = m.data.parts.filter((p) => p.id !== drop);
            done(confirm.i, `Moved ${gone} to the Trash`);
          }}>
          <p className="muted">Its journal entries stay and point at the part you keep. You can restore it from the Trash.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
