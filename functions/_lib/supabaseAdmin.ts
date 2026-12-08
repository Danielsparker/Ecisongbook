import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  SubscriptionRecord,
  WorkspaceMemberRecord,
  WorkspaceSummary,
} from '../../src/lib/premiumLifecycle';
import type { BackendEnv, PremiumStore, StoredPromiseVerse, VerifiedFirebaseUser } from './types';

function mapSubscriptionRow(row: any): SubscriptionRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userUid: row.user_uid,
    userEmail: row.user_email ?? null,
    dodoCustomerId: row.dodo_customer_id ?? null,
    dodoSubscriptionId: row.dodo_subscription_id ?? null,
    dodoProductId: row.dodo_product_id ?? null,
    dodoCheckoutSessionId: row.dodo_checkout_session_id ?? null,
    billingPlan: row.billing_plan === 'annual' ? 'annual' : 'monthly',
    status: row.status,
    currency: 'INR',
    amountInr: Number(row.amount_inr || 99),
    currentPeriodStart: row.current_period_start ?? null,
    currentPeriodEnd: row.current_period_end ?? null,
    cancelAtNextBillingDate: Boolean(row.cancel_at_next_billing_date),
    cancelledAt: row.cancelled_at ?? null,
    expiresAt: row.expires_at ?? null,
    lastPaymentId: row.last_payment_id ?? null,
    lastPaymentStatus: row.last_payment_status ?? null,
    lastPaymentAt: row.last_payment_at ?? null,
    metadata: row.metadata || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPromiseVerseRow(row: any): StoredPromiseVerse {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    reference: row.reference || '',
    month: row.month || '',
    imageUrl: row.image_url,
    sortOrder: Number(row.sort_order ?? 0),
    submittedBy: row.submitted_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createSupabasePremiumStore(env: BackendEnv): PremiumStore {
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

    async resolveWorkspaceForUser(user: VerifiedFirebaseUser): Promise<WorkspaceSummary | null> {
      const db = getClient();

      // 1. Gather all workspace memberships matching UID or verified email
      const memberMatches: Array<{ id: string; workspace_id: string; role: 'owner' | 'member'; user_uid?: string | null }> = [];

      const { data: byUid, error: uidErr } = await db
        .from('workspace_members')
        .select('id, workspace_id, role, user_uid')
        .eq('user_uid', user.uid);
      if (uidErr) throw uidErr;
      if (byUid) {
        memberMatches.push(...(byUid as any[]));
      }

      if (user.emailVerified && user.email) {
        const { data: byEmail, error: emailErr } = await db
          .from('workspace_members')
          .select('id, workspace_id, role, user_uid')
          .ilike('email', user.email.toLowerCase());
        if (emailErr) throw emailErr;
        for (const row of (byEmail || []) as any[]) {
          if (!row.user_uid) {
            await db.from('workspace_members').update({ user_uid: user.uid }).eq('id', row.id);
          }
          if (!memberMatches.some((m) => m.workspace_id === row.workspace_id)) {
            memberMatches.push(row);
          }
        }
      }

      if (memberMatches.length > 0) {
        const workspaceIds = memberMatches.map((m) => m.workspace_id);
        const { data: workspaces, error: wsErr } = await db
          .from('church_workspaces')
          .select('id, name, owner_uid, owner_email')
          .in('id', workspaceIds);
        if (wsErr) throw wsErr;

        // If user belongs to multiple workspaces, pick the one with an active/recent subscription first
        const { data: subs } = await db
          .from('premium_subscriptions')
          .select('workspace_id, status, updated_at')
          .in('workspace_id', workspaceIds)
          .order('updated_at', { ascending: false });

        const preferredSubWsId =
          subs?.find((s: any) => s.status === 'active' || s.status === 'renewed' || s.status === 'cancelled')?.workspace_id ||
          subs?.[0]?.workspace_id;

        const chosenWs =
          (preferredSubWsId && workspaces?.find((w: any) => w.id === preferredSubWsId)) ||
          workspaces?.find((w: any) => w.owner_uid !== user.uid) ||
          workspaces?.[0];

        if (chosenWs) {
          const membership = memberMatches.find((m) => m.workspace_id === chosenWs.id);
          return {
            id: chosenWs.id,
            name: chosenWs.name,
            ownerUid: chosenWs.owner_uid,
            ownerEmail: chosenWs.owner_email ?? null,
            userRole:
              chosenWs.owner_uid === user.uid
                ? 'owner'
                : (membership?.role === 'owner' ? 'owner' : 'member'),
          };
        }
      }

      // 2. Fallback: check direct workspace ownership row
      const { data: ownedWs, error: ownedErr } = await db
        .from('church_workspaces')
        .select('id, name, owner_uid, owner_email')
        .eq('owner_uid', user.uid)
        .maybeSingle();
      if (ownedErr) throw ownedErr;
      if (!ownedWs) return null;

      return {
        id: ownedWs.id,
        name: ownedWs.name,
        ownerUid: ownedWs.owner_uid,
        ownerEmail: ownedWs.owner_email ?? null,
        userRole: 'owner',
      };
    },

    async ensureOwnerWorkspace(user: VerifiedFirebaseUser): Promise<WorkspaceSummary> {
      const db = getClient();
      const { data: existing, error: findErr } = await db
        .from('church_workspaces')
        .select('id, name, owner_uid, owner_email')
        .eq('owner_uid', user.uid)
        .maybeSingle();
      if (findErr) throw findErr;

      if (existing) {
        return {
          id: existing.id,
          name: existing.name,
          ownerUid: existing.owner_uid,
          ownerEmail: existing.owner_email ?? null,
          userRole: 'owner',
        };
      }

      const workspaceName = user.name ? `${user.name} Worship Team` : 'Church Workspace';
      const { data: created, error: createErr } = await db
        .from('church_workspaces')
        .insert({
          name: workspaceName,
          owner_uid: user.uid,
          owner_email: user.email,
        })
        .select('id, name, owner_uid, owner_email')
        .single();
      if (createErr) throw createErr;

      if (user.email) {
        await db.from('workspace_members').upsert(
          {
            workspace_id: created.id,
            user_uid: user.uid,
            email: user.email.toLowerCase(),
            role: 'owner',
            invited_by_uid: user.uid,
          },
          { onConflict: 'workspace_id,email' }
        );
      }

      return {
        id: created.id,
        name: created.name,
        ownerUid: created.owner_uid,
        ownerEmail: created.owner_email ?? null,
        userRole: 'owner',
      };
    },

    async getLatestSubscriptionForWorkspace(workspaceId: string): Promise<SubscriptionRecord | null> {
      const db = getClient();
      const { data, error } = await db
        .from('premium_subscriptions')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('updated_at', { ascending: false })
        .limit(10);
      if (error) throw error;
      if (!data || data.length === 0) return null;

      // Prefer non-pending verified subscription over newer abandoned pending checkout rows
      const verifiedRow = data.find((r: any) => r.status !== 'pending') || data[0];
      return mapSubscriptionRow(verifiedRow);
    },

    async findSubscriptionByDodoIds({
      dodoSubscriptionId,
      dodoCheckoutSessionId,
      workspaceId,
    }): Promise<SubscriptionRecord | null> {
      const db = getClient();
      if (dodoSubscriptionId) {
        const { data, error } = await db
          .from('premium_subscriptions')
          .select('*')
          .eq('dodo_subscription_id', dodoSubscriptionId)
          .maybeSingle();
        if (error) throw error;
        if (data) return mapSubscriptionRow(data);
      }
      if (dodoCheckoutSessionId) {
        const { data, error } = await db
          .from('premium_subscriptions')
          .select('*')
          .eq('dodo_checkout_session_id', dodoCheckoutSessionId)
          .maybeSingle();
        if (error) throw error;
        if (data) return mapSubscriptionRow(data);
      }
      if (workspaceId) {
        return this.getLatestSubscriptionForWorkspace(workspaceId);
      }
      return null;
    },

    async upsertSubscription(record: SubscriptionRecord): Promise<SubscriptionRecord> {
      const db = getClient();
      const payload = {
        workspace_id: record.workspaceId,
        user_uid: record.userUid,
        user_email: record.userEmail ?? null,
        dodo_customer_id: record.dodoCustomerId ?? null,
        dodo_subscription_id: record.dodoSubscriptionId ?? null,
        dodo_product_id: record.dodoProductId ?? null,
        dodo_checkout_session_id: record.dodoCheckoutSessionId ?? null,
        billing_plan: record.billingPlan,
        status: record.status,
        currency: record.currency || 'INR',
        amount_inr: record.amountInr,
        current_period_start: record.currentPeriodStart ?? null,
        current_period_end: record.currentPeriodEnd ?? null,
        cancel_at_next_billing_date: Boolean(record.cancelAtNextBillingDate),
        cancelled_at: record.cancelledAt ?? null,
        expires_at: record.expiresAt ?? null,
        last_payment_id: record.lastPaymentId ?? null,
        last_payment_status: record.lastPaymentStatus ?? null,
        last_payment_at: record.lastPaymentAt ?? null,
        metadata: record.metadata || {},
      };

      if (record.id) {
        const { data, error } = await db
          .from('premium_subscriptions')
          .update(payload)
          .eq('id', record.id)
          .select('*')
          .single();
        if (error) throw error;
        return mapSubscriptionRow(data);
      }

      if (record.dodoSubscriptionId) {
        const { data, error } = await db
          .from('premium_subscriptions')
          .upsert(payload, { onConflict: 'dodo_subscription_id' })
          .select('*')
          .single();
        if (error) throw error;
        return mapSubscriptionRow(data);
      }

      const { data, error } = await db
        .from('premium_subscriptions')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw error;
      return mapSubscriptionRow(data);
    },

    async hasWebhookEvent(webhookId: string): Promise<boolean> {
      const db = getClient();
      const { data, error } = await db
        .from('webhook_events')
        .select('id')
        .eq('webhook_id', webhookId)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },

    async recordWebhookEvent({
      webhookId,
      eventType,
      dodoSubscriptionId,
      dodoPaymentId,
      payload,
    }): Promise<boolean> {
      const db = getClient();
      const { error } = await db.from('webhook_events').insert({
        webhook_id: webhookId,
        event_type: eventType,
        dodo_subscription_id: dodoSubscriptionId ?? null,
        dodo_payment_id: dodoPaymentId ?? null,
        payload,
      });
      if (error) {
        // Unique violation 23505 means duplicate webhook delivery
        if ((error as any).code === '23505') return false;
        throw error;
      }
      return true;
    },

    async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]> {
      const db = getClient();
      const { data, error } = await db
        .from('workspace_members')
        .select('id, workspace_id, user_uid, email, role, created_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data || []).map((row: any) => ({
        id: row.id,
        workspaceId: row.workspace_id,
        userUid: row.user_uid ?? null,
        email: row.email,
        role: row.role === 'owner' ? 'owner' : 'member',
        createdAt: row.created_at,
      }));
    },

    async addWorkspaceMember({ workspaceId, email, invitedByUid }): Promise<WorkspaceMemberRecord> {
      const db = getClient();
      const normalized = email.trim().toLowerCase();
      const { data, error } = await db
        .from('workspace_members')
        .upsert(
          {
            workspace_id: workspaceId,
            email: normalized,
            role: 'member',
            invited_by_uid: invitedByUid,
          },
          { onConflict: 'workspace_id,email' }
        )
        .select('id, workspace_id, user_uid, email, role, created_at')
        .single();
      if (error) throw error;
      return {
        id: data.id,
        workspaceId: data.workspace_id,
        userUid: data.user_uid ?? null,
        email: data.email,
        role: data.role === 'owner' ? 'owner' : 'member',
        createdAt: data.created_at,
      };
    },

    async removeWorkspaceMember({ workspaceId, memberId }): Promise<void> {
      const db = getClient();
      const { error } = await db
        .from('workspace_members')
        .delete()
        .eq('id', memberId)
        .eq('workspace_id', workspaceId)
        .neq('role', 'owner');
      if (error) throw error;
    },

    async listPromiseVerses(workspaceId: string): Promise<StoredPromiseVerse[]> {
      const db = getClient();
      const { data, error } = await db
        .from('promise_verses')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).map(mapPromiseVerseRow);
    },

    async createPromiseVerses({ workspaceId, submittedByUid, items }): Promise<StoredPromiseVerse[]> {
      const db = getClient();
      const { data: maxRow } = await db
        .from('promise_verses')
        .select('sort_order')
        .eq('workspace_id', workspaceId)
        .order('sort_order', { ascending: false })
        .limit(1)
        .maybeSingle();

      const startOrder = typeof maxRow?.sort_order === 'number' ? maxRow.sort_order + 1 : 0;
      const rows = items.map((item, idx) => ({
        workspace_id: workspaceId,
        title: item.title,
        reference: item.reference,
        month: item.month,
        image_url: item.imageUrl,
        sort_order: startOrder + idx,
        submitted_by: submittedByUid,
      }));

      const { data, error } = await db
        .from('promise_verses')
        .insert(rows)
        .select('*');
      if (error) throw error;
      return (data || []).map(mapPromiseVerseRow);
    },

    async updatePromiseVerse({
      workspaceId,
      id,
      title,
      reference,
      month,
      sortOrder,
    }): Promise<StoredPromiseVerse | null> {
      const db = getClient();
      const updates: Record<string, unknown> = {};
      if (typeof title === 'string') updates.title = title;
      if (typeof reference === 'string') updates.reference = reference;
      if (typeof month === 'string') updates.month = month;
      if (typeof sortOrder === 'number') updates.sort_order = sortOrder;

      const { data, error } = await db
        .from('promise_verses')
        .update(updates)
        .eq('id', id)
        .eq('workspace_id', workspaceId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return data ? mapPromiseVerseRow(data) : null;
    },

    async reorderPromiseVerses({ workspaceId, orderedIds }): Promise<StoredPromiseVerse[]> {
      const db = getClient();
      for (let i = 0; i < orderedIds.length; i += 1) {
        const id = orderedIds[i];
        const { error } = await db
          .from('promise_verses')
          .update({ sort_order: i })
          .eq('id', id)
          .eq('workspace_id', workspaceId);
        if (error) throw error;
      }
      return this.listPromiseVerses(workspaceId);
    },

    async deletePromiseVerse({ workspaceId, id }): Promise<boolean> {
      const db = getClient();
      const { error, count } = await db
        .from('promise_verses')
        .delete({ count: 'exact' })
        .eq('id', id)
        .eq('workspace_id', workspaceId);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
  };
}
