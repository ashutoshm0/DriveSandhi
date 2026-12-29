export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: 'USER' | 'ADMIN';
  hasPassword: boolean;
  createdAt: string;
}

export interface PublicAuthConfig {
  googleConfigured: boolean;
  recaptchaEnabled: boolean;
  recaptchaSiteKey: string;
  driveFolderName: string;
  setupRequired: boolean;
  setupCodeRequired: boolean;
}

export interface AdminSettings {
  googleConfigured: boolean;
  googleSource: 'database' | 'env' | 'none';
  googleClientIdPreview: string;
  googleRedirectUri: string;
  recaptchaEnabled: boolean;
  recaptchaSource: 'database' | 'env' | 'none';
  recaptchaSiteKey: string;
  recaptchaSecretSet: boolean;
  driveFolderName: string;
}

export interface ConnectedAccount {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  storageLimit: number | null;
  storageUsed: number;
  storageFree: number | null;
  isUnlimited: boolean;
  driveFolderId: string | null;
  quotaSyncedAt: string | null;
  lastSyncedAt: string | null;
  syncStatus: 'ACTIVE' | 'NEEDS_RECONNECT' | 'ERROR';
  syncError: string | null;
  colorIndex: number;
  fileCount: number;
}

export interface StorageSummary {
  totalLimit: number | null;
  totalUsed: number;
  totalFree: number | null;
  hasUnlimitedAccount: boolean;
  accountCount: number;
  activeAccountCount: number;
  fileCount: number;
  folderCount: number;
  accounts: ConnectedAccount[];
}

export interface FolderItem {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  folderId: string | null;
  accountId: string;
  accountEmail: string;
  accountName: string;
  accountColorIndex: number;
  driveFileId: string;
  webViewLink: string | null;
  thumbnailLink: string | null;
  driveModifiedAt: string | null;
  isGoogleWorkspace: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BreadcrumbItem {
  id: string;
  name: string;
}

export interface FileListResponse {
  folderId: string | null;
  breadcrumbs: BreadcrumbItem[];
  folders: FolderItem[];
  files: FileItem[];
  hasMore: boolean;
}

export interface SyncSummary {
  accountsSynced: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  foldersAdded: number;
  results: Array<{
    accountId: string;
    email: string;
    status: 'ok' | 'error';
    filesAdded: number;
    filesUpdated: number;
    filesRemoved: number;
    foldersAdded: number;
    error?: string;
  }>;
}
