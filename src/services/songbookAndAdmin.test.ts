import { describe, it, expect, beforeEach } from 'vitest';
import { isServerVerifiedAdmin } from '../../functions/_lib/adminAuth';
import { handleGetAdminRole, handleMySongs } from '../../functions/_lib/songbookHandlers';
import type { CreateUserSongInput, SongbookStore, StoredUserSong, UpdateUserSongInput } from '../../functions/_lib/songbookAdmin';
import type { BackendEnv, VerifiedFirebaseUser } from '../../functions/_lib/types';
import {
  APP_BUILD_ID,
  LEGACY_GLOBAL_SONGS_CACHE_KEY,
  MAX_RELOAD_ATTEMPTS_IN_WINDOW,
  RELOAD_COOLDOWN_MS,
  canAttemptGuardedReload,
  clearNonAuthAppCaches,
  isChunkOrStaleAssetError,
  loadUserCachedSongs,
  recordReloadAttempt,
  sanitizeCachedSongs,
  saveUserCachedSongs,
} from '../utils/cacheRecovery';

function createMemorySongbookStore(): SongbookStore {
  const rows: StoredUserSong[] = [];
  let seq = 1;

  return {
    isConfigured: () => true,
    isDbAdminEmail: async (email: string) => email.trim().toLowerCase() === 'danieldec996@gmail.com',
    listUserSongs: async (userUid: string) => rows.filter((r) => r.userUid === userUid),
    findUserSongBySource: async (userUid: string, sourceSongId: string) =>
      rows.find((r) => r.userUid === userUid && r.sourceSongId === sourceSongId) || null,
    createUserSong: async (input: CreateUserSongInput) => {
      const now = new Date().toISOString();
      const created: StoredUserSong = {
        id: `song-${seq++}`,
        userUid: input.userUid,
        title: input.title,
        songNo: input.songNo,
        genre: input.genre,
        lyrics: input.lyrics,
        transliteration: input.transliteration ?? null,
        artist: input.artist ?? null,
        album: input.album ?? null,
        songKey: input.songKey ?? null,
        tempo: input.tempo ?? null,
        chords: input.chords ?? null,
        sourceSongId: input.sourceSongId ?? null,
        sourceName: input.sourceName ?? null,
        sourceUrl: input.sourceUrl ?? null,
        legacyFirestoreId: input.legacyFirestoreId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      rows.unshift(created);
      return created;
    },
    updateUserSong: async (input: UpdateUserSongInput) => {
      const target = rows.find((r) => r.id === input.id && r.userUid === input.userUid);
      if (!target) return null;
      if (typeof input.title === 'string') target.title = input.title;
      if (typeof input.songNo === 'number') target.songNo = input.songNo;
      if (typeof input.genre === 'string') target.genre = input.genre;
      if (typeof input.lyrics === 'string') target.lyrics = input.lyrics;
      target.updatedAt = new Date().toISOString();
      return { ...target };
    },
    deleteUserSong: async (userUid: string, id: string) => {
      const idx = rows.findIndex((r) => r.id === id && r.userUid === userUid);
      if (idx === -1) return false;
      rows.splice(idx, 1);
      return true;
    },
    listSharedSupabaseSongs: async () => [],
  };
}

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const dummyEnv: BackendEnv = {
  FIREBASE_PROJECT_ID: 'ai-studio-applet-webapp-f16ae',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
};

describe('Server-verified Admin Role (Danieldec996@gmail.com)', () => {
  it('grants admin privileges for case-insensitive verified Danieldec996@gmail.com', async () => {
    const daniel: VerifiedFirebaseUser = {
      uid: 'uid-daniel',
      email: 'Danieldec996@gmail.com',
      emailVerified: true,
      name: 'Daniel',
    };
    const store = createMemorySongbookStore();
    const res = await handleGetAdminRole(
      new Request('https://example.com/api/admin-role', { method: 'GET' }),
      dummyEnv,
      {
        authenticate: async () => daniel,
        songbookStore: store,
      }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isAdmin: boolean; role: string; email: string };
    expect(body.isAdmin).toBe(true);
    expect(body.role).toBe('admin');
  });

  it('denies admin privileges when email is unverified or belongs to another user', async () => {
    const unverifiedAdmin: VerifiedFirebaseUser = {
      uid: 'uid-spoof',
      email: 'Danieldec996@gmail.com',
      emailVerified: false,
      name: 'Spoof',
    };
    expect(await isServerVerifiedAdmin(unverifiedAdmin, dummyEnv)).toBe(false);

    const regularUser: VerifiedFirebaseUser = {
      uid: 'uid-user',
      email: 'member@church.org',
      emailVerified: true,
      name: 'Member',
    };
    const store = createMemorySongbookStore();
    const res = await handleGetAdminRole(
      new Request('https://example.com/api/admin-role', { method: 'GET' }),
      dummyEnv,
      {
        authenticate: async () => regularUser,
        songbookStore: store,
      }
    );
    const body = (await res.json()) as { isAdmin: boolean; role: string };
    expect(body.isAdmin).toBe(false);
    expect(body.role).toBe('user');
  });

  it('rejects non-GET requests to /api/admin-role so users cannot self-elevate', async () => {
    const res = await handleGetAdminRole(
      new Request('https://example.com/api/admin-role', { method: 'POST', body: '{"role":"admin"}' }),
      dummyEnv
    );
    expect(res.status).toBe(405);
  });
});

describe('My Songs strict user isolation & External Songbook independence', () => {
  const userA: VerifiedFirebaseUser = { uid: 'user-a', email: 'a@church.org', emailVerified: true, name: 'User A' };
  const userB: VerifiedFirebaseUser = { uid: 'user-b', email: 'b@church.org', emailVerified: true, name: 'User B' };

  it('starts empty for newly authenticated users and blocks unauthenticated writes', async () => {
    const store = createMemorySongbookStore();

    const guestGet = await handleMySongs(new Request('https://example.com/api/my-songs'), dummyEnv, {
      authenticate: async () => null,
      songbookStore: store,
    });
    expect(guestGet.status).toBe(200);
    expect(await guestGet.json()).toEqual({ authenticated: false, songs: [] });

    const guestPost = await handleMySongs(
      new Request('https://example.com/api/my-songs', {
        method: 'POST',
        body: JSON.stringify({ title: 'Test', lyrics: 'Line 1' }),
      }),
      dummyEnv,
      { authenticate: async () => null, songbookStore: store }
    );
    expect(guestPost.status).toBe(401);

    const userAGet = await handleMySongs(new Request('https://example.com/api/my-songs'), dummyEnv, {
      authenticate: async () => userA,
      songbookStore: store,
    });
    expect(userAGet.status).toBe(200);
    expect(await userAGet.json()).toEqual({ authenticated: true, songs: [] });
  });

  it('isolates personal songs per user and creates independent copies when saving from External Songbook', async () => {
    const store = createMemorySongbookStore();

    // User A saves an external song
    const saveRes = await handleMySongs(
      new Request('https://example.com/api/my-songs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'ஆராதனை நாயகரே',
          songNo: 1001,
          genre: 'Worship',
          lyrics: 'ஆராதனை உமக்கே',
          sourceSongId: 'tcw-aradhanai-nayakare',
          sourceName: 'Tamil Christian World',
        }),
      }),
      dummyEnv,
      { authenticate: async () => userA, songbookStore: store }
    );
    expect(saveRes.status).toBe(201);
    const saveJson = (await saveRes.json()) as { song: StoredUserSong; alreadySaved: boolean };
    expect(saveJson.alreadySaved).toBe(false);
    expect(saveJson.song.userUid).toBe('user-a');

    // Duplicate save by User A returns alreadySaved: true instead of creating duplicates
    const dupSaveRes = await handleMySongs(
      new Request('https://example.com/api/my-songs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'ஆராதனை நாயகரே',
          songNo: 1001,
          genre: 'Worship',
          lyrics: 'ஆராதனை உமக்கே',
          sourceSongId: 'tcw-aradhanai-nayakare',
        }),
      }),
      dummyEnv,
      { authenticate: async () => userA, songbookStore: store }
    );
    expect(dupSaveRes.status).toBe(200);
    expect(((await dupSaveRes.json()) as { alreadySaved: boolean }).alreadySaved).toBe(true);

    // User B sees empty My Songs and cannot edit or delete User A's song
    const userBGet = await handleMySongs(new Request('https://example.com/api/my-songs'), dummyEnv, {
      authenticate: async () => userB,
      songbookStore: store,
    });
    expect(((await userBGet.json()) as { songs: StoredUserSong[] }).songs).toHaveLength(0);

    const userBPatch = await handleMySongs(
      new Request('https://example.com/api/my-songs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: saveJson.song.id, title: 'Hijacked' }),
      }),
      dummyEnv,
      { authenticate: async () => userB, songbookStore: store }
    );
    expect(userBPatch.status).toBe(404);

    const userBDelete = await handleMySongs(
      new Request(`https://example.com/api/my-songs?id=${saveJson.song.id}`, {
        method: 'DELETE',
      }),
      dummyEnv,
      { authenticate: async () => userB, songbookStore: store }
    );
    expect(userBDelete.status).toBe(404);

    // User A can still update & delete their own song cleanly
    const userAPatch = await handleMySongs(
      new Request('https://example.com/api/my-songs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: saveJson.song.id, title: 'Edited Title' }),
      }),
      dummyEnv,
      { authenticate: async () => userA, songbookStore: store }
    );
    expect(userAPatch.status).toBe(200);
    expect(((await userAPatch.json()) as { song: StoredUserSong }).song.title).toBe('Edited Title');
  });
});

describe('Cache recovery, user-scoped song caching, and anti-reload-loop guard', () => {
  beforeEach(() => {
    const ls = new MemoryStorage();
    const ss = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: ss, configurable: true });
  });

  it('detects dynamic import and chunk load errors accurately', () => {
    expect(isChunkOrStaleAssetError(new Error('Failed to fetch dynamically imported module: /assets/app-123.js'))).toBe(true);
    expect(isChunkOrStaleAssetError('ChunkLoadError: Loading chunk 4 failed')).toBe(true);
    expect(isChunkOrStaleAssetError(new Error('Network request timed out'))).toBe(false);
  });

  it('sanitizes corrupt cache payloads and scopes cached songs per user UID', () => {
    const validSong = { id: 's1', title: 'Song 1', songNo: 1, genre: 'Worship', lyrics: 'Lyrics', submittedBy: 'uid-1' };
    const sanitized = sanitizeCachedSongs([validSong, null, { broken: true }, { title: 'No Lyrics', submittedBy: 'uid-1' }]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].id).toBe('s1');

    saveUserCachedSongs('uid-1', sanitized);
    expect(loadUserCachedSongs('uid-1')).toHaveLength(1);
    expect(loadUserCachedSongs('uid-2')).toHaveLength(0);
  });

  it('clears legacy and app song caches without wiping Firebase Auth keys', () => {
    localStorage.setItem(LEGACY_GLOBAL_SONGS_CACHE_KEY, 'stale');
    localStorage.setItem('eci_presentation_state', '{}');
    localStorage.setItem('firebase:authUser:apiKey:[DEFAULT]', '{"uid":"uid-1"}');
    saveUserCachedSongs('uid-1', [
      { id: 's1', title: 'Song', songNo: 1, genre: 'Hymn', lyrics: 'Lyrics', submittedBy: 'uid-1', createdAt: '2026-01-01T00:00:00Z' },
    ]);

    clearNonAuthAppCaches();

    expect(localStorage.getItem(LEGACY_GLOBAL_SONGS_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem('eci_presentation_state')).toBeNull();
    expect(loadUserCachedSongs('uid-1')).toHaveLength(0);
    expect(localStorage.getItem('firebase:authUser:apiKey:[DEFAULT]')).toBe('{"uid":"uid-1"}');
  });

  it('prevents infinite reload loops using cooldown and max attempts window', () => {
    const t0 = 1_700_000_000_000;
    expect(canAttemptGuardedReload(t0, sessionStorage)).toBe(true);

    recordReloadAttempt(t0, sessionStorage, APP_BUILD_ID);
    expect(canAttemptGuardedReload(t0 + 5_000, sessionStorage)).toBe(false);
    expect(canAttemptGuardedReload(t0 + RELOAD_COOLDOWN_MS + 100, sessionStorage)).toBe(true);

    recordReloadAttempt(t0 + RELOAD_COOLDOWN_MS + 100, sessionStorage, APP_BUILD_ID);
    expect(MAX_RELOAD_ATTEMPTS_IN_WINDOW).toBe(2);
    expect(canAttemptGuardedReload(t0 + RELOAD_COOLDOWN_MS * 3, sessionStorage)).toBe(false);
  });
});
