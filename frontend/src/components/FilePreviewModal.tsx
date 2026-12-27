import { useEffect, useState } from 'react';
import { Download, ExternalLink, X } from 'lucide-react';
import { api } from '../api/client';
import { formatBytes, getAccountColor, isPreviewableMime } from '../lib/format';
import type { FileItem } from '../lib/types';

interface FilePreviewModalProps {
  file: FileItem | null;
  onClose: () => void;
}

export function FilePreviewModal({ file, onClose }: FilePreviewModalProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, onClose]);

  useEffect(() => {
    setTextContent(null);
    setTextError(null);
    if (!file) return;

    const mime = file.mimeType.split(';')[0].trim().toLowerCase();
    const isText = mime === 'text/plain' || mime === 'text/csv' || mime === 'application/json';
    if (!isText) return;

    let active = true;
    fetch(api.files.previewUrl(file.id), { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load text preview.');
        const body = await res.text();
        if (active) setTextContent(body.slice(0, 120_000));
      })
      .catch((err) => {
        if (active) setTextError(err instanceof Error ? err.message : 'Preview unavailable.');
      });

    return () => {
      active = false;
    };
  }, [file]);

  if (!file) return null;

  const mime = file.mimeType.split(';')[0].trim().toLowerCase();
  const previewUrl = api.files.previewUrl(file.id);
  const downloadUrl = api.files.downloadUrl(file.id);
  const canPreview = isPreviewableMime(file.mimeType);
  const isImage = mime.startsWith('image/') && mime !== 'image/svg+xml';
  const isVideo = mime.startsWith('video/');
  const isAudio = mime.startsWith('audio/');
  const isPdfOrWorkspace =
    mime === 'application/pdf' ||
    mime === 'application/vnd.google-apps.document' ||
    mime === 'application/vnd.google-apps.spreadsheet' ||
    mime === 'application/vnd.google-apps.presentation';
  const isDrawing = mime === 'application/vnd.google-apps.drawing';
  const isText = mime === 'text/plain' || mime === 'text/csv' || mime === 'application/json';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211f]/70 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#dde4e1] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[#16211f]">{file.name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#5c6f6c]">
              <span className="tabular-nums">{file.isGoogleWorkspace ? 'Google file' : formatBytes(file.sizeBytes)}</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: getAccountColor(file.accountColorIndex) }}
                  aria-hidden="true"
                />
                {file.accountEmail}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {file.webViewLink && (
              <a
                href={file.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden items-center gap-1.5 rounded-lg border border-[#dde4e1] px-3 py-1.5 text-xs font-semibold text-[#3f504d] transition hover:bg-[#eef2f0] sm:inline-flex"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in Drive
              </a>
            )}
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0e6f64] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0a584f]"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex min-h-[320px] flex-1 items-center justify-center overflow-auto bg-[#f6f8f7] p-4">
          {!canPreview && (
            <div className="max-w-sm rounded-xl border border-[#dde4e1] bg-white p-6 text-center">
              <p className="text-sm font-semibold text-[#16211f]">No inline preview for this file type</p>
              <p className="mt-1 text-sm text-[#5c6f6c]">
                Download it directly or open it in Google Drive to view.
              </p>
              <a
                href={downloadUrl}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0a584f]"
              >
                <Download className="h-4 w-4" />
                Download file
              </a>
            </div>
          )}

          {(isImage || isDrawing) && (
            <img
              src={previewUrl}
              alt={file.name}
              className="max-h-[72vh] max-w-full rounded-lg object-contain shadow-sm"
            />
          )}

          {isVideo && (
            <video
              src={previewUrl}
              controls
              className="max-h-[72vh] max-w-full rounded-lg bg-black shadow-sm"
            />
          )}

          {isAudio && (
            <div className="w-full max-w-md rounded-xl border border-[#dde4e1] bg-white p-6">
              <p className="mb-3 truncate text-sm font-medium text-[#16211f]">{file.name}</p>
              <audio src={previewUrl} controls className="w-full" />
            </div>
          )}

          {isPdfOrWorkspace && (
            <iframe
              src={previewUrl}
              title={file.name}
              className="h-[72vh] w-full rounded-lg border border-[#dde4e1] bg-white"
            />
          )}

          {isText && (
            <div className="h-[68vh] w-full overflow-auto rounded-lg border border-[#dde4e1] bg-white p-4">
              {textError ? (
                <p className="text-sm text-[#a13039]">{textError}</p>
              ) : textContent === null ? (
                <p className="text-sm text-[#5c6f6c]">Loading preview...</p>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[#16211f]">
                  {textContent}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
