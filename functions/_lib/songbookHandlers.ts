import { isServerVerifiedAdmin } from './adminAuth';
import { authenticateRequest } from './firebaseAuth';
import { createSupabaseSongbookStore, type SongbookStore } from './songbookAdmin';
import type { BackendEnv, VerifiedFirebaseUser } from './types';

export interface SongbookHandlerDeps {
  authenticate?: (request: Request, env: BackendEnv) => Promise<VerifiedFirebaseUser | null>;
  songbookStore?: SongbookStore;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isMissingSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as Record<string, unknown>;
  const code = String(record.code || '').toUpperCase();
  const message = String(record.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    message.includes('schema cache') ||
    message.includes('does not exist')
  );
}

function resolveSongbookDeps(env: BackendEnv, deps?: SongbookHandlerDeps) {
  return {
    authenticate: deps?.authenticate || authenticateRequest,
    songbookStore: deps?.songbookStore || createSupabaseSongbookStore(env),
  };
}

export async function handleGetAdminRole(
  request: Request,
  env: BackendEnv,
  deps?: SongbookHandlerDeps
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { authenticate, songbookStore } = resolveSongbookDeps(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    return jsonResponse(
      {
        authenticated: false,
        uid: null,
        email: null,
        emailVerified: false,
        isAdmin: false,
        role: 'guest',
      },
      200
    );
  }

  const isAdmin = await isServerVerifiedAdmin(user, env, {
    isDbAdminEmail: async (email) =>
      songbookStore.isConfigured() ? songbookStore.isDbAdminEmail(email) : false,
  });

  return jsonResponse(
    {
      authenticated: true,
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      isAdmin,
      role: isAdmin ? 'admin' : 'user',
    },
    200
  );
}

export async function handleMySongs(
  request: Request,
  env: BackendEnv,
  deps?: SongbookHandlerDeps
): Promise<Response> {
  const { authenticate, songbookStore } = resolveSongbookDeps(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (request.method === 'GET' && !user) {
    return jsonResponse({ authenticated: false, songs: [] }, 200);
  }

  if (!user) {
    return jsonResponse(
      { error: 'Please sign in with Google to manage your personal songs.', code: 'AUTH_REQUIRED' },
      401
    );
  }

  if (!songbookStore.isConfigured()) {
    return jsonResponse(
      {
        authenticated: true,
        songs: [],
        setupIssue: 'user_songs_schema_missing',
        error: 'Supabase personal songbook storage is not configured.',
        code: 'DB_SCHEMA_MISSING',
      },
      request.method === 'GET' ? 200 : 503
    );
  }

  try {
    if (request.method === 'GET') {
      const songs = await songbookStore.listUserSongs(user.uid);
      return jsonResponse({ authenticated: true, songs }, 200);
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse({ error: 'Invalid JSON request body' }, 400);
      }

      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const lyrics = typeof body.lyrics === 'string' ? body.lyrics.trim() : '';
      const genre = typeof body.genre === 'string' ? body.genre.trim().slice(0, 100) : '';
      const rawSongNo = Number(body.songNo);
      const songNo = Number.isFinite(rawSongNo) && rawSongNo > 0 ? Math.floor(rawSongNo) : 1001;

      if (!title || title.length > 200) {
        return jsonResponse({ error: 'Song title must be between 1 and 200 characters.' }, 400);
      }
      if (!lyrics || lyrics.length > 10000) {
        return jsonResponse({ error: 'Lyrics must be between 1 and 10,000 characters.' }, 400);
      }

      const sourceSongId =
        typeof body.sourceSongId === 'string' && body.sourceSongId.trim()
          ? body.sourceSongId.trim().slice(0, 200)
          : null;

      if (sourceSongId) {
        const existing = await songbookStore.findUserSongBySource(user.uid, sourceSongId);
        if (existing) {
          const songs = await songbookStore.listUserSongs(user.uid);
          return jsonResponse({ song: existing, alreadySaved: true, songs }, 200);
        }
      }

      const created = await songbookStore.createUserSong({
        userUid: user.uid,
        title,
        songNo,
        genre,
        lyrics,
        transliteration:
          typeof body.transliteration === 'string' ? body.transliteration.trim().slice(0, 250) : null,
        artist: typeof body.artist === 'string' ? body.artist.trim().slice(0, 200) : null,
        album: typeof body.album === 'string' ? body.album.trim().slice(0, 200) : null,
        songKey: typeof body.songKey === 'string' ? body.songKey.trim().slice(0, 40) : null,
        tempo: typeof body.tempo === 'number' && Number.isFinite(body.tempo) ? Math.round(body.tempo) : null,
        chords: typeof body.chords === 'string' ? body.chords.slice(0, 12000) : null,
        sourceSongId,
        sourceName:
          typeof body.sourceName === 'string' ? body.sourceName.trim().slice(0, 140) : null,
        sourceUrl:
          typeof body.sourceUrl === 'string' && /^https?:\/\//i.test(body.sourceUrl.trim())
            ? body.sourceUrl.trim().slice(0, 500)
            : null,
        legacyFirestoreId:
          typeof body.legacyFirestoreId === 'string' && body.legacyFirestoreId.trim()
            ? body.legacyFirestoreId.trim().slice(0, 140)
            : null,
      });

      const songs = await songbookStore.listUserSongs(user.uid);
      return jsonResponse({ song: created, alreadySaved: false, songs }, 201);
    }

    if (request.method === 'PATCH') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse({ error: 'Invalid JSON request body' }, 400);
      }

      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return jsonResponse({ error: 'Missing song id' }, 400);
      }

      const title = typeof body.title === 'string' ? body.title.trim() : undefined;
      const lyrics = typeof body.lyrics === 'string' ? body.lyrics.trim() : undefined;
      const genre = typeof body.genre === 'string' ? body.genre.trim().slice(0, 100) : undefined;
      const songNo =
        body.songNo !== undefined && Number.isFinite(Number(body.songNo)) && Number(body.songNo) > 0
          ? Math.floor(Number(body.songNo))
          : undefined;

      if (title !== undefined && (!title || title.length > 200)) {
        return jsonResponse({ error: 'Song title must be between 1 and 200 characters.' }, 400);
      }
      if (lyrics !== undefined && (!lyrics || lyrics.length > 10000)) {
        return jsonResponse({ error: 'Lyrics must be between 1 and 10,000 characters.' }, 400);
      }

      const updated = await songbookStore.updateUserSong({
        id,
        userUid: user.uid,
        title,
        songNo,
        genre,
        lyrics,
      });
      if (!updated) {
        return jsonResponse({ error: 'Personal song not found for your account.' }, 404);
      }

      const songs = await songbookStore.listUserSongs(user.uid);
      return jsonResponse({ song: updated, songs }, 200);
    }

    if (request.method === 'DELETE') {
      const url = new URL(request.url);
      let id = url.searchParams.get('id') || '';
      if (!id) {
        const body = (await request.json().catch(() => ({}))) as { id?: unknown };
        id = typeof body.id === 'string' ? body.id.trim() : '';
      }
      if (!id) {
        return jsonResponse({ error: 'Missing song id' }, 400);
      }

      const deleted = await songbookStore.deleteUserSong(user.uid, id);
      if (!deleted) {
        return jsonResponse({ error: 'Personal song not found for your account.' }, 404);
      }

      const songs = await songbookStore.listUserSongs(user.uid);
      return jsonResponse({ deleted: true, songs }, 200);
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        request.method === 'GET'
          ? { authenticated: true, songs: [], setupIssue: 'user_songs_schema_missing' }
          : {
              error:
                'Personal songs database table (user_songs) is not initialized yet. Run supabase/migrations/20261213_my_songs_and_admin_rls.sql in Supabase SQL Editor.',
              code: 'DB_SCHEMA_MISSING',
            },
        request.method === 'GET' ? 200 : 503
      );
    }
    console.error('My Songs API error:', err?.message || err);
    return jsonResponse({ error: 'Failed to process personal song request' }, 500);
  }
}

export async function handleExternalSongs(
  request: Request,
  env: BackendEnv,
  deps?: SongbookHandlerDeps
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { songbookStore } = resolveSongbookDeps(env, deps);
  if (!songbookStore.isConfigured()) {
    return jsonResponse({ songs: [] }, 200);
  }

  try {
    const url = new URL(request.url);
    const q = url.searchParams.get('q') || undefined;
    const songs = await songbookStore.listSharedSupabaseSongs(q, 50);
    return jsonResponse({ songs }, 200);
  } catch {
    return jsonResponse({ songs: [] }, 200);
  }
}
