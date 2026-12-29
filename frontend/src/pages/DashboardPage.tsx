import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ChevronRight,
  Download,
  Eye,
  Folder,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  List,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { useUploads } from '../context/UploadContext';
import { useToast } from '../context/ToastContext';
import { formatBytes, formatRelativeDate, getAccountColor } from '../lib/format';
import type { BreadcrumbItem, FileItem, FolderItem, StorageSummary } from '../lib/types';
import { QuotaStrip } from '../components/QuotaStrip';
import { FileIcon } from '../components/FileIcon';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { ConfirmDeleteModal, MoveModal, NamePromptModal } from '../components/FileModals';

interface DashboardPageProps {
  summary: StorageSummary | null;
  searchQuery: string;
  currentFolderId: string | null;
  onFolderChange: (folderId: string | null) => void;
  onRefreshSummary: () => Promise<void>;
  onAddDrive: () => void;
  onOpenFilePicker: () => void;
  refreshSignal: number;
}

const PAGE_SIZE = 200;

interface Listing {
  view: string;
  folders: FolderItem[];
  files: FileItem[];
  breadcrumbs: BreadcrumbItem[];
  hasMore: boolean;
  failed: boolean;
}

const EMPTY_LISTING: Listing = {
  view: '',
  folders: [],
  files: [],
  breadcrumbs: [],
  hasMore: false,
  failed: false,
};

function collectDescendantIds(folders: FolderItem[], rootId: string): string[] {
  const excluded = [rootId];
  const queue = [rootId];
  while (queue.length > 0) {
    const parent = queue.shift()!;
    for (const f of folders) {
      if (f.parentId === parent && !excluded.includes(f.id)) {
        excluded.push(f.id);
        queue.push(f.id);
      }
    }
  }
  return excluded;
}

export function DashboardPage({
  summary,
  searchQuery,
  currentFolderId,
  onFolderChange,
  onRefreshSummary,
  onAddDrive,
  onOpenFilePicker,
  refreshSignal,
}: DashboardPageProps) {
  const { enqueueFiles, completionVersion } = useUploads();
  const { pushToast } = useToast();

  const [listing, setListing] = useState(EMPTY_LISTING);
  const { folders, files, breadcrumbs } = listing;
  const [allFolders, setAllFolders] = useState<FolderItem[]>([]);
  const [accountFilter, setAccountFilter] = useState('');
  const [sort, setSort] = useState<'modified' | 'name' | 'size'>('modified');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [loadingMore, setLoadingMore] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ kind: 'file' | 'folder'; item: FileItem | FolderItem } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{ kind: 'file' | 'folder'; item: FileItem | FolderItem } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'file' | 'folder'; item: FileItem | FolderItem } | null>(null);

  const params = {
    folderId: searchQuery ? null : currentFolderId,
    search: searchQuery || undefined,
    accountId: accountFilter || undefined,
    sort,
    order,
  };
  // Names what the user asked to see. Files loaded for anything else are never shown.
  const view = JSON.stringify(params);
  const loading = listing.view !== view;
  const currentRef = useRef({ params, view });
  currentRef.current = { params, view };
  const wantedRef = useRef({ view: '', limit: PAGE_SIZE });
  const latestRequestRef = useRef(0);

  // shortcut: "Load more" fetches the longer list again, switch to real pages if people scroll past thousands of files
  const loadFiles = useCallback(async (limit?: number) => {
    const { params, view } = currentRef.current;
    if (limit || wantedRef.current.view !== view) wantedRef.current = { view, limit: limit ?? PAGE_SIZE };
    latestRequestRef.current += 1;
    const request = latestRequestRef.current;
    const isLatest = () => request === latestRequestRef.current;
    try {
      const [result, folderTree] = await Promise.all([
        api.files.list({ ...params, limit: wantedRef.current.limit }),
        api.folders.list(),
      ]);
      if (!isLatest()) return;
      setListing({
        view,
        folders: result.folders,
        files: result.files,
        breadcrumbs: result.breadcrumbs,
        hasMore: result.hasMore,
        failed: false,
      });
      setAllFolders(folderTree.folders);
    } catch (err) {
      if (!isLatest()) return;
      setListing((prev) => (prev.view === view ? prev : { ...EMPTY_LISTING, view, failed: true }));
      pushToast(err instanceof Error ? err.message : 'Could not load files.', 'error');
    } finally {
      if (isLatest()) setLoadingMore(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, view, completionVersion, refreshSignal]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      enqueueFiles(e.dataTransfer.files, currentFolderId);
    }
  };

  const isEmpty = !loading && folders.length === 0 && files.length === 0;

  return (
    <div
      className="space-y-5"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
    >
      <QuotaStrip
        summary={summary}
        activeAccountFilter={accountFilter}
        onFilterAccount={setAccountFilter}
        onAddDrive={onAddDrive}
      />

      {/* Toolbar: breadcrumbs + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Folder path" className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            onClick={() => onFolderChange(null)}
            className={`rounded-lg px-2 py-1 font-semibold transition ${
              currentFolderId === null && !searchQuery
                ? 'text-[#16211f]'
                : 'text-[#5c6f6c] hover:bg-[#eef2f0] hover:text-[#16211f]'
            }`}
          >
            {searchQuery ? `Search: "${searchQuery}"` : 'My Files'}
          </button>
          {!searchQuery &&
            breadcrumbs.map((crumb) => (
              <div key={crumb.id} className="flex items-center gap-1">
                <ChevronRight className="h-4 w-4 text-[#93a39f]" />
                <button
                  type="button"
                  onClick={() => onFolderChange(crumb.id)}
                  className="max-w-[180px] truncate rounded-lg px-2 py-1 font-semibold text-[#16211f] transition hover:bg-[#eef2f0]"
                >
                  {crumb.name}
                </button>
              </div>
            ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Sort files"
            value={`${sort}:${order}`}
            onChange={(e) => {
              const [s, o] = e.target.value.split(':') as ['modified' | 'name' | 'size', 'asc' | 'desc'];
              setSort(s);
              setOrder(o);
            }}
            className="rounded-xl border border-[#dde4e1] bg-white px-3 py-2 text-xs font-medium text-[#3f504d] outline-none focus:border-[#0e6f64]"
          >
            <option value="modified:desc">Newest first</option>
            <option value="name:asc">Name (A–Z)</option>
            <option value="name:desc">Name (Z–A)</option>
            <option value="size:desc">Largest first</option>
            <option value="size:asc">Smallest first</option>
          </select>

          <div className="inline-flex rounded-xl border border-[#dde4e1] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              className={`rounded-lg p-1.5 transition ${
                viewMode === 'list' ? 'bg-[#eef2f0] text-[#16211f]' : 'text-[#5c6f6c] hover:text-[#16211f]'
              }`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`rounded-lg p-1.5 transition ${
                viewMode === 'grid' ? 'bg-[#eef2f0] text-[#16211f]' : 'text-[#5c6f6c] hover:text-[#16211f]'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowNewFolder(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#dde4e1] bg-white px-3 py-2 text-xs font-semibold text-[#16211f] transition hover:bg-[#eef2f0]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New folder
          </button>
        </div>
      </div>

      {/* Main drag-and-drop file surface */}
      <div
        className={`relative min-h-[340px] overflow-hidden rounded-2xl border transition ${
          dragOver
            ? 'border-2 border-dashed border-[#0e6f64] bg-[#eef7f6]'
            : 'border-[#dde4e1] bg-white'
        }`}
      >
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#eef7f6]/90">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0e6f64] text-white">
              <Upload className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-semibold text-[#0c564d]">
              Drop files to upload straight to Google Drive
            </p>
            <p className="mt-1 text-xs text-[#3f504d]">
              DriveSandhi will automatically pick the Drive with the most free space.
            </p>
          </div>
        )}

        {loading && (
          <div className="divide-y divide-[#eef2f0]">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="flex items-center justify-between px-5 py-4">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 animate-pulse rounded-lg bg-[#eef2f0]" />
                  <div className="h-4 w-48 animate-pulse rounded bg-[#eef2f0]" />
                </div>
                <div className="h-4 w-20 animate-pulse rounded bg-[#eef2f0]" />
              </div>
            ))}
          </div>
        )}

        {isEmpty && listing.failed && (
          <div className="flex min-h-[340px] flex-col items-center justify-center px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-[#16211f]">Could not load your files</h2>
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="mt-5 rounded-xl border border-[#dde4e1] bg-white px-4 py-2.5 text-sm font-semibold text-[#16211f] transition hover:bg-[#eef2f0]"
            >
              Try again
            </button>
          </div>
        )}

        {isEmpty && !listing.failed && (
          <div className="flex min-h-[340px] flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e6f3f1] text-[#0e6f64]">
              <Upload className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-[#16211f]">
              {searchQuery ? 'No matching files or folders' : 'This folder is empty'}
            </h2>
            <p className="mt-1 max-w-sm text-sm text-[#5c6f6c]">
              {searchQuery
                ? 'Try a different keyword or clear the Drive filter above.'
                : 'Drag and drop files here, or click Upload. Files go straight into your connected Google Drive.'}
            </p>
            {!searchQuery && (
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenFilePicker}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0e6f64] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a584f]"
                >
                  <Upload className="h-4 w-4" />
                  Upload files
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewFolder(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#dde4e1] bg-white px-4 py-2.5 text-sm font-semibold text-[#16211f] transition hover:bg-[#eef2f0]"
                >
                  <FolderPlus className="h-4 w-4" />
                  New folder
                </button>
              </div>
            )}
          </div>
        )}

        {!loading && !isEmpty && viewMode === 'list' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#eef2f0] text-xs font-medium text-[#5c6f6c]">
                  <th className="px-5 py-3 font-medium">Name</th>
                  <th className="px-3 py-3 font-medium">Drive</th>
                  <th className="px-3 py-3 font-medium">Size</th>
                  <th className="px-3 py-3 font-medium">Updated</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2f0]">
                {folders.map((folder) => (
                  <tr
                    key={`folder-${folder.id}`}
                    className="group transition hover:bg-[#f9fbfa]"
                  >
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => onFolderChange(folder.id)}
                        className="flex min-w-0 items-center gap-3 text-left font-medium text-[#16211f]"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#eef4f3] text-[#0e6f64]">
                          <Folder className="h-4 w-4 fill-current/15" />
                        </span>
                        <span className="truncate group-hover:text-[#0e6f64]">{folder.name}</span>
                      </button>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#5c6f6c]">Virtual folder</td>
                    <td className="px-3 py-3 text-xs text-[#5c6f6c]">—</td>
                    <td className="px-3 py-3 text-xs text-[#5c6f6c] tabular-nums">
                      {formatRelativeDate(folder.updatedAt)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setRenameTarget({ kind: 'folder', item: folder })}
                          title="Rename folder"
                          aria-label={`Rename ${folder.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMoveTarget({ kind: 'folder', item: folder })}
                          title="Move folder"
                          aria-label={`Move ${folder.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <FolderInput className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ kind: 'folder', item: folder })}
                          title="Delete folder"
                          aria-label={`Delete ${folder.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#fbecef] hover:text-[#b43e47]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {files.map((file) => (
                  <tr
                    key={`file-${file.id}`}
                    className="group transition hover:bg-[#f9fbfa]"
                  >
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        className="flex min-w-0 max-w-[340px] items-center gap-3 text-left font-medium text-[#16211f]"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f3f6f5]">
                          <FileIcon mimeType={file.mimeType} className="h-4 w-4" />
                        </span>
                        <span className="truncate group-hover:text-[#0e6f64]">{file.name}</span>
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <span className="inline-flex max-w-[180px] items-center gap-1.5 rounded-full bg-[#f3f6f5] px-2.5 py-1 text-xs font-medium text-[#3f504d]">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: getAccountColor(file.accountColorIndex) }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{file.accountEmail}</span>
                      </span>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#5c6f6c] tabular-nums">
                      {file.isGoogleWorkspace ? 'Google doc' : formatBytes(file.sizeBytes)}
                    </td>
                    <td className="px-3 py-3 text-xs text-[#5c6f6c] tabular-nums">
                      {formatRelativeDate(file.driveModifiedAt || file.updatedAt)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewFile(file)}
                          title="Preview"
                          aria-label={`Preview ${file.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <a
                          href={api.files.downloadUrl(file.id)}
                          title="Download"
                          aria-label={`Download ${file.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <Download className="h-4 w-4" />
                        </a>
                        <button
                          type="button"
                          onClick={() => setRenameTarget({ kind: 'file', item: file })}
                          title="Rename"
                          aria-label={`Rename ${file.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMoveTarget({ kind: 'file', item: file })}
                          title="Move"
                          aria-label={`Move ${file.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#eef2f0] hover:text-[#16211f]"
                        >
                          <FolderInput className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ kind: 'file', item: file })}
                          title="Delete"
                          aria-label={`Delete ${file.name}`}
                          className="rounded-lg p-1.5 text-[#5c6f6c] transition hover:bg-[#fbecef] hover:text-[#b43e47]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !isEmpty && viewMode === 'grid' && (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {folders.map((folder) => (
              <div
                key={`g-folder-${folder.id}`}
                className="flex flex-col justify-between rounded-xl border border-[#e3eae7] bg-[#f9fbfa] p-4 transition hover:border-[#c5d0cc]"
              >
                <button
                  type="button"
                  onClick={() => onFolderChange(folder.id)}
                  className="flex items-center gap-3 text-left"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e6f3f1] text-[#0e6f64]">
                    <Folder className="h-5 w-5" />
                  </span>
                  <span className="truncate text-sm font-semibold text-[#16211f]">{folder.name}</span>
                </button>
                <div className="mt-3 flex items-center justify-end gap-1 border-t border-[#eef2f0] pt-2">
                  <button
                    type="button"
                    onClick={() => setRenameTarget({ kind: 'folder', item: folder })}
                    aria-label={`Rename ${folder.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-white hover:text-[#16211f]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoveTarget({ kind: 'folder', item: folder })}
                    aria-label={`Move ${folder.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-white hover:text-[#16211f]"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ kind: 'folder', item: folder })}
                    aria-label={`Delete ${folder.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-[#fbecef] hover:text-[#b43e47]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}

            {files.map((file) => (
              <div
                key={`g-file-${file.id}`}
                className="flex flex-col justify-between rounded-xl border border-[#e3eae7] bg-white p-4 transition hover:border-[#c5d0cc]"
              >
                <button
                  type="button"
                  onClick={() => setPreviewFile(file)}
                  className="text-left"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#f3f6f5]">
                    <FileIcon mimeType={file.mimeType} className="h-6 w-6" />
                  </div>
                  <p className="mt-3 truncate text-sm font-semibold text-[#16211f]" title={file.name}>
                    {file.name}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-[#5c6f6c]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: getAccountColor(file.accountColorIndex) }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{file.accountEmail}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#5c6f6c] tabular-nums">
                    {file.isGoogleWorkspace ? 'Google doc' : formatBytes(file.sizeBytes)}
                  </p>
                </button>
                <div className="mt-3 flex items-center justify-end gap-1 border-t border-[#eef2f0] pt-2">
                  <a
                    href={api.files.downloadUrl(file.id)}
                    aria-label={`Download ${file.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-[#eef2f0] hover:text-[#16211f]"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setRenameTarget({ kind: 'file', item: file })}
                    aria-label={`Rename ${file.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-[#eef2f0] hover:text-[#16211f]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoveTarget({ kind: 'file', item: file })}
                    aria-label={`Move ${file.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-[#eef2f0] hover:text-[#16211f]"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ kind: 'file', item: file })}
                    aria-label={`Delete ${file.name}`}
                    className="rounded-lg p-1.5 text-[#5c6f6c] hover:bg-[#fbecef] hover:text-[#b43e47]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && listing.hasMore && (
          <div className="flex flex-col items-center gap-2 border-t border-[#eef2f0] px-5 py-4 text-xs text-[#5c6f6c]">
            <p>Showing the first {files.length} files. Use search to find a specific one.</p>
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => {
                setLoadingMore(true);
                void loadFiles(files.length + PAGE_SIZE);
              }}
              className="rounded-xl border border-[#dde4e1] bg-white px-4 py-2 font-semibold text-[#16211f] transition hover:bg-[#eef2f0] disabled:opacity-60"
            >
              {loadingMore ? 'Loading...' : 'Load more files'}
            </button>
          </div>
        )}
      </div>

      {/* Modals */}
      <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />

      {showNewFolder && (
        <NamePromptModal
          title="Create folder"
          label="Folder name"
          submitLabel="Create folder"
          onClose={() => setShowNewFolder(false)}
          onSubmit={async (name) => {
            await api.folders.create({ name, parentId: currentFolderId });
            pushToast(`Created folder "${name}"`, 'success');
            await Promise.all([loadFiles(), onRefreshSummary()]);
          }}
        />
      )}

      {renameTarget && (
        <NamePromptModal
          title={`Rename ${renameTarget.kind}`}
          label="New name"
          initialValue={renameTarget.item.name}
          submitLabel="Save name"
          onClose={() => setRenameTarget(null)}
          onSubmit={async (name) => {
            if (renameTarget.kind === 'folder') {
              await api.folders.update(renameTarget.item.id, { name });
            } else {
              await api.files.update(renameTarget.item.id, { name });
            }
            pushToast('Renamed successfully', 'success');
            await loadFiles();
          }}
        />
      )}

      {moveTarget && (
        <MoveModal
          itemName={moveTarget.item.name}
          currentFolderId={
            moveTarget.kind === 'folder'
              ? (moveTarget.item as FolderItem).parentId
              : (moveTarget.item as FileItem).folderId
          }
          folders={allFolders}
          excludedFolderIds={
            moveTarget.kind === 'folder'
              ? collectDescendantIds(allFolders, moveTarget.item.id)
              : []
          }
          onClose={() => setMoveTarget(null)}
          onMove={async (targetFolderId) => {
            if (moveTarget.kind === 'folder') {
              await api.folders.update(moveTarget.item.id, { parentId: targetFolderId });
            } else {
              await api.files.update(moveTarget.item.id, { folderId: targetFolderId });
            }
            pushToast('Moved successfully', 'success');
            await loadFiles();
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmDeleteModal
          title={`Delete ${deleteTarget.kind}?`}
          description={
            deleteTarget.kind === 'folder'
              ? `"${deleteTarget.item.name}" will be removed. Any files or subfolders inside will safely move up to the parent folder.`
              : `"${deleteTarget.item.name}" will be moved to Google Drive Trash and removed from your DriveSandhi dashboard.`
          }
          confirmLabel={deleteTarget.kind === 'folder' ? 'Delete folder' : 'Move to trash'}
          onClose={() => setDeleteTarget(null)}
          onConfirm={async () => {
            if (deleteTarget.kind === 'folder') {
              await api.folders.remove(deleteTarget.item.id);
              pushToast('Folder deleted', 'success');
            } else {
              await api.files.remove(deleteTarget.item.id);
              pushToast('File moved to Google Drive Trash', 'success');
            }
            await Promise.all([loadFiles(), onRefreshSummary()]);
          }}
        />
      )}
    </div>
  );
}
