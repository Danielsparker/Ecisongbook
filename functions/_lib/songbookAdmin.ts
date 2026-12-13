import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BackendEnv } from './types';

export interface StoredUserSong {
  id: string;
  userUid: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface SharedExternalSongRecord {
  id: string;
  title: string;
  songNo: number;
  genre: string;
  lyrics: string;
  author?: string | null;
  language?: string | null;
  source: string;
}

export interface CreateUserSongInput {
  userUid: string;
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

export interface UpdateUserSongInput {
  id: string;
  userUid: string;
  title?: string;
  songNo?: number;
  genre?: string;
  lyrics?: string;
}

export interface SongbookStore {
  isConfigured(): boolean;
  isDbAdminEmail(email: string): Promise<boolean>;
  listUserSongs(userUid: string): Promise<StoredUserSong[]>;
  findUserSongBySource(userUid: string, sourceSongId: string): Promise<StoredUserSong | null>;
  createUserSong(input: CreateUserSongInput): Promise<StoredUserSong>;
  updateUserSong(input: UpdateUserSongInput): Promise<StoredUserSong | null>;
  deleteUserSong(userUid: string, id: string): Promise<boolean>;
  listSharedSupabaseSongs(queryText?: string, limit?: number): Promise<SharedExternalSongRecord[]>;
}

function mapUserSongRow(row: any): StoredUserSong {
  return {
    id: String(row.id),
    userUid: String(row.user_uid),
    title: String(row.title || ''),
    songNo: Number(row.song_no || 1001),
    genre: String(row.genre || ''),
    lyrics: String(row.lyrics || ''),
    transliteration: row.transliteration ?? null,
    artist: row.artist ?? null,
    album: row.album ?? null,
    songKey: row.song_key ?? null,
    tempo: typeof row.tempo === 'number' ? row.tempo : null,
    chords: row.chords ?? null,
    sourceSongId: row.source_song_id ?? null,
    sourceName: row.source_name ?? null,
    sourceUrl: row.source_url ?? null,
    legacyFirestoreId: row.legacy_firestore_id ?? null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export function createSupabaseSongbookStore(env: BackendEnv): SongbookStore {
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  let client: SupabaseClient | null = null;
  const getClient = (): SupabaseClient => {
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
    }
    if (!client) {
      client = createClient(supabaseUrl, serviceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
    return client;
  };

  return {
    isConfigured() {
      return Boolean(supabaseUrl && serviceRoleKey);
    },

    async isDbAdminEmail(email: string): Promise<boolean> {
      if (!supabaseUrl || !serviceRoleKey || !email) return false;
      const db = getClient();
      const { data, error } = await db
        .from('admin_users')
        .select('id, role')
        .ilike('email', email.trim().toLowerCase())
        .maybeSingle();
      if (error) {
        const code = String((error as any).code || '').toUpperCase();
        if (code === 'PGRST205' || code === '42P01') return false;
        throw error;
      }
      return data?.role === 'admin';
    },

    async listUserSongs(userUid: string): Promise<StoredUserSong[]> {
      const db = getClient();
      const { data, error } = await db
        .from('user_songs')
        .select('*')
        .eq('user_uid', userUid)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).map(mapUserSongRow);
    },

    async findUserSongBySource(userUid: string, sourceSongId: string): Promise<StoredUserSong | null> {
      const db = getClient();
      const { data, error } = await db
        .from('user_songs')
        .select('*')
        .eq('user_uid', userUid)
        .eq('source_song_id', sourceSongId)
        .maybeSingle();
      if (error) throw error;
      return data ? mapUserSongRow(data) : null;
    },

    async createUserSong(input: CreateUserSongInput): Promise<StoredUserSong> {
      const db = getClient();
      const { data, error } = await db
        .from('user_songs')
        .insert({
          user_uid: input.userUid,
          title: input.title,
          song_no: input.songNo,
          genre: input.genre,
          lyrics: input.lyrics,
          transliteration: input.transliteration ?? null,
          artist: input.artist ?? null,
          album: input.album ?? null,
          song_key: input.songKey ?? null,
          tempo: input.tempo ?? null,
          chords: input.chords ?? null,
          source_song_id: input.sourceSongId ?? null,
          source_name: input.sourceName ?? null,
          source_url: input.sourceUrl ?? null,
          legacy_firestore_id: input.legacyFirestoreId ?? null,
        })
        .select('*')
        .single();
      if (error) throw error;
      return mapUserSongRow(data);
    },

    async updateUserSong(input: UpdateUserSongInput): Promise<StoredUserSong | null> {
      const db = getClient();
      const updates: Record<string, unknown> = {};
      if (typeof input.title === 'string') updates.title = input.title;
      if (typeof input.songNo === 'number') updates.song_no = input.songNo;
      if (typeof input.genre === 'string') updates.genre = input.genre;
      if (typeof input.lyrics === 'string') updates.lyrics = input.lyrics;

      const { data, error } = await db
        .from('user_songs')
        .update(updates)
        .eq('id', input.id)
        .eq('user_uid', input.userUid)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return data ? mapUserSongRow(data) : null;
    },

    async deleteUserSong(userUid: string, id: string): Promise<boolean> {
      const db = getClient();
      const { error, count } = await db
        .from('user_songs')
        .delete({ count: 'exact' })
        .eq('id', id)
        .eq('user_uid', userUid);
      if (error) throw error;
      return (count ?? 0) > 0;
    },

    async listSharedSupabaseSongs(queryText?: string, limit = 50): Promise<SharedExternalSongRecord[]> {
      const db = getClient();
      let q = db
        .from('eci_songbook')
        .select('id, title, category, author, language, text, type, book')
        .neq('type', 'bible')
        .limit(Math.min(Math.max(1, limit), 100));

      if (queryText && queryText.trim()) {
        const clean = queryText.trim().replace(/[,%()]/g, ' ');
        if (clean) {
          q = q.or(`title.ilike.%${clean}%,text.ilike.%${clean}%,author.ilike.%${clean}%`);
        }
      }

      const { data, error } = await q;
      if (error) {
        const code = String((error as any).code || '').toUpperCase();
        if (code === 'PGRST205' || code === '42P01') return [];
        throw error;
      }

      return (data || [])
        .filter((row: any) => typeof row.text === 'string' && row.text.trim().length > 0)
        .map((row: any) => ({
          id: `supa-${row.id}`,
          title: String(row.title || row.book || `Song #${row.id}`),
          songNo: typeof row.id === 'number' ? row.id : 0,
          genre: String(row.category || 'Shared Songbook'),
          lyrics: String(row.text || ''),
          author: row.author ?? null,
          language: row.language ?? null,
          source: 'External Songbook',
        }));
    },
  };
}
