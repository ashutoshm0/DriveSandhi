import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api/client';
import { uploadFileDirectToGoogleDrive } from '../api/directUpload';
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
  uploadSessionId?: string;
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
  const speedTrackerRef = useRef(new Map<string, { lastBytes: number; lastTs: number }>());

  const updateTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const runUpload = useCallback(
    async (task: UploadTask) => {
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      speedTrackerRef.current.set(task.id, { lastBytes: 0, lastTs: performance.now() });

      updateTask(task.id, {
        status: 'uploading',
        loadedBytes: 0,
        speedBps: 0,
        error: undefined,
      });

      let uploadSessionId: string | undefined;
      try {
        const init = await api.uploads.init({
          fileName: task.file.name,
          mimeType: task.file.type || 'application/octet-stream',
          sizeBytes: task.file.size,
          folderId: task.folderId,
        });
        uploadSessionId = init.uploadId;

        updateTask(task.id, {
          uploadSessionId: init.uploadId,
          accountEmail: init.account.email,
          accountColorIndex: init.account.colorIndex,
        });

        const driveResult = await uploadFileDirectToGoogleDrive({
          file: task.file,
          sessionUri: init.sessionUri,
          chunkSize: init.chunkSize,
          signal: controller.signal,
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
        });

        updateTask(task.id, { status: 'finalizing', loadedBytes: task.file.size, speedBps: 0 });
        await api.uploads.complete(init.uploadId, driveResult.id);

        updateTask(task.id, { status: 'completed', loadedBytes: task.file.size, speedBps: 0 });
        setCompletionVersion((v) => v + 1);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (uploadSessionId) {
            await api.uploads.cancel(uploadSessionId).catch(() => {});
          }
          updateTask(task.id, { status: 'canceled', speedBps: 0 });
          return;
        }
        const message = err instanceof Error ? err.message : 'Upload failed.';
        updateTask(task.id, { status: 'error', speedBps: 0, error: message });
        pushToast(`${task.file.name}: ${message}`, 'error');
      } finally {
        controllersRef.current.delete(task.id);
        speedTrackerRef.current.delete(task.id);
      }
    },
    [pushToast, updateTask]
  );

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

      // Start uploads cleanly (direct browser-to-Google streams run smoothly in parallel)
      for (const task of created) {
        void runUpload(task);
      }
    },
    [runUpload]
  );

  const cancelTask = useCallback((taskId: string) => {
    const controller = controllersRef.current.get(taskId);
    if (controller) {
      controller.abort();
    } else {
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status: 'canceled', speedBps: 0 } : t))
      );
    }
  }, []);

  const retryTask = useCallback(
    (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      void runUpload(task);
    },
    [runUpload, tasks]
  );

  const clearCompleted = useCallback(() => {
    setTasks((prev) => {
      const next = prev.filter((t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'finalizing');
      if (next.length === 0) setPanelOpen(false);
      return next;
    });
  }, []);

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
