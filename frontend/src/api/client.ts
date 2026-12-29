import type {
  AdminSettings,
  ConnectedAccount,
  FileItem,
  FileListResponse,
  FolderItem,
  PublicAuthConfig,
  StorageSummary,
  SyncSummary,
  User,
} from '../lib/types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let refreshPromise: Promise<boolean> | null = null;

async function attemptSessionRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = refreshInTurn()
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

const RENEWED_AT_KEY = 'ds_renewed_at';
const RENEW_AFTER_MS = 10 * 60 * 1000; // Access expires after 15 minutes

async function postRefresh(): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    keepalive: true, // Finish even if the page closes, or the new token would be lost
  });
  if (res.ok) localStorage.setItem(RENEWED_AT_KEY, String(Date.now()));
  return res.ok;
}

// One tab at a time, because each renewal replaces the token the other tabs would send.
// Browsers offer locks on https and localhost only.
async function refreshInTurn(): Promise<boolean> {
  if (!navigator.locks) return postRefresh();
  return await navigator.locks.request('ds-refresh', postRefresh);
}

/** Shared by all tabs through localStorage, so only one of them renews */
export function renewSessionIfDue(): void {
  if (Date.now() - Number(localStorage.getItem(RENEWED_AT_KEY)) >= RENEW_AFTER_MS) {
    void attemptSessionRefresh();
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  allowRetry = true
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (
    response.status === 401 &&
    allowRetry &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/register') &&
    !path.startsWith('/api/auth/refresh')
  ) {
    const refreshed = await attemptSessionRefresh();
    if (refreshed) {
      return apiRequest<T>(path, options, false);
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code = 'API_ERROR';
    try {
      const payload = (await response.json()) as { error?: string; code?: string };
      if (payload.error) message = payload.error;
      if (payload.code) code = payload.code;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(response.status, message, code);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function getApiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export const api = {
  auth: {
    config: () => apiRequest<PublicAuthConfig>('/api/auth/config', {}, false),
    me: () => apiRequest<{ user: User }>('/api/auth/me'),
    submitSetupCode: (code: string) =>
      apiRequest<{ ok: boolean }>('/api/auth/setup-code', { method: 'POST', body: JSON.stringify({ code }) }, false),
    register: (body: { name: string; email: string; password: string; recaptchaToken?: string }) =>
      apiRequest<{ user: User }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
    login: (body: { email: string; password: string; recaptchaToken?: string }) =>
      apiRequest<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
    logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, false),
    googleLoginUrl: () => getApiUrl('/api/auth/google'),
    googleConnectUrl: () => apiRequest<{ url: string }>('/api/auth/google/connect'),
  },
  settings: {
    get: () => apiRequest<AdminSettings>('/api/settings'),
    save: (body: {
      googleClientId?: string;
      googleClientSecret?: string;
      googleRedirectUri?: string;
      clearGoogleOAuth?: boolean;
      recaptchaEnabled?: boolean;
      recaptchaSiteKey?: string;
      recaptchaSecretKey?: string;
    }) => apiRequest<AdminSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(body) }),
  },
  storage: {
    summary: () => apiRequest<StorageSummary>('/api/storage/summary'),
    refreshAccountQuota: (id: string) =>
      apiRequest<{ account: ConnectedAccount }>(`/api/storage/accounts/${id}/refresh-quota`, {
        method: 'POST',
      }),
    disconnectAccount: (id: string) =>
      apiRequest<{ ok: boolean }>(`/api/storage/accounts/${id}`, { method: 'DELETE' }),
    sync: (accountId?: string) =>
      apiRequest<{ sync: SyncSummary; summary: StorageSummary }>('/api/storage/sync', {
        method: 'POST',
        body: JSON.stringify(accountId ? { accountId } : {}),
      }),
  },
  folders: {
    list: () => apiRequest<{ folders: FolderItem[] }>('/api/folders'),
    create: (body: { name: string; parentId?: string | null }) =>
      apiRequest<{ folder: FolderItem }>('/api/folders', { method: 'POST', body: JSON.stringify(body) }),
    update: (id: string, body: { name?: string; parentId?: string | null }) =>
      apiRequest<{ folder: FolderItem }>(`/api/folders/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    remove: (id: string) => apiRequest<{ ok: boolean }>(`/api/folders/${id}`, { method: 'DELETE' }),
  },
  files: {
    list: (params: { folderId?: string | null; search?: string; accountId?: string; sort?: string; order?: string }) => {
      const qs = new URLSearchParams();
      if (params.folderId) qs.set('folderId', params.folderId);
      if (params.search) qs.set('search', params.search);
      if (params.accountId) qs.set('accountId', params.accountId);
      if (params.sort) qs.set('sort', params.sort);
      if (params.order) qs.set('order', params.order);
      return apiRequest<FileListResponse>(`/api/files?${qs.toString()}`);
    },
    update: (id: string, body: { name?: string; folderId?: string | null }) =>
      apiRequest<{ file: FileItem }>(`/api/files/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    remove: (id: string, permanent = false) =>
      apiRequest<{ ok: boolean }>(`/api/files/${id}${permanent ? '?permanent=true' : ''}`, {
        method: 'DELETE',
      }),
    previewUrl: (id: string) => getApiUrl(`/api/files/${id}/preview`),
    downloadUrl: (id: string) => getApiUrl(`/api/files/${id}/download`),
  },
  uploads: {
    init: (body: { fileName: string; mimeType: string; sizeBytes: number; folderId?: string | null }) =>
      apiRequest<{
        uploadId: string;
        sessionUri: string;
        chunkSize: number;
        account: { id: string; email: string; displayName: string; colorIndex: number };
      }>('/api/uploads/init', { method: 'POST', body: JSON.stringify(body) }),
    complete: (uploadId: string, driveFileId: string) =>
      apiRequest<{ file: FileItem }>(`/api/uploads/${uploadId}/complete`, {
        method: 'POST',
        body: JSON.stringify({ driveFileId }),
      }),
    cancel: (uploadId: string) =>
      apiRequest<{ ok: boolean }>(`/api/uploads/${uploadId}/cancel`, { method: 'POST' }),
  },
};
