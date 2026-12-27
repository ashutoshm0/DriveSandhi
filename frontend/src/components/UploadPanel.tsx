import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RotateCw,
  Upload,
  X,
} from 'lucide-react';
import { useUploads } from '../context/UploadContext';
import { formatBytes, getAccountColor } from '../lib/format';

export function UploadPanel() {
  const {
    tasks,
    panelOpen,
    panelMinimized,
    setPanelMinimized,
    cancelTask,
    retryTask,
    clearCompleted,
  } = useUploads();

  if (!panelOpen || tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'finalizing'
  ).length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const errorCount = tasks.filter((t) => t.status === 'error').length;

  const headerTitle =
    activeCount > 0
      ? `Uploading ${activeCount} ${activeCount === 1 ? 'file' : 'files'}`
      : errorCount > 0
        ? `${errorCount} upload${errorCount === 1 ? '' : 's'} need attention`
        : `Uploaded ${completedCount} ${completedCount === 1 ? 'file' : 'files'}`;

  return (
    <aside
      aria-label="Upload progress"
      className="fixed bottom-4 right-4 z-40 w-[min(92vw,376px)] overflow-hidden rounded-2xl border border-[#cfd8d5] bg-white shadow-[0_12px_36px_rgba(22,33,31,0.14)]"
    >
      <div className="flex items-center justify-between bg-[#16211f] px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          {activeCount > 0 ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#80d6c9]" />
          ) : errorCount > 0 ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#f3a8ae]" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#80d6c9]" />
          )}
          <span className="truncate text-sm font-semibold">{headerTitle}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPanelMinimized(!panelMinimized)}
            aria-label={panelMinimized ? 'Expand upload panel' : 'Minimize upload panel'}
            className="rounded-lg p-1 text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            {panelMinimized ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={clearCompleted}
            aria-label={activeCount > 0 ? 'Clear finished uploads' : 'Close upload panel'}
            className="rounded-lg p-1 text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!panelMinimized && (
        <ul className="max-h-72 divide-y divide-[#eef2f0] overflow-y-auto">
          {tasks.map((task) => {
            const pct =
              task.totalBytes > 0
                ? Math.min(100, Math.round((task.loadedBytes / task.totalBytes) * 100))
                : task.status === 'completed'
                  ? 100
                  : 0;
            const barColor =
              task.status === 'error'
                ? '#b43e47'
                : task.accountColorIndex !== undefined
                  ? getAccountColor(task.accountColorIndex)
                  : '#0e6f64';

            return (
              <li key={task.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#eef2f0] text-[#3f504d]">
                      <Upload className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#16211f]" title={task.file.name}>
                        {task.file.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[#5c6f6c] tabular-nums">
                        {task.status === 'uploading' && (
                          <>
                            {formatBytes(task.loadedBytes)} of {formatBytes(task.totalBytes)}
                            {task.speedBps > 0 ? ` — ${formatBytes(task.speedBps)}/s` : ''}
                          </>
                        )}
                        {task.status === 'queued' && 'Choosing best Drive...'}
                        {task.status === 'finalizing' && 'Saving to dashboard...'}
                        {task.status === 'completed' &&
                          (task.accountEmail ? `Saved in ${task.accountEmail}` : 'Saved to Drive')}
                        {task.status === 'canceled' && 'Canceled'}
                        {task.status === 'error' && (
                          <span className="text-[#a13039]">{task.error || 'Upload failed'}</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {task.status === 'completed' && (
                      <CheckCircle2 className="h-4 w-4 text-[#0e6f64]" />
                    )}
                    {(task.status === 'uploading' || task.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => cancelTask(task.id)}
                        aria-label={`Cancel ${task.file.name}`}
                        className="rounded-md p-1 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {(task.status === 'error' || task.status === 'canceled') && (
                      <button
                        type="button"
                        onClick={() => retryTask(task.id)}
                        aria-label={`Retry ${task.file.name}`}
                        className="rounded-md p-1 text-[#0e6f64] transition hover:bg-[#e6f3f1]"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {(task.status === 'uploading' || task.status === 'finalizing' || task.status === 'queued') && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#eef2f0]">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${task.status === 'finalizing' ? 100 : Math.max(pct, 4)}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
