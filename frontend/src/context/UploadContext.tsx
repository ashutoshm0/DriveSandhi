import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError, attemptSessionRefresh } from '../api/client';
import { delay, uploadFileDirectToGoogleDrive, UploadRejectedError } from '../api/directUpload';
import { useToast } from './ToastContext';

export type UploadItemStatus = 'queued' | 'uploading' | 'finalizing' | 'completed' | 'error' | 'canceled';

export interface UploadTask {
  id: string;
  file: File;
  folderId: string | null;
  status: UploadItemStatus;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
  accountEmail?: string;
  accountColorIndex?: number;
  error?: string;
}

interface UploadSession {
  uploadId: string;
  sessionUri: string;
  chunkSize: number;
  driveFileId?: string;
}

const MAX_PARALLEL_UPLOADS = 3;
const REFRESH_INTERVAL_MS = 2000;
const SESSION_RENEW_MS = 10 * 60 * 1000;

// Large batches can outrun the API rate limit, so wait as told instead of failing the file
async function waitOutRateLimit<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (;;) {
    try {
      return await request();
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 429) throw err;
      await delay(Math.max(err.retryAfterSec, 1) * 1000, signal);
    }
  }
}

interface UploadContextValue {
  tasks: UploadTask[];
  panelOpen: boolean;
  panelMinimized: boolean;
  setPanelMinimized: (value: boolean) => void;
  setPanelOpen: (value: boolean) => void;
  enqueueFiles: (files: FileList | File[], folderId: string | null) => void;
  cancelTask: (taskId: string) => void;
  retryTask: (taskId: string) => void;
  clearCompleted: () => void;
  cancelAll: () => void;
  completionVersion: number;
}

const UploadContext = createContext<UploadContextValue | null>(null);

export function UploadProvider({ children }: { children: ReactNode }) {
  const { pushToast } = useToast();
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelMinimized, setPanelMinimized] = useState(false);
  const [completionVersion, setCompletionVersion] = useState(0);

  const controllersRef = useRef(new Map<string, AbortController>());
  const queueRef = useRef<UploadTask[]>([]);
  const activeCountRef = useRef(0);
  // Kept after a failure so Retry continues where the upload stopped
  const sessionsRef = useRef(new Map<string, UploadSession>());
  const refreshTimerRef = useRef<number | null>(null);
  const speedTrackerRef = useRef(new Map<string, { lastBytes: number; lastTs: number }>());

  const updateTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const dropSession = useCallback(async (taskId: string) => {
    const session = sessionsRef.current.get(taskId);
    if (!session) return;
    sessionsRef.current.delete(taskId);
    await api.uploads.cancel(session.uploadId).catch(() => {});
  }, []);

  // Closing the page ends its uploads, so give back the space they reserved
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      for (const session of sessionsRef.current.values()) {
        if (!session.driveFileId) void api.uploads.cancel(session.uploadId).catch(() => {});
      }
    };
    // A long upload makes no API calls; without renewal the request above would be rejected
    const renewTimer = window.setInterval(() => {
      if (controllersRef.current.size > 0) void attemptSessionRefresh();
    }, SESSION_RENEW_MS);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.clearInterval(renewTimer);
    };
  }, []);

  // Many small files finish close together; refresh the file list once for all of them
  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current !== null) return;
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      setCompletionVersion((v) => v + 1);
    }, REFRESH_INTERVAL_MS);
  }, []);

  const runUpload = useCallback(
    async (task: UploadTask) => {
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      speedTrackerRef.current.set(task.id, { lastBytes: 0, lastTs: performance.now() });

      updateTask(task.id, {
        status: 'uploading',
        speedBps: 0,
        error: undefined,
      });

      try {
        let session = sessionsRef.current.get(task.id);
        const resume = Boolean(session);
        if (!session) {
          const init = await waitOutRateLimit(
            () =>
              api.uploads.init({
                fileName: task.file.name,
                mimeType: task.file.type || 'application/octet-stream',
                sizeBytes: task.file.size,
                folderId: task.folderId,
              }),
            controller.signal
          );
          session = { uploadId: init.uploadId, sessionUri: init.sessionUri, chunkSize: init.chunkSize };
          sessionsRef.current.set(task.id, session);
          updateTask(task.id, {
            accountEmail: init.account.email,
            accountColorIndex: init.account.colorIndex,
          });
        }
        const { uploadId, sessionUri, chunkSize } = session;

        session.driveFileId ??= (await uploadFileDirectToGoogleDrive({
          file: task.file,
          sessionUri,
          chunkSize,
          signal: controller.signal,
          resume,
          onProgress: (loaded, total) => {
            const now = performance.now();
            const tracker = speedTrackerRef.current.get(task.id);
            let speedBps = 0;
            if (tracker && now - tracker.lastTs >= 250) {
              const deltaBytes = Math.max(loaded - tracker.lastBytes, 0);
              const deltaSec = (now - tracker.lastTs) / 1000;
              speedBps = deltaSec > 0 ? deltaBytes / deltaSec : 0;
              speedTrackerRef.current.set(task.id, { lastBytes: loaded, lastTs: now });
              updateTask(task.id, { loadedBytes: loaded, totalBytes: total, speedBps });
            } else {
              updateTask(task.id, { loadedBytes: loaded, totalBytes: total });
            }
          },
        })).id;
        const { driveFileId } = session;

        updateTask(task.id, { status: 'finalizing', loadedBytes: task.file.size, speedBps: 0 });
        await waitOutRateLimit(() => api.uploads.complete(uploadId, driveFileId), controller.signal);
        sessionsRef.current.delete(task.id);

        updateTask(task.id, { status: 'completed', loadedBytes: task.file.size, speedBps: 0 });
        scheduleRefresh();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          await dropSession(task.id);
          updateTask(task.id, { status: 'canceled', speedBps: 0 });
          return;
        }
        if (err instanceof UploadRejectedError) await dropSession(task.id);
        const message = err instanceof Error ? err.message : 'Upload failed.';
        updateTask(task.id, { status: 'error', speedBps: 0, error: message });
        pushToast(`${task.file.name}: ${message}`, 'error');
      } finally {
        controllersRef.current.delete(task.id);
        speedTrackerRef.current.delete(task.id);
      }
    },
    [dropSession, pushToast, scheduleRefresh, updateTask]
  );

  const startNext = useCallback(() => {
    while (activeCountRef.current < MAX_PARALLEL_UPLOADS && queueRef.current.length > 0) {
      const task = queueRef.current.shift()!;
      activeCountRef.current += 1;
      void runUpload(task).finally(() => {
        activeCountRef.current -= 1;
        startNext();
      });
    }
  }, [runUpload]);

  const enqueueFiles = useCallback(
    (files: FileList | File[], folderId: string | null) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      const created: UploadTask[] = list.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        folderId,
        status: 'queued',
        loadedBytes: 0,
        totalBytes: file.size,
        speedBps: 0,
      }));

      setTasks((prev) => [...created, ...prev]);
      setPanelOpen(true);
      setPanelMinimized(false);

      queueRef.current.push(...created);
      startNext();
    },
    [startNext]
  );

  const cancelTask = useCallback((taskId: string) => {
    const controller = controllersRef.current.get(taskId);
    if (controller) {
      controller.abort();
    } else {
      queueRef.current = queueRef.current.filter((t) => t.id !== taskId);
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status: 'canceled', speedBps: 0 } : t))
      );
    }
  }, []);

  const retryTask = useCallback(
    (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || controllersRef.current.has(taskId) || queueRef.current.some((t) => t.id === taskId)) return;
      updateTask(taskId, { status: 'queued', error: undefined });
      queueRef.current.push(task);
      startNext();
    },
    [startNext, tasks, updateTask]
  );

  const clearCompleted = useCallback(() => {
    for (const t of tasks) {
      if (t.status === 'error') void dropSession(t.id);
    }
    setTasks((prev) => {
      const next = prev.filter((t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'finalizing');
      if (next.length === 0) setPanelOpen(false);
      return next;
    });
  }, [dropSession, tasks]);

  const cancelAll = useCallback(() => {
    queueRef.current = [];
    controllersRef.current.forEach((controller) => controller.abort());
    for (const taskId of [...sessionsRef.current.keys()]) void dropSession(taskId);
  }, [dropSession]);

  return (
    <UploadContext.Provider
      value={{
        tasks,
        panelOpen,
        panelMinimized,
        setPanelMinimized,
        setPanelOpen,
        enqueueFiles,
        cancelTask,
        retryTask,
        clearCompleted,
        cancelAll,
        completionVersion,
      }}
    >
      {children}
    </UploadContext.Provider>
  );
}

export function useUploads() {
  const ctx = useContext(UploadContext);
  if (!ctx) throw new Error('useUploads must be used inside UploadProvider');
  return ctx;
}
