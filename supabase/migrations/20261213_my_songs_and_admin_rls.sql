-- ============================================================================
-- Tamil Worship Lyrics – Server-Verified Admin RBAC, Personal "My Songs",
-- and Shared Read-Only "External Songbook" RLS Migration
--
-- Run this migration in Supabase SQL Editor (Project -> SQL Editor -> New query).
-- Re-running this script is safe and non-destructive (preserves existing data).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Server-Verified Administrators Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_lower_email
  ON public.admin_users (LOWER(email));

INSERT INTO public.admin_users (email, role, notes)
VALUES ('danieldec996@gmail.com', 'admin', 'Primary verified Google admin account')
ON CONFLICT (email) DO UPDATE
SET role = 'admin',
    updated_at = NOW();

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_users FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Personal "My Songs" Library (Strictly Isolated per Authenticated User)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  song_no INTEGER NOT NULL DEFAULT 1001 CHECK (song_no > 0),
  genre TEXT NOT NULL DEFAULT '' CHECK (char_length(genre) <= 100),
  lyrics TEXT NOT NULL CHECK (char_length(trim(lyrics)) BETWEEN 1 AND 10000),
  transliteration TEXT,
  artist TEXT,
  album TEXT,
  song_key TEXT,
  tempo INTEGER,
  chords TEXT,
  source_song_id TEXT,
  source_name TEXT,
  source_url TEXT,
  legacy_firestore_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_songs_uid_created
  ON public.user_songs (user_uid, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_songs_uid_legacy_firestore
  ON public.user_songs (user_uid, legacy_firestore_id)
  WHERE legacy_firestore_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_songs_uid_source_song
  ON public.user_songs (user_uid, source_song_id)
  WHERE source_song_id IS NOT NULL;

-- Ensure updated_at helper exists cleanly
CREATE OR REPLACE FUNCTION public.twl_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_admin_users_updated_at ON public.admin_users;
CREATE TRIGGER trg_admin_users_updated_at
  BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

DROP TRIGGER IF EXISTS trg_user_songs_updated_at ON public.user_songs;
CREATE TRIGGER trg_user_songs_updated_at
  BEFORE UPDATE ON public.user_songs
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

-- Strict Row-Level Security on public.user_songs:
-- Users authenticate via Google/Firebase and access personal songs via
-- verified Cloudflare Pages Functions (/api/my-songs) using service_role.
-- Direct anon access is completely revoked; direct Supabase-authenticated
-- access (if enabled) is strictly locked to auth.uid()::text = user_uid.
ALTER TABLE public.user_songs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_songs_select_own" ON public.user_songs;
DROP POLICY IF EXISTS "user_songs_insert_own" ON public.user_songs;
DROP POLICY IF EXISTS "user_songs_update_own" ON public.user_songs;
DROP POLICY IF EXISTS "user_songs_delete_own" ON public.user_songs;

CREATE POLICY "user_songs_select_own"
  ON public.user_songs
  FOR SELECT
  TO authenticated
  USING (auth.uid()::text = user_uid);

CREATE POLICY "user_songs_insert_own"
  ON public.user_songs
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid()::text = user_uid);

CREATE POLICY "user_songs_update_own"
  ON public.user_songs
  FOR UPDATE
  TO authenticated
  USING (auth.uid()::text = user_uid)
  WITH CHECK (auth.uid()::text = user_uid);

CREATE POLICY "user_songs_delete_own"
  ON public.user_songs
  FOR DELETE
  TO authenticated
  USING (auth.uid()::text = user_uid);

REVOKE ALL ON public.user_songs FROM anon;
REVOKE ALL ON public.user_songs FROM authenticated;

-- ----------------------------------------------------------------------------
-- 3. Shared Read-Only External Songbook & Bible Table (public.eci_songbook)
-- Preserves existing song/Bible IDs, lyrics, and Tamil text without copying.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'eci_songbook'
  ) THEN
    ALTER TABLE public.eci_songbook ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "eci_songbook_read_only" ON public.eci_songbook;
    CREATE POLICY "eci_songbook_read_only"
      ON public.eci_songbook
      FOR SELECT
      TO anon, authenticated
      USING (true);

    REVOKE INSERT, UPDATE, DELETE ON public.eci_songbook FROM anon, authenticated;
    GRANT SELECT ON public.eci_songbook TO anon, authenticated;
  END IF;
END
$$;
