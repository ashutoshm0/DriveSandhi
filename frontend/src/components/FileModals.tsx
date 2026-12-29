import { useEffect, useState, type FormEvent } from 'react';
import { Folder, X } from 'lucide-react';
import type { FolderItem } from '../lib/types';

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211f]/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#dde4e1] bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#16211f]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-[#5c6f6c] hover:bg-[#eef2f0] hover:text-[#16211f]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function NamePromptModal({
  title,
  label,
  initialValue = '',
  submitLabel,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  initialValue?: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={title} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">{label}</label>
          <input
            type="text"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none transition focus:border-[#0e6f64]"
          />
          {error && <p className="mt-1.5 text-xs font-medium text-[#a13039]">{error}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#dde4e1] px-4 py-2 text-sm font-medium text-[#3f504d] hover:bg-[#eef2f0]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-[#0e6f64] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0a584f] disabled:opacity-60"
          >
            {busy ? 'Saving...' : submitLabel}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function MoveModal({
  itemName,
  currentFolderId,
  folders,
  excludedFolderIds = [],
  onClose,
  onMove,
}: {
  itemName: string;
  currentFolderId: string | null;
  folders: FolderItem[];
  excludedFolderIds?: string[];
  onClose: () => void;
  onMove: (targetFolderId: string | null) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string | null>(currentFolderId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = folders.filter((f) => !excludedFolderIds.includes(f.id));

  const handleMove = async () => {
    setBusy(true);
    setError(null);
    try {
      await onMove(selected);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move item.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Move "${itemName}"`} onClose={onClose}>
      <p className="mb-3 text-sm text-[#5c6f6c]">Choose a destination folder:</p>
      <div className="max-h-60 divide-y divide-[#eef2f0] overflow-y-auto rounded-xl border border-[#dde4e1]">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition ${
            selected === null
              ? 'bg-[#e6f3f1] font-semibold text-[#0c564d]'
              : 'text-[#16211f] hover:bg-[#f6f8f7]'
          }`}
        >
          <Folder className="h-4 w-4 shrink-0" />
          My Files (root)
        </button>
        {available.map((folder) => (
          <button
            key={folder.id}
            type="button"
            onClick={() => setSelected(folder.id)}
            className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition ${
              selected === folder.id
                ? 'bg-[#e6f3f1] font-semibold text-[#0c564d]'
                : 'text-[#16211f] hover:bg-[#f6f8f7]'
            }`}
          >
            <Folder className="h-4 w-4 shrink-0" />
            <span className="truncate">{folder.name}</span>
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-xs font-medium text-[#a13039]">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-[#dde4e1] px-4 py-2 text-sm font-medium text-[#3f504d] hover:bg-[#eef2f0]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleMove()}
          className="rounded-xl bg-[#0e6f64] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0a584f] disabled:opacity-60"
        >
          {busy ? 'Moving...' : 'Move here'}
        </button>
      </div>
    </ModalShell>
  );
}

export function ConfirmDeleteModal({
  title,
  description,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={title} onClose={onClose}>
      <p className="text-sm leading-relaxed text-[#5c6f6c]">{description}</p>
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-[#a13039]">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-[#dde4e1] px-4 py-2 text-sm font-medium text-[#3f504d] hover:bg-[#eef2f0]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConfirm()}
          className="rounded-xl bg-[#b43e47] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#99323a] disabled:opacity-60"
        >
          {busy ? 'Working...' : confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}
