import type { Song } from '../types';

declare const __APP_BUILD_ID__: string | undefined;

export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

export const LEGACY_GLOBAL_SONGS_CACHE_KEY = 'eci_cached_songs';
export const USER_SONGS_CACHE_PREFIX = 'twl_my_songs_v1_';
export const RELOAD_GUARD_STORAGE_KEY = 'twl_asset_reload_guard';
export const RELOAD_COOLDOWN_MS = 60_000;
export const RELOAD_WINDOW_MS = 10 * 60_000;
export const MAX_RELOAD_ATTEMPTS_IN_WINDOW = 2;

export interface ReloadGuardState {
  attempts: number[];
  lastBuildId?: string;
}

export function getUserSongsCacheKey(uid: string): string {
  return `${USER_SONGS_CACHE_PREFIX}${uid}`;
}

export function sanitizeCachedSongs(raw: unknown): Song[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Song => {
    if (!item || typeof item !== 'object') return false;
    const candidate = item as Record<string, unknown>;
    return (
      typeof candidate.title === 'string' &&
      typeof candidate.lyrics === 'string' &&
      typeof candidate.submittedBy === 'string' &&
      (candidate.id === undefined || typeof candidate.id === 'string')
    );
  });
}

export function clearLegacyGlobalSongCache(): void {
  try {
    localStorage.removeItem(LEGACY_GLOBAL_SONGS_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadUserCachedSongs(uid: string | null | undefined): Song[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(getUserSongsCacheKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeCachedSongs(parsed);
  } catch {
    return [];
  }
}

export function saveUserCachedSongs(uid: string | null | undefined, songs: Song[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(getUserSongsCacheKey(uid), JSON.stringify(songs));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function clearNonAuthAppCaches(): void {
  try {
    localStorage.removeItem(LEGACY_GLOBAL_SONGS_CACHE_KEY);
    localStorage.removeItem('eci_presentation_state');

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(USER_SONGS_CACHE_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }

  try {
    sessionStorage.removeItem('eci_session_external_songs');
  } catch {
    // Ignore storage errors
  }

  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      window.caches
        .keys()
        .then((cacheNames) =>
          Promise.all(
            cacheNames
              .filter((name) => !/firebase|auth/i.test(name))
              .map((name) => window.caches.delete(name))
          )
        )
        .catch(() => {});
    }
  } catch {
    // Ignore CacheStorage errors
  }
}

export async function unregisterLegacyServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
  } catch {
    // Ignore service worker lookup errors in restricted iframes
  }
}

export function isChunkOrStaleAssetError(errorLike: unknown): boolean {
  const message =
    typeof errorLike === 'string'
      ? errorLike
      : errorLike && typeof errorLike === 'object' && 'message' in errorLike
        ? String((errorLike as { message?: unknown }).message || '')
        : '';
  const name =
    errorLike && typeof errorLike === 'object' && 'name' in errorLike
      ? String((errorLike as { name?: unknown }).name || '')
      : '';

  const combined = `${name} ${message}`.toLowerCase();
  return (
    combined.includes('failed to fetch dynamically imported module') ||
    combined.includes('importing a module script failed') ||
    combined.includes('error loading dynamically imported module') ||
    combined.includes('unable to preload css') ||
    combined.includes('loading chunk') ||
    combined.includes('chunkloaderror')
  );
}

export function readReloadGuard(storage: Pick<Storage, 'getItem'> | null): ReloadGuardState {
  if (!storage) return { attempts: [] };
  try {
    const raw = storage.getItem(RELOAD_GUARD_STORAGE_KEY);
    if (!raw) return { attempts: [] };
    const parsed = JSON.parse(raw) as Partial<ReloadGuardState>;
    const attempts = Array.isArray(parsed.attempts)
      ? parsed.attempts.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
      : [];
    return {
      attempts,
      lastBuildId: typeof parsed.lastBuildId === 'string' ? parsed.lastBuildId : undefined,
    };
  } catch {
    return { attempts: [] };
  }
}

export function canAttemptGuardedReload(
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem'> | null = typeof sessionStorage !== 'undefined'
    ? sessionStorage
    : null
): boolean {
  if (!storage) return false;
  const state = readReloadGuard(storage);
  const recentAttempts = state.attempts.filter((ts) => nowMs - ts < RELOAD_WINDOW_MS);
  if (recentAttempts.length >= MAX_RELOAD_ATTEMPTS_IN_WINDOW) {
    return false;
  }
  const latest = recentAttempts[recentAttempts.length - 1];
  if (latest !== undefined && nowMs - latest < RELOAD_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export function recordReloadAttempt(
  nowMs = Date.now(),
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof sessionStorage !== 'undefined'
    ? sessionStorage
    : null,
  buildId: string = APP_BUILD_ID
): void {
  if (!storage) return;
  try {
    const state = readReloadGuard(storage);
    const recentAttempts = state.attempts.filter((ts) => nowMs - ts < RELOAD_WINDOW_MS);
    recentAttempts.push(nowMs);
    storage.setItem(
      RELOAD_GUARD_STORAGE_KEY,
      JSON.stringify({
        attempts: recentAttempts,
        lastBuildId: buildId,
      })
    );
  } catch {
    // Ignore storage errors
  }
}

export function triggerGuardedAssetReload(): boolean {
  if (typeof window === 'undefined') return false;
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    return false;
  }

  const now = Date.now();
  if (!canAttemptGuardedReload(now, storage)) {
    return false;
  }

  recordReloadAttempt(now, storage, APP_BUILD_ID);
  clearNonAuthAppCaches();
  unregisterLegacyServiceWorkers().finally(() => {
    window.location.reload();
  });
  return true;
}

let listenersRegistered = false;
let lastVersionCheckMs = 0;

export async function checkForDeployedVersionUpdate(): Promise<void> {
  if (typeof window === 'undefined' || APP_BUILD_ID === 'dev') return;
  const now = Date.now();
  if (now - lastVersionCheckMs < 5 * 60_000) return;
  lastVersionCheckMs = now;

  // Never interrupt live presentation or active control modes mid-service
  try {
    const mode = new URLSearchParams(window.location.search).get('mode');
    if (mode === 'presentation' || mode === 'control' || mode === 'presenter' || mode === 'studio') {
      return;
    }
  } catch {
    return;
  }

  try {
    const res = await fetch(`/version.json?t=${now}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { buildId?: string };
    if (data?.buildId && data.buildId !== APP_BUILD_ID) {
      triggerGuardedAssetReload();
    }
  } catch {
    // Ignore offline/network failures during background version check
  }
}

export function initCacheAndVersionRecovery(): void {
  if (typeof window === 'undefined' || listenersRegistered) return;
  listenersRegistered = true;

  clearLegacyGlobalSongCache();
  unregisterLegacyServiceWorkers();

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerGuardedAssetReload();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkOrStaleAssetError(event.reason)) {
      triggerGuardedAssetReload();
    }
  });

  window.addEventListener(
    'error',
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'SCRIPT' || target.tagName === 'LINK')) {
        const src = (target as HTMLScriptElement).src || (target as HTMLLinkElement).href || '';
        if (src.includes('/assets/')) {
          triggerGuardedAssetReload();
          return;
        }
      }
      if (isChunkOrStaleAssetError(event.error || event.message)) {
        triggerGuardedAssetReload();
      }
    },
    true
  );

  if (import.meta.env.PROD) {
    setTimeout(() => {
      checkForDeployedVersionUpdate();
    }, 3000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForDeployedVersionUpdate();
      }
    });
  }
}
