import { useState } from 'react';
import { AlertTriangle, HardDrive, Plus, RefreshCw, Unlink } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatBytes, formatRelativeDate, getAccountColor } from '../lib/format';
import type { ConnectedAccount, StorageSummary } from '../lib/types';
import { ConfirmDeleteModal } from '../components/FileModals';

interface AccountsPageProps {
  summary: StorageSummary | null;
  driveFolderName: string;
  onAddDrive: () => void;
  onRefreshSummary: () => Promise<void>;
}

export function AccountsPage({
  summary,
  driveFolderName,
  onAddDrive,
  onRefreshSummary,
}: AccountsPageProps) {
  const { pushToast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectedAccount | null>(null);

  const accounts = summary?.accounts ?? [];

  const handleSyncOne = async (account: ConnectedAccount) => {
    setBusyId(account.id);
    try {
      const res = await api.storage.sync(account.id);
      const r = res.sync.results[0];
      if (r?.status === 'error') {
        pushToast(`${account.email}: ${r.error ?? 'Sync failed'}`, 'error');
      } else {
        pushToast(
          `Synced ${account.email} (+${res.sync.filesAdded} added, ${res.sync.filesUpdated} updated, -${res.sync.filesRemoved} removed)`,
          'success'
        );
      }
      await onRefreshSummary();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sync failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#16211f]">Connected Drives</h1>
          <p className="mt-1 text-sm text-[#5c6f6c]">
            Each connected Google account stores files inside its{' '}
            <span className="font-semibold text-[#16211f]">{driveFolderName}</span> folder.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddDrive}
          className="inline-flex items-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a584f]"
        >
          <Plus className="h-4 w-4" />
          Connect another Drive
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#c5d0cc] bg-white px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e6f3f1] text-[#0e6f64]">
            <HardDrive className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#16211f]">No Drives connected yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#5c6f6c]">
            Add your first Google Drive account to start combining space and uploading files.
          </p>
          <button
            type="button"
            onClick={onAddDrive}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a584f]"
          >
            <Plus className="h-4 w-4" />
            Connect Google Drive
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {accounts.map((acc) => {
            const pct =
              acc.storageLimit && acc.storageLimit > 0
                ? Math.min(100, (acc.storageUsed / acc.storageLimit) * 100)
                : 0;
            const color = getAccountColor(acc.colorIndex);
            const isBusy = busyId === acc.id;

            return (
              <div
                key={acc.id}
                className="flex flex-col justify-between rounded-2xl border border-[#dde4e1] bg-white p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                        style={{ backgroundColor: color }}
                      >
                        {acc.displayName.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#16211f]">
                          {acc.displayName}
                        </p>
                        <p className="truncate text-xs text-[#5c6f6c]">{acc.email}</p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        acc.syncStatus === 'ACTIVE'
                          ? 'bg-[#e6f3f1] text-[#0c564d]'
                          : 'bg-[#fdf4e4] text-[#8d540d]'
                      }`}
                    >
                      {acc.syncStatus === 'ACTIVE'
                        ? 'Connected'
                        : acc.syncStatus === 'NEEDS_RECONNECT'
                          ? 'Reconnect'
                          : 'Sync issue'}
                    </span>
                  </div>

                  {acc.syncError && (
                    <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#ecd9b8] bg-[#fdf7ec] px-3 py-2 text-xs text-[#7c561d]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{acc.syncError}</span>
                    </div>
                  )}

                  <div className="mt-5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="tabular-nums font-medium text-[#16211f]">
                        {formatBytes(acc.storageUsed)} used
                      </span>
                      <span className="tabular-nums text-[#5c6f6c]">
                        {acc.isUnlimited
                          ? 'Unlimited plan'
                          : `${formatBytes(acc.storageFree)} free of ${formatBytes(acc.storageLimit)}`}
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#eef2f0]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: acc.isUnlimited ? '12%' : `${Math.max(pct, 1)}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#5c6f6c] tabular-nums">
                    <span>{acc.fileCount} indexed {acc.fileCount === 1 ? 'file' : 'files'}</span>
                    <span>Last synced {formatRelativeDate(acc.lastSyncedAt)}</span>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[#eef2f0] pt-3.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleSyncOne(acc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#dde4e1] px-3 py-1.5 text-xs font-semibold text-[#16211f] transition hover:bg-[#eef2f0] disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                    Sync
                  </button>
                  {acc.syncStatus !== 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={onAddDrive}
                      className="rounded-lg bg-[#0e6f64] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0a584f]"
                    >
                      Reconnect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDisconnectTarget(acc)}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#a13039] transition hover:bg-[#fbecef]"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {disconnectTarget && (
        <ConfirmDeleteModal
          title="Disconnect Google Drive?"
          description={`DriveSandhi will stop listing files from ${disconnectTarget.email}. Your actual files inside Google Drive will NOT be deleted.`}
          confirmLabel="Disconnect Drive"
          onClose={() => setDisconnectTarget(null)}
          onConfirm={async () => {
            await api.storage.disconnectAccount(disconnectTarget.id);
            pushToast(`Disconnected ${disconnectTarget.email}`, 'success');
            await onRefreshSummary();
          }}
        />
      )}
    </div>
  );
}
