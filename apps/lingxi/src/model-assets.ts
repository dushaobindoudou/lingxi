// Runtime resolver for cloud-synced model assets.
//
// The Rust backend (`model_sync.rs`) incrementally syncs models from
// https://lingxi.vyagent.com/models/ into `app_config_dir/{human-models,kitten-v2,kitten-coats}`
// and serves them over the `lingxi-models://localhost/<pack>/<rel>` custom Tauri protocol.
//
// Any file that has been verified and synced locally is resolved to `lingxi-models://localhost/...`
// (zero network latency, supports hot updates & slim installers). Any file not yet synced falls
// back cleanly to its bundled relative path (`/human-models/...` or `/kitten-coats/...`).
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface PackSyncStatus {
  available: boolean;
  syncedFiles: number;
  totalFiles: number;
  downloadedFiles: number;
  localFiles: string[];
  version?: string | null;
  error?: string | null;
}

export interface ModelSyncStatus {
  state: 'idle' | 'syncing' | 'ready' | 'error' | 'disabled';
  baseUrl: string;
  lastSyncAt?: number | null;
  syncedFiles: number;
  totalFiles: number;
  downloadedFiles: number;
  packs: Record<string, PackSyncStatus>;
  error?: string | null;
}

export interface ModelSyncUpdate {
  status: ModelSyncStatus;
  addedPaths: string[];
}

type SyncListener = (update: ModelSyncUpdate) => void;

const syncedPaths = new Set<string>();
const listeners = new Set<SyncListener>();
let latestStatus: ModelSyncStatus | null = null;
let initPromise: Promise<ModelSyncStatus | null> | null = null;
let listening = false;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function normalizeAssetPath(raw: string): string {
  return raw.replace(/^\/+/, '');
}

function applyStatus(status: ModelSyncStatus | null | undefined): string[] {
  if (!status) return [];
  latestStatus = status;
  const next = new Set<string>();
  for (const [pack, info] of Object.entries(status.packs ?? {})) {
    for (const rel of info.localFiles ?? []) {
      next.add(`${pack}/${rel}`);
    }
  }
  const addedPaths: string[] = [];
  for (const path of next) {
    if (!syncedPaths.has(path)) addedPaths.push(path);
  }
  syncedPaths.clear();
  for (const path of next) syncedPaths.add(path);
  return addedPaths;
}

function notify(status: ModelSyncStatus, addedPaths: string[]): void {
  const payload: ModelSyncUpdate = { status, addedPaths };
  for (const cb of listeners) {
    try {
      cb(payload);
    } catch (error) {
      console.warn('[lingxi-model-assets] listener error', error);
    }
  }
}

/**
 * Load the list of already-synced local model files from Rust and subscribe to live
 * `models-synced` updates. Safe to call multiple times; no-op outside Tauri.
 */
export function initModelAssets(): Promise<ModelSyncStatus | null> {
  if (!isTauriRuntime()) return Promise.resolve(null);
  if (!listening) {
    listening = true;
    void listen<ModelSyncStatus>('models-synced', (event) => {
      const addedPaths = applyStatus(event.payload);
      if (event.payload) notify(event.payload, addedPaths);
    }).catch(() => {
      listening = false;
    });
  }
  if (!initPromise) {
    initPromise = invoke<ModelSyncStatus>('get_model_sync_status')
      .then((status) => {
        const addedPaths = applyStatus(status);
        if (status && addedPaths.length > 0) notify(status, addedPaths);
        return status;
      })
      .catch(() => null);
  }
  return initPromise;
}

/**
 * Trigger an on-demand background sync check against https://lingxi.vyagent.com/models/.
 */
export function triggerModelSyncNow(): Promise<ModelSyncStatus | null> {
  if (!isTauriRuntime()) return Promise.resolve(null);
  return invoke<ModelSyncStatus>('sync_models_now').catch(() => null);
}

export function getModelSyncStatus(): ModelSyncStatus | null {
  return latestStatus;
}

export function hasSyncedModelAsset(path: string): boolean {
  return syncedPaths.has(normalizeAssetPath(path));
}

/**
 * Resolve a model asset path (e.g. `/human-models/keqing.glb`) to the locally synced
 * `lingxi-models://localhost/...` URI when available, otherwise keep the bundled path.
 */
export function resolveModelAssetUrl(path: string): string {
  const normalized = normalizeAssetPath(path);
  if (syncedPaths.has(normalized)) {
    const encoded = normalized.split('/').map(encodeURIComponent).join('/');
    return `lingxi-models://localhost/${encoded}`;
  }
  return path;
}

export function onModelsSynced(listener: SyncListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
