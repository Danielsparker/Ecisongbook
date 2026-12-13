import { auth } from '../lib/firebase';
import type { Song } from '../types';

export interface AdminRoleResponse {
  authenticated: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  role: string;
}

export interface CreateMySongInput {
  title: string;
  songNo: number;
  genre: string;
  lyrics: string;
  transliteration?: string | null;
  artist?: string | null;
  album?: string | null;
  songKey?: string | null;
  tempo?: number | null;
  chords?: string | null;
  sourceSongId?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  legacyFirestoreId?: string | null;
}

function mapServerSongToClient(row: any): Song {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    songNo: Number(row.songNo || 1001),
    genre: String(row.genre || ''),
    lyrics: String(row.lyrics || ''),
    submittedBy: String(row.userUid || ''),
    createdAt: row.createdAt || new Date().toISOString(),
    updatedAt: row.updatedAt || row.createdAt,
    storageBackend: 'supabase',
    sourceSongId: row.sourceSongId ?? null,
    legacyFirestoreId: row.legacyFirestoreId ?? null,
    isExternal: false,
    source: row.sourceName || undefined,
    sourceUrl: row.sourceUrl || undefined,
    artist: row.artist || undefined,
    album: row.album || undefined,
    key: row.songKey || undefined,
    tempo: typeof row.tempo === 'number' ? row.tempo : undefined,
    chords: row.chords || undefined,
    transliteration: row.transliteration || undefined,
  };
}

async function getOptionalAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

async function getRequiredAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to manage your personal songs.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const rawText = await response.text().catch(() => '');
  let payload: any = null;
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Request failed (${response.status})`;
    const err = new Error(message) as Error & { status?: number; code?: string };
    err.status = response.status;
    if (payload && typeof payload.code === 'string') {
      err.code = payload.code;
    }
    throw err;
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('Server returned an unexpected response.');
  }

  return payload as T;
}

export const songbookService = {
  async getAdminRole(): Promise<AdminRoleResponse> {
    const headers = await getOptionalAuthHeaders();
    const res = await fetch('/api/admin-role', {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    return parseJsonOrThrow<AdminRoleResponse>(res);
  },

  async listMySongs(): Promise<{
    authenticated: boolean;
    songs: Song[];
    schemaMissing: boolean;
  }> {
    const headers = await getOptionalAuthHeaders();
    const res = await fetch('/api/my-songs', {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    const data = await parseJsonOrThrow<{
      authenticated: boolean;
      songs: any[];
      setupIssue?: string;
    }>(res);
    return {
      authenticated: Boolean(data.authenticated),
      songs: Array.isArray(data.songs) ? data.songs.map(mapServerSongToClient) : [],
      schemaMissing: data.setupIssue === 'user_songs_schema_missing',
    };
  },

  async createMySong(input: CreateMySongInput): Promise<{
    song: Song;
    alreadySaved: boolean;
    songs: Song[];
  }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/my-songs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(input),
    });
    const data = await parseJsonOrThrow<{
      song: any;
      alreadySaved?: boolean;
      songs?: any[];
    }>(res);
    return {
      song: mapServerSongToClient(data.song),
      alreadySaved: Boolean(data.alreadySaved),
      songs: Array.isArray(data.songs) ? data.songs.map(mapServerSongToClient) : [],
    };
  },

  async updateMySong(
    id: string,
    updates: { title: string; songNo: number; genre: string; lyrics: string }
  ): Promise<{ song: Song; songs: Song[] }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/my-songs', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ id, ...updates }),
    });
    const data = await parseJsonOrThrow<{ song: any; songs?: any[] }>(res);
    return {
      song: mapServerSongToClient(data.song),
      songs: Array.isArray(data.songs) ? data.songs.map(mapServerSongToClient) : [],
    };
  },

  async deleteMySong(id: string): Promise<Song[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch(`/api/my-songs?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    const data = await parseJsonOrThrow<{ songs?: any[] }>(res);
    return Array.isArray(data.songs) ? data.songs.map(mapServerSongToClient) : [];
  },

  async listSharedSupabaseSongs(queryText?: string): Promise<Song[]> {
    const params = new URLSearchParams();
    if (queryText && queryText.trim()) {
      params.set('q', queryText.trim());
    }
    const qs = params.toString();
    const res = await fetch(`/api/external-songs${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = await parseJsonOrThrow<{ songs?: any[] }>(res);
    return Array.isArray(data.songs)
      ? data.songs.map((row) => ({
          id: String(row.id),
          title: String(row.title || ''),
          songNo: Number(row.songNo || 0),
          genre: String(row.genre || 'External Songbook'),
          lyrics: String(row.lyrics || ''),
          submittedBy: row.author || 'External Songbook',
          createdAt: '',
          isExternal: true,
          source: String(row.source || 'External Songbook'),
          artist: row.author || undefined,
        }))
      : [];
  },
};
