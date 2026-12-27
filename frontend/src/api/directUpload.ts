export interface DirectUploadOptions {
  file: File;
  sessionUri: string;
  chunkSize: number;
  signal: AbortSignal;
  onProgress: (loadedBytes: number, totalBytes: number) => void;
}

interface GoogleDriveUploadResult {
  id: string;
  name?: string;
}

function sendChunk(params: {
  sessionUri: string;
  chunk: Blob;
  contentType: string;
  start: number;
  end: number;
  total: number;
  useContentRange: boolean;
  signal: AbortSignal;
  onChunkProgress: (chunkLoaded: number) => void;
}): Promise<{ status: number; responseText: string; rangeHeader: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.sessionUri, true);
    xhr.setRequestHeader('Content-Type', params.contentType);
    if (params.useContentRange) {
      xhr.setRequestHeader('Content-Range', `bytes ${params.start}-${params.end}/${params.total}`);
    }

    const handleAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload canceled', 'AbortError'));
    };
    params.signal.addEventListener('abort', handleAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        params.onChunkProgress(evt.loaded);
      }
    };

    xhr.onload = () => {
      params.signal.removeEventListener('abort', handleAbort);
      resolve({
        status: xhr.status,
        responseText: xhr.responseText,
        rangeHeader: xhr.getResponseHeader('Range'),
      });
    };

    xhr.onerror = () => {
      params.signal.removeEventListener('abort', handleAbort);
      reject(
        new Error(
          'Browser could not upload directly to Google Drive. Check your connection or allowed Origin settings.'
        )
      );
    };

    xhr.onabort = () => {
      params.signal.removeEventListener('abort', handleAbort);
      reject(new DOMException('Upload canceled', 'AbortError'));
    };

    xhr.send(params.chunk);
  });
}

export async function uploadFileDirectToGoogleDrive(
  opts: DirectUploadOptions
): Promise<GoogleDriveUploadResult> {
  const total = opts.file.size;
  const contentType = opts.file.type || 'application/octet-stream';

  // Empty or small files upload in a single PUT without Content-Range complexity
  if (total === 0 || total <= opts.chunkSize) {
    const res = await sendChunk({
      sessionUri: opts.sessionUri,
      chunk: opts.file,
      contentType,
      start: 0,
      end: Math.max(total - 1, 0),
      total,
      useContentRange: false,
      signal: opts.signal,
      onChunkProgress: (loaded) => opts.onProgress(loaded, total),
    });

    if (res.status >= 200 && res.status < 300) {
      opts.onProgress(total, total);
      const parsed = JSON.parse(res.responseText) as GoogleDriveUploadResult;
      if (!parsed.id) throw new Error('Google Drive did not return a file ID.');
      return parsed;
    }

    throw new Error(`Google Drive upload failed (HTTP ${res.status}).`);
  }

  // Chunked resumable upload (5 MB chunks, multiple of 256 KB)
  let offset = 0;
  while (offset < total) {
    if (opts.signal.aborted) {
      throw new DOMException('Upload canceled', 'AbortError');
    }

    const end = Math.min(offset + opts.chunkSize, total) - 1;
    const chunk = opts.file.slice(offset, end + 1);
    const currentOffset = offset;

    const res = await sendChunk({
      sessionUri: opts.sessionUri,
      chunk,
      contentType,
      start: offset,
      end,
      total,
      useContentRange: true,
      signal: opts.signal,
      onChunkProgress: (chunkLoaded) => opts.onProgress(currentOffset + chunkLoaded, total),
    });

    if (res.status === 308) {
      // Advance strictly to Google's confirmed byte offset
      const match = res.rangeHeader?.match(/bytes=0-(\d+)/i);
      if (match) {
        offset = Number(match[1]) + 1;
      } else {
        offset = end + 1;
      }
      opts.onProgress(offset, total);
      continue;
    }

    if (res.status >= 200 && res.status < 300) {
      opts.onProgress(total, total);
      const parsed = JSON.parse(res.responseText) as GoogleDriveUploadResult;
      if (!parsed.id) throw new Error('Google Drive did not return a file ID.');
      return parsed;
    }

    throw new Error(`Google Drive upload failed (HTTP ${res.status}).`);
  }

  throw new Error('Upload ended before Google Drive confirmed completion.');
}
