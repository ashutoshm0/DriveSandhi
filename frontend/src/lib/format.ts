export const ACCOUNT_COLORS = [
  '#0E6F64', // jade
  '#2F6FB3', // cerulean
  '#C77A1C', // ochre
  '#6F5BA8', // iris
  '#B84F60', // rosewood
  '#3D7F4F', // moss
] as const;

export function getAccountColor(colorIndex: number): string {
  const safe = Math.abs(Math.floor(colorIndex)) % ACCOUNT_COLORS.length;
  return ACCOUNT_COLORS[safe];
}

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  if (bytes === null || bytes === undefined) return 'Unlimited';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const idx = Math.min(Math.floor(Math.log(Math.abs(bytes)) / Math.log(k)), units.length - 1);
  const value = bytes / Math.pow(k, idx);
  return `${idx === 0 ? Math.round(value) : value.toFixed(decimals)} ${units[idx]}`;
}

export function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function getFileKind(mimeType: string): 'image' | 'video' | 'audio' | 'pdf' | 'doc' | 'sheet' | 'slide' | 'archive' | 'text' | 'other' {
  const m = mimeType.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  if (m.includes('spreadsheet') || m.includes('excel') || m === 'text/csv') return 'sheet';
  if (m.includes('presentation') || m.includes('powerpoint')) return 'slide';
  if (m.includes('document') || m.includes('word')) return 'doc';
  if (m.includes('zip') || m.includes('tar') || m.includes('rar') || m.includes('gzip')) return 'archive';
  if (m.startsWith('text/') || m === 'application/json') return 'text';
  return 'other';
}

export function isPreviewableMime(mimeType: string): boolean {
  const m = mimeType.split(';')[0].trim().toLowerCase();
  if (m === 'image/svg+xml') return false;
  if (m.startsWith('image/') || m.startsWith('video/') || m.startsWith('audio/')) return true;
  if (
    m === 'application/pdf' ||
    m === 'text/plain' ||
    m === 'text/csv' ||
    m === 'application/json' ||
    m === 'application/vnd.google-apps.document' ||
    m === 'application/vnd.google-apps.spreadsheet' ||
    m === 'application/vnd.google-apps.presentation' ||
    m === 'application/vnd.google-apps.drawing'
  ) {
    return true;
  }
  return false;
}
