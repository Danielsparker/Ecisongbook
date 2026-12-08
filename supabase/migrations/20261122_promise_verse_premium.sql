-- ============================================================================
-- Tamil Worship Lyrics – Promise Verse Premium & Dodo Payments Schema
-- Run this migration in Supabase SQL Editor (Project -> SQL Editor -> New query)
-- All billing, workspace membership, and premium gallery writes/reads happen
-- exclusively via authenticated Cloudflare Pages Functions using SUPABASE_SERVICE_ROLE_KEY.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Church Workspaces (each subscribing church leader owns a workspace)
CREATE TABLE IF NOT EXISTS public.church_workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL DEFAULT 'Church Workspace',
  owner_uid TEXT NOT NULL UNIQUE,
  owner_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Workspace Members (controls shared premium access across church media team)
CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.church_workspaces(id) ON DELETE CASCADE,
  user_uid TEXT,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  invited_by_uid TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, email)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_email ON public.workspace_members (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_workspace_members_uid ON public.workspace_members (user_uid);

-- 3. Premium Subscriptions (verified source of truth synced from Dodo webhooks)
CREATE TABLE IF NOT EXISTS public.premium_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.church_workspaces(id) ON DELETE CASCADE,
  user_uid TEXT NOT NULL,
  user_email TEXT,
  dodo_customer_id TEXT,
  dodo_subscription_id TEXT UNIQUE,
  dodo_product_id TEXT,
  dodo_checkout_session_id TEXT,
  billing_plan TEXT NOT NULL CHECK (billing_plan IN ('monthly', 'annual')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'active', 'renewed', 'cancelled', 'on_hold', 'failed', 'expired', 'refunded')
  ),
  currency TEXT NOT NULL DEFAULT 'INR',
  amount_inr INTEGER NOT NULL,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_next_billing_date BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  last_payment_id TEXT,
  last_payment_status TEXT,
  last_payment_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_premium_subscriptions_workspace ON public.premium_subscriptions (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_premium_subscriptions_user ON public.premium_subscriptions (user_uid, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_premium_subscriptions_customer ON public.premium_subscriptions (dodo_customer_id);
CREATE INDEX IF NOT EXISTS idx_premium_subscriptions_checkout ON public.premium_subscriptions (dodo_checkout_session_id);

-- 4. Verified Webhook Idempotency Log (prevents duplicate webhook processing)
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  dodo_subscription_id TEXT,
  dodo_payment_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_subscription ON public.webhook_events (dodo_subscription_id);

-- 5. Persistent Promise Verse Image Gallery (per authorized church workspace)
CREATE TABLE IF NOT EXISTS public.promise_verses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.church_workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  month TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  submitted_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promise_verses_workspace_order ON public.promise_verses (workspace_id, sort_order ASC, created_at DESC);

-- Automatic updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.twl_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_church_workspaces_updated_at ON public.church_workspaces;
CREATE TRIGGER trg_church_workspaces_updated_at
  BEFORE UPDATE ON public.church_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

DROP TRIGGER IF EXISTS trg_workspace_members_updated_at ON public.workspace_members;
CREATE TRIGGER trg_workspace_members_updated_at
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

DROP TRIGGER IF EXISTS trg_premium_subscriptions_updated_at ON public.premium_subscriptions;
CREATE TRIGGER trg_premium_subscriptions_updated_at
  BEFORE UPDATE ON public.premium_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

DROP TRIGGER IF EXISTS trg_promise_verses_updated_at ON public.promise_verses;
CREATE TRIGGER trg_promise_verses_updated_at
  BEFORE UPDATE ON public.promise_verses
  FOR EACH ROW EXECUTE FUNCTION public.twl_set_updated_at();

-- ============================================================================
-- STRICT ROW-LEVEL SECURITY (Deny direct anon/client mutations & reads)
-- All access goes through verified Firebase Auth -> Cloudflare backend -> service_role.
-- ============================================================================
ALTER TABLE public.church_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promise_verses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.church_workspaces FROM anon, authenticated;
REVOKE ALL ON public.workspace_members FROM anon, authenticated;
REVOKE ALL ON public.premium_subscriptions FROM anon, authenticated;
REVOKE ALL ON public.webhook_events FROM anon, authenticated;
REVOKE ALL ON public.promise_verses FROM anon, authenticated;
