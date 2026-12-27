import { formatBytes, getAccountColor } from '../lib/format';
import type { StorageSummary } from '../lib/types';
import { HardDrive, Plus } from 'lucide-react';

interface QuotaStripProps {
  summary: StorageSummary | null;
  activeAccountFilter: string;
  onFilterAccount: (accountId: string) => void;
  onAddDrive: () => void;
}

export function QuotaStrip({
  summary,
  activeAccountFilter,
  onFilterAccount,
  onAddDrive,
}: QuotaStripProps) {
  if (!summary || summary.accountCount === 0) {
    return (
      <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-dashed border-[#c5d0cc] bg-white px-5 py-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e6f3f1] text-[#0e6f64]">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[#16211f]">No Google Drive connected yet</p>
            <p className="mt-0.5 text-sm text-[#5c6f6c]">
              Connect a Drive account to combine free space and start uploading right away.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onAddDrive}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a584f]"
        >
          <Plus className="h-4 w-4" />
          Connect Google Drive
        </button>
      </div>
    );
  }

  const totalCapacity = summary.totalLimit ?? Math.max(summary.totalUsed, 1);
  const usedPercent =
    summary.totalLimit && summary.totalLimit > 0
      ? Math.min(100, (summary.totalUsed / summary.totalLimit) * 100)
      : 0;

  return (
    <section
      aria-label="Unified storage summary"
      className="rounded-2xl border border-[#dde4e1] bg-white px-5 py-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5">
          <div>
            <span className="text-xs font-medium text-[#5c6f6c]">Total storage</span>
            <p className="tabular-nums text-xl font-bold tracking-[-0.02em] text-[#16211f]">
              {summary.hasUnlimitedAccount ? 'Unlimited' : formatBytes(summary.totalLimit)}
            </p>
          </div>
          <div>
            <span className="text-xs font-medium text-[#5c6f6c]">Used</span>
            <p className="tabular-nums text-base font-semibold text-[#16211f]">
              {formatBytes(summary.totalUsed)}
            </p>
          </div>
          <div>
            <span className="text-xs font-medium text-[#5c6f6c]">Free</span>
            <p className="tabular-nums text-base font-semibold text-[#0e6f64]">
              {summary.hasUnlimitedAccount ? 'Unlimited' : formatBytes(summary.totalFree)}
            </p>
          </div>
        </div>

        <p className="tabular-nums text-xs font-medium text-[#5c6f6c]">
          {summary.hasUnlimitedAccount
            ? `${summary.accountCount} ${summary.accountCount === 1 ? 'Drive' : 'Drives'} joined`
            : `${usedPercent.toFixed(usedPercent >= 10 ? 0 : 1)}% used across ${summary.accountCount} ${summary.accountCount === 1 ? 'Drive' : 'Drives'}`}
        </p>
      </div>

      {/* Signature Sandhi joined-segment quota bar */}
      <div className="mt-3.5 flex h-2.5 w-full overflow-hidden rounded-full bg-[#eef2f0]">
        {summary.accounts.map((acc) => {
          const share =
            totalCapacity > 0 ? Math.max(0, (acc.storageUsed / totalCapacity) * 100) : 0;
          if (share <= 0) return null;
          return (
            <div
              key={acc.id}
              title={`${acc.email}: ${formatBytes(acc.storageUsed)} used`}
              style={{
                width: `${Math.max(share, 0.8)}%`,
                backgroundColor: getAccountColor(acc.colorIndex),
              }}
              className="h-full border-r border-white/80 last:border-r-0 transition-all duration-300"
            />
          );
        })}
      </div>

      {/* Per-account quick filter pills */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onFilterAccount('')}
          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
            activeAccountFilter === ''
              ? 'bg-[#16211f] text-white'
              : 'bg-[#eef2f0] text-[#3f504d] hover:bg-[#e1e8e5]'
          }`}
        >
          All Drives
        </button>
        {summary.accounts.map((acc) => {
          const selected = activeAccountFilter === acc.id;
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => onFilterAccount(selected ? '' : acc.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                selected
                  ? 'border-[#16211f] bg-[#16211f] text-white'
                  : 'border-[#dde4e1] bg-white text-[#3f504d] hover:border-[#c5d0cc]'
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: getAccountColor(acc.colorIndex) }}
                aria-hidden="true"
              />
              <span className="max-w-[160px] truncate">{acc.email}</span>
              <span className={`tabular-nums ${selected ? 'text-white/75' : 'text-[#5c6f6c]'}`}>
                {acc.isUnlimited ? formatBytes(acc.storageUsed) : `${formatBytes(acc.storageFree)} free`}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
