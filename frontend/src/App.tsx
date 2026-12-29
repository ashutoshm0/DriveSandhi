import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FolderOpen,
  HardDrive,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import { api } from './api/client';
import { useAuth } from './context/AuthContext';
import { UploadProvider, useUploads } from './context/UploadContext';
import { useToast } from './context/ToastContext';
import { formatBytes, getAccountColor } from './lib/format';
import type { StorageSummary } from './lib/types';
import { BrandLogo } from './components/BrandLogo';
import { UploadPanel } from './components/UploadPanel';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupCodePage } from './pages/SetupCodePage';

type RouteView = 'files' | 'accounts' | 'settings' | 'setup';

function readInitialRoute(): RouteView {
  const path = window.location.pathname;
  if (path.startsWith('/accounts')) return 'accounts';
  if (path.startsWith('/settings')) return 'settings';
  if (path.startsWith('/setup')) return 'setup';
  return 'files';
}

export function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8f7]">
        <div className="flex flex-col items-center gap-3">
          <BrandLogo />
          <p className="text-xs text-[#5c6f6c]">Opening your storage...</p>
        </div>
      </div>
    );
  }

  // The key starts everything fresh for each user, so nothing carries over to the next person on this computer
  return (
    <UploadProvider key={user?.id}>
      <Workspace />
    </UploadProvider>
  );
}

function Workspace() {
  const { user, authConfig, logout } = useAuth();
  const { enqueueFiles, cancelAll, completionVersion } = useUploads();
  const { pushToast } = useToast();

  const [route, setRoute] = useState<RouteView>(readInitialRoute);
  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authError] = useState(() => new URLSearchParams(window.location.search).get('authError'));

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const navigate = useCallback((next: RouteView) => {
    setRoute(next);
    setMobileMenuOpen(false);
    const targetPath =
      next === 'accounts'
        ? '/accounts'
        : next === 'settings'
          ? '/settings'
          : next === 'setup'
            ? '/setup'
            : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(readInitialRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    if (params.has('authError')) {
      // AuthPage shows this when signed out; signed-in users (failed Drive connect) need a toast
      if (user && authError) pushToast(authError, 'error');
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (connected === '1') {
      pushToast('Google Drive connected successfully.', 'success');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [authError, pushToast, user]);

  // Debounce search
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const refreshSummary = useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.storage.summary();
      setSummary(data);
    } catch {
      // Keep previous summary
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshSummary();
    } else {
      setSummary(null);
    }
  }, [user, refreshSummary, completionVersion]);

  const handleAddDrive = useCallback(async () => {
    try {
      const { url } = await api.auth.googleConnectUrl();
      window.location.href = url;
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not start Google Drive connection.', 'error');
      if (user?.role === 'ADMIN') navigate('settings');
    }
  }, [navigate, pushToast, user?.role]);

  const handleSyncAll = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.storage.sync();
      setSummary(res.summary);
      setRefreshSignal((v) => v + 1);
      if (res.sync.results.length === 0) {
        pushToast('Connect a Google Drive account first to sync.', 'info');
      } else {
        const failed = res.sync.results.filter((r) => r.status === 'error').length;
        const base = `Synced ${res.sync.accountsSynced} Drive${res.sync.accountsSynced === 1 ? '' : 's'}: +${res.sync.filesAdded} added, ${res.sync.filesUpdated} updated, -${res.sync.filesRemoved} removed.`;
        pushToast(failed > 0 ? `${base} (${failed} need attention)` : base, failed > 0 ? 'info' : 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sync failed.', 'error');
    } finally {
      setSyncing(false);
    }
  }, [pushToast, syncing]);

  if (!user) {
    if (authConfig?.setupCodeRequired) return <SetupCodePage />;
    if (route === 'setup') {
      return (
        <div className="min-h-screen bg-[#f6f8f7]">
          <SettingsPage isFirstRunSetup onBack={() => navigate('files')} />
        </div>
      );
    }
    return <AuthPage authError={authError} onOpenSetup={() => navigate('setup')} />;
  }

  const totalCapacity = summary?.totalLimit ?? Math.max(summary?.totalUsed ?? 0, 1);

  const navItems: Array<{ id: RouteView; label: string; icon: typeof FolderOpen; visible: boolean }> = [
    { id: 'files', label: 'My Files', icon: FolderOpen, visible: true },
    { id: 'accounts', label: 'Connected Drives', icon: HardDrive, visible: true },
    { id: 'settings', label: 'Settings', icon: Settings2, visible: user.role === 'ADMIN' },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <div className="flex items-center justify-between px-1">
          <button type="button" onClick={() => navigate('files')} className="text-left">
            <BrandLogo />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="rounded-lg p-1 text-[#5c6f6c] lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(14,111,100,0.22)] transition hover:bg-[#0a584f]"
        >
          <Upload className="h-4 w-4" />
          Upload files
        </button>

        <nav className="mt-5 space-y-1" aria-label="Main navigation">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'bg-[#e6f3f1] text-[#0c564d]'
                      : 'text-[#3f504d] hover:bg-[#eef2f0] hover:text-[#16211f]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                  {item.id === 'accounts' && summary && (
                    <span className="ml-auto tabular-nums rounded-full bg-white/80 px-2 py-0.5 text-xs font-semibold text-[#3f504d]">
                      {summary.accountCount}
                    </span>
                  )}
                </button>
              );
            })}
        </nav>
      </div>

      {/* Compact storage gauge at rail bottom */}
      <div className="space-y-3 border-t border-[#e3eae7] pt-4">
        <div className="rounded-xl bg-[#f6f8f7] p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#16211f]">Combined storage</span>
            <span className="tabular-nums text-[#5c6f6c]">
              {summary?.hasUnlimitedAccount
                ? 'Unlimited'
                : formatBytes(summary?.totalLimit ?? 0, 0)}
            </span>
          </div>
          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#dde4e1]">
            {summary?.accounts.map((acc) => {
              const share = totalCapacity > 0 ? (acc.storageUsed / totalCapacity) * 100 : 0;
              if (share <= 0) return null;
              return (
                <div
                  key={acc.id}
                  style={{
                    width: `${Math.max(share, 1.5)}%`,
                    backgroundColor: getAccountColor(acc.colorIndex),
                  }}
                  className="h-full border-r border-white last:border-r-0"
                />
              );
            })}
          </div>
          <p className="tabular-nums mt-1.5 text-[11px] text-[#5c6f6c]">
            {formatBytes(summary?.totalUsed ?? 0)} used
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#16211f]">{user.name}</p>
            <p className="truncate text-[11px] text-[#5c6f6c]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelAll(); // While still signed in, so the server can release the reserved space
              void logout();
            }}
            title="Sign out"
            aria-label="Sign out"
            className="shrink-0 rounded-lg p-2 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f6f8f7]">
      {/* Hidden global file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            enqueueFiles(e.target.files, currentFolderId);
            e.target.value = '';
            if (route !== 'files') navigate('files');
          }
        }}
      />

      {/* Desktop navigation rail */}
      <aside className="hidden w-64 shrink-0 border-r border-[#dde4e1] bg-white lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#16211f]/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="h-full w-64 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#dde4e1] bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="rounded-lg p-2 text-[#3f504d] hover:bg-[#eef2f0] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#738581]" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (route !== 'files') navigate('files');
                }}
                placeholder="Search files across all Drives..."
                className="w-full rounded-xl border border-[#dde4e1] bg-[#f6f8f7] py-2 pl-9 pr-3 text-sm text-[#16211f] outline-none transition placeholder:text-[#738581] focus:border-[#0e6f64] focus:bg-white"
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncAll()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#dde4e1] bg-white px-3.5 py-2 text-xs font-semibold text-[#16211f] transition hover:bg-[#eef2f0] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin text-[#0e6f64]' : ''}`} />
              <span>{syncing ? 'Syncing...' : 'Sync'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAddDrive()}
              className="hidden items-center gap-1.5 rounded-xl bg-[#16211f] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#2a3b38] sm:inline-flex"
            >
              <HardDrive className="h-3.5 w-3.5" />
              Add Drive
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {route === 'files' && (
            <DashboardPage
              summary={summary}
              searchQuery={searchQuery}
              currentFolderId={currentFolderId}
              onFolderChange={setCurrentFolderId}
              onRefreshSummary={refreshSummary}
              onAddDrive={() => void handleAddDrive()}
              onOpenFilePicker={() => fileInputRef.current?.click()}
              refreshSignal={refreshSignal}
            />
          )}

          {route === 'accounts' && (
            <AccountsPage
              summary={summary}
              driveFolderName={authConfig?.driveFolderName ?? 'DriveSandhi'}
              onAddDrive={() => void handleAddDrive()}
              onRefreshSummary={refreshSummary}
            />
          )}

          {route === 'settings' && user.role === 'ADMIN' && <SettingsPage />}
        </main>
      </div>

      <UploadPanel />
    </div>
  );
}

export default App;
