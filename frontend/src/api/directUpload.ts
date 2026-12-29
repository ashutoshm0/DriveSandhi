export interface DirectUploadOptions {
  file: File;
  sessionUri: string;
  chunkSize: number;
  signal: AbortSignal;
  /** Continue a session that already received some bytes */
  resume?: boolean;
  onProgress: (loadedBytes: number, totalBytes: number) => void;
}

interface GoogleDriveUploadResult {
  id: string;
  name?: string;
}

/** Google refused the session itself, so it cannot be resumed */
export class UploadRejectedError extends Error {}

// A connection can go silent without reporting an error
const STALL_TIMEOUT_MS = 60_000;
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000];

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Upload canceled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

function sendChunk(params: {
  sessionUri: string;
  chunk: Blob | null;
  contentType: string;
  contentRange: string | null;
  signal: AbortSignal;
  onChunkProgress: (chunkLoaded: number) => void;
}): Promise<{ status: number; responseText: string; rangeHeader: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.sessionUri, true);
    xhr.setRequestHeader('Content-Type', params.contentType);
    if (params.contentRange) {
      xhr.setRequestHeader('Content-Range', params.contentRange);
    }

    const handleAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload canceled', 'AbortError'));
    };
    let stallTimer: ReturnType<typeof setTimeout>;
    const restartStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        reject(new Error('The connection to Google Drive stopped responding. Press Retry to continue this upload.'));
        xhr.abort();
      }, STALL_TIMEOUT_MS);
    };
    const cleanUp = () => {
      clearTimeout(stallTimer);
      params.signal.removeEventListener('abort', handleAbort);
    };
    params.signal.addEventListener('abort', handleAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      restartStallTimer();
      if (evt.lengthComputable) {
        params.onChunkProgress(evt.loaded);
      }
    };

    xhr.onload = () => {
      cleanUp();
      resolve({
        status: xhr.status,
        responseText: xhr.responseText,
        rangeHeader: xhr.getResponseHeader('Range'),
      });
    };

    xhr.onerror = () => {
      cleanUp();
      reject(
        new Error(
          'Browser could not upload directly to Google Drive. Check your connection or allowed Origin settings.'
        )
      );
    };

    xhr.onabort = () => {
      cleanUp();
      reject(new DOMException('Upload canceled', 'AbortError'));
    };

    restartStallTimer();
    xhr.send(params.chunk);
  });
}

export async function uploadFileDirectToGoogleDrive(
  opts: DirectUploadOptions
): Promise<GoogleDriveUploadResult> {
  const total = opts.file.size;
  const contentType = opts.file.type || 'application/octet-stream';

  let offset = 0;
  let failures = 0;
  // After any interruption, ask Google how much it has before sending more
  let checkStatus = opts.resume ?? false;

  for (;;) {
    if (opts.signal.aborted) {
      throw new DOMException('Upload canceled', 'AbortError');
    }

    const start = offset;
    const end = Math.min(start + opts.chunkSize, total) - 1;
    const wholeFile = start === 0 && end === total - 1;

    let res: Awaited<ReturnType<typeof sendChunk>> | null = null;
    let failure = new Error('Google Drive is not responding. Press Retry to continue this upload.');
    try {
      res = await sendChunk({
        sessionUri: opts.sessionUri,
        chunk: checkStatus ? null : opts.file.slice(start, end + 1),
        contentType,
        contentRange: checkStatus
          ? `bytes */${total}`
          : wholeFile
            ? null
            : `bytes ${start}-${end}/${total}`,
        signal: opts.signal,
        onChunkProgress: (loaded) => {
          if (!checkStatus) opts.onProgress(start + loaded, total);
        },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      if (err instanceof Error) failure = err;
    }

    if (res && res.status >= 200 && res.status < 300) {
      opts.onProgress(total, total);
      const parsed = JSON.parse(res.responseText) as GoogleDriveUploadResult;
      if (!parsed.id) throw new Error('Google Drive did not return a file ID.');
      return parsed;
    }

    if (res?.status === 308) {
      // Advance strictly to Google's confirmed byte offset
      const match = res.rangeHeader?.match(/bytes=0-(\d+)/i);
      if (match) {
        offset = Number(match[1]) + 1;
      } else {
        offset = checkStatus ? 0 : end + 1;
      }
      if (!checkStatus) failures = 0;
      checkStatus = false;
      opts.onProgress(offset, total);
      continue;
    }

    if (res && res.status < 500 && res.status !== 429 && res.status !== 408) {
      throw new UploadRejectedError(`Google Drive upload failed (HTTP ${res.status}).`);
    }

    if (failures >= RETRY_DELAYS_MS.length) throw failure;
    await delay(RETRY_DELAYS_MS[failures], opts.signal);
    failures += 1;
    checkStatus = true;
  }
}
