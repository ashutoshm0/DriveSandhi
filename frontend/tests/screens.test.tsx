// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiError, api } from '../src/api/client';
import { uploadFileDirectToGoogleDrive } from '../src/api/directUpload';
import { ConfirmDeleteModal } from '../src/components/FileModals';
import { AuthProvider } from '../src/context/AuthContext';
import { ToastProvider } from '../src/context/ToastContext';

vi.mock('../src/api/directUpload', async (original) => ({
  ...(await original<typeof import('../src/api/directUpload')>()),
  uploadFileDirectToGoogleDrive: vi.fn(),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const DATE = '2026-01-01T00:00:00.000Z';
const user = (name: string) => ({
  id: name, name, email: `${name}@example.com`, avatarUrl: null, role: 'USER' as const, hasPassword: true, createdAt: DATE,
});
const folder = (name: string) => ({ id: name, name, parentId: null, createdAt: DATE, updatedAt: DATE });
const file = (name: string) => ({
  id: name, name, mimeType: 'text/plain', sizeBytes: 1, folderId: null, accountId: 'a', accountEmail: 'a@example.com',
  accountName: 'A', accountColorIndex: 0, driveFileId: name, webViewLink: null, thumbnailLink: null, driveModifiedAt: DATE,
  isGoogleWorkspace: false, createdAt: DATE, updatedAt: DATE,
});
const listing = (folders: string[], files: string[], hasMore = false) => ({
  folderId: null, breadcrumbs: [], folders: folders.map(folder), files: files.map(file), hasMore,
});

let root: Root;
const text = () => document.body.textContent ?? '';
const goToTop = async () => {
  await act(async () => document.querySelector<HTMLElement>('nav[aria-label="Folder path"] button')!.click());
  await settle();
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const button = (name: string) => {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name
  );
  if (!found) throw new Error(`No button "${name}" in: ${text()}`);
  return found;
};
const click = async (name: string) => {
  await act(async () => button(name).click());
  await settle();
};
const render = async (screen: ReactNode) => {
  await act(async () => root.render(<ToastProvider>{screen}</ToastProvider>));
  await settle();
};
const openApp = () => render(<AuthProvider><App /></AuthProvider>);
const chooseFiles = async (...names: string[]) => {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: names.map((name) => new File(['x'], name)) });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
};

let signedIn: string | null;
let list: ReturnType<typeof vi.spyOn<typeof api.files, 'list'>>;

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  localStorage.setItem('ds_renewed_at', String(Date.now()));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  signedIn = 'anna';
  vi.spyOn(api.auth, 'config').mockResolvedValue({
    googleConfigured: true, recaptchaEnabled: false, recaptchaSiteKey: '', driveFolderName: 'DriveSandhi',
    setupRequired: false, setupCodeRequired: false,
  });
  vi.spyOn(api.auth, 'me').mockImplementation(async () => {
    if (!signedIn) throw new ApiError(401, 'Please sign in.');
    return { user: user(signedIn) };
  });
  vi.spyOn(api.auth, 'logout').mockResolvedValue({ ok: true });
  vi.spyOn(api.auth, 'login').mockImplementation(async ({ email }) => ({ user: user(email.split('@')[0]) }));
  vi.spyOn(api.storage, 'summary').mockRejectedValue(new Error('not needed here'));
  vi.spyOn(api.folders, 'list').mockResolvedValue({ folders: [] });
  vi.spyOn(api.uploads, 'cancel').mockResolvedValue({ ok: true });
  list = vi.spyOn(api.files, 'list').mockResolvedValue(listing(['Slow'], ['root.txt']));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

describe('file list', () => {
  it('ignores a late reply for a folder the user already left', async () => {
    await openApp();
    let answerSlowly!: (value: ReturnType<typeof listing>) => void;
    list.mockImplementation(({ folderId }) =>
      folderId === 'Slow'
        ? new Promise((resolve) => (answerSlowly = resolve))
        : Promise.resolve(listing(['Slow'], ['root.txt']))
    );
    await click('Slow');
    expect(text()).not.toContain('root.txt');
    await goToTop();
    await act(async () => answerSlowly(listing([], ['inside-slow.txt'])));
    await settle();
    expect(text()).toContain('root.txt');
    expect(text()).not.toContain('inside-slow.txt');
  });

  it('refreshes the folder on screen when a delete finishes after leaving the other one', async () => {
    list.mockImplementation(async ({ folderId }) => (folderId ? listing([], ['inside.txt']) : listing(['Slow'], ['root.txt'])));
    let finishDelete!: (value: { ok: boolean }) => void;
    vi.spyOn(api.files, 'remove').mockReturnValue(new Promise((resolve) => (finishDelete = resolve)));
    await openApp();
    await click('Delete root.txt');
    await click('Move to trash');
    await click('Close dialog');
    await click('Slow');
    await act(async () => finishDelete({ ok: true }));
    await settle();
    expect(text()).toContain('inside.txt');
    expect(text()).not.toContain('root.txt');
  });

  it('does not show old files when a folder fails to load, and can try again', async () => {
    await openApp();
    list.mockRejectedValueOnce(new Error('offline'));
    await click('Slow');
    expect(text()).toContain('Could not load your files');
    expect(text()).not.toContain('root.txt');
    list.mockResolvedValue(listing([], ['inside-slow.txt']));
    await click('Try again');
    expect(text()).toContain('inside-slow.txt');
  });

  it('loads more files on request and keeps them through a refresh', async () => {
    const names = Array.from({ length: 205 }, (_, i) => `file${i}.txt`);
    list.mockImplementation(async ({ limit = 0 }) => listing([], names.slice(0, limit), names.length > limit));
    vi.spyOn(api.storage, 'sync').mockResolvedValue({
      sync: { accountsSynced: 0, filesAdded: 0, filesUpdated: 0, filesRemoved: 0, foldersAdded: 0, results: [] },
      summary: null as never,
    });
    const rows = () => document.querySelectorAll('tbody tr').length;
    await openApp();
    expect(rows()).toBe(200);
    await click('Load more files');
    expect(rows()).toBe(205);
    expect(text()).not.toContain('Load more files');
    await click('Sync');
    expect(rows()).toBe(205);
  }, 20_000);
});

describe('sharing a computer', () => {
  const signInAs = async (name: string) => {
    for (const [id, value] of [['auth-email', `${name}@example.com`], ['auth-password', 'secret-password']]) {
      const input = document.getElementById(id) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      await act(async () => void input.dispatchEvent(new Event('input', { bubbles: true })));
    }
    await click('Sign in');
  };

  it('leaves nothing of the last user for the next one', async () => {
    let uploads = 0;
    const init = vi.spyOn(api.uploads, 'init').mockImplementation(async () => {
      uploads += 1;
      return { uploadId: `u${uploads}`, sessionUri: 'x', chunkSize: 1, account: { id: 'a', email: 'a', displayName: 'a', colorIndex: 0 } };
    });
    const signals: AbortSignal[] = [];
    vi.mocked(uploadFileDirectToGoogleDrive).mockImplementation(({ signal }) => {
      signals.push(signal);
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('Upload canceled', 'AbortError')))
      );
    });
    await openApp();
    await click('Slow');
    await chooseFiles('1.txt', '2.txt', '3.txt', 'waiting.txt');
    expect(text()).toContain('waiting.txt');

    await click('Sign out');
    expect(signals.map((s) => s.aborted)).toEqual([true, true, true]);
    expect(vi.mocked(api.uploads.cancel).mock.calls.flat().sort()).toEqual(['u1', 'u2', 'u3']);
    await signInAs('ben');
    expect(text()).toContain('ben@example.com');
    expect(text()).not.toContain('waiting.txt');
    expect(init).toHaveBeenCalledTimes(3);
    expect(list.mock.lastCall![0].folderId).toBeNull();
  });
});

describe('errors', () => {
  it('shows why something could not be deleted', async () => {
    const onClose = vi.fn();
    await render(
      <ConfirmDeleteModal title="Delete file?" description="Sure?" confirmLabel="Move to trash" onClose={onClose}
        onConfirm={() => Promise.reject(new Error('Google Drive did not allow this.'))} />
    );
    await click('Move to trash');
    expect(document.querySelector('[role=alert]')?.textContent).toBe('Google Drive did not allow this.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['anna', 'a signed-in user'],
    [null, 'someone signing in'],
  ])('shows a Google error once to %s (%s)', async (name) => {
    signedIn = name;
    window.history.replaceState({}, '', '/?authError=Google%20said%20no');
    await openApp();
    expect(text().split('Google said no')).toHaveLength(2);
    expect(window.location.search).toBe('');
  });
});
