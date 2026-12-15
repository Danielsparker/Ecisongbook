import { describe, it, expect } from 'vitest';
import { Webhook } from 'standardwebhooks';
import worker from '../../functions/worker';
import {
  applyDodoWebhookEvent,
  computeEntitlementState,
  getPlanConfigs,
  type SubscriptionRecord,
  type WorkspaceMemberRecord,
  type WorkspaceSummary,
} from '../lib/premiumLifecycle';
import {
  handleCreateCheckoutSession,
  handleCreateCustomerPortal,
  handleDodoWebhook,
  handleGetPremiumStatus,
  handlePromiseVerses,
  handleWorkspaceMembers,
} from '../../functions/_lib/handlers';
import { createDodoGateway } from '../../functions/_lib/dodoClient';
import type {
  BackendEnv,
  DodoGateway,
  PremiumStore,
  StoredPromiseVerse,
  VerifiedFirebaseUser,
} from '../../functions/_lib/types';

function toWhsecSecret(raw: string): string {
  const bytes = new TextEncoder().encode(raw).slice(0, 32);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `whsec_${btoa(binary)}`;
}

// Valid Base64 Standard Webhooks secret (32 bytes prefixed with whsec_)
const TEST_WEBHOOK_SECRET = toWhsecSecret('tamil-worship-lyrics-test-secret-key-32b');

const BASE_ENV: BackendEnv = {
  DODO_PAYMENTS_API_KEY: 'dodo_test_api_key',
  DODO_PAYMENTS_WEBHOOK_KEY: TEST_WEBHOOK_SECRET,
  DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
  DODO_MONTHLY_PRODUCT_ID: 'pdt_monthly_inr_99',
  DODO_ANNUAL_PRODUCT_ID: 'pdt_annual_inr_999',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'srv_test_key',
  VITE_PROMISE_MONTHLY_PRICE_INR: '99',
  VITE_PROMISE_ANNUAL_PRICE_INR: '999',
};

function createInMemoryStore(): PremiumStore {
  const workspaces = new Map<string, WorkspaceSummary>();
  const members = new Map<string, WorkspaceMemberRecord[]>();
  const subscriptions: SubscriptionRecord[] = [];
  const webhookIds = new Set<string>();
  const promiseVerses = new Map<string, StoredPromiseVerse[]>();
  let idSeq = 1;

  return {
    isConfigured: () => true,

    async resolveWorkspaceForUser(user) {
      for (const [wsId, list] of members.entries()) {
        const match = list.find(
          (m) =>
            m.userUid === user.uid ||
            (user.emailVerified && user.email && m.email.toLowerCase() === user.email.toLowerCase())
        );
        if (match) {
          if (!match.userUid) match.userUid = user.uid;
          const ws = workspaces.get(wsId);
          if (ws) {
            return {
              ...ws,
              userRole: ws.ownerUid === user.uid ? 'owner' : match.role,
            };
          }
        }
      }
      for (const ws of workspaces.values()) {
        if (ws.ownerUid === user.uid) {
          return { ...ws, userRole: 'owner' };
        }
      }
      return null;
    },

    async ensureOwnerWorkspace(user) {
      for (const ws of workspaces.values()) {
        if (ws.ownerUid === user.uid) return { ...ws, userRole: 'owner' };
      }
      const id = `ws_${idSeq++}`;
      const ws: WorkspaceSummary = {
        id,
        name: user.name ? `${user.name} Worship Team` : 'Church Workspace',
        ownerUid: user.uid,
        ownerEmail: user.email,
        userRole: 'owner',
      };
      workspaces.set(id, ws);
      const list: WorkspaceMemberRecord[] = [];
      if (user.email) {
        list.push({
          id: `mem_${idSeq++}`,
          workspaceId: id,
          userUid: user.uid,
          email: user.email.toLowerCase(),
          role: 'owner',
        });
      }
      members.set(id, list);
      return ws;
    },

    async getLatestSubscriptionForWorkspace(workspaceId) {
      const matching = subscriptions.filter((s) => s.workspaceId === workspaceId).reverse();
      return matching.find((s) => s.status !== 'pending') || matching[0] || null;
    },

    async findSubscriptionByDodoIds({ dodoSubscriptionId, dodoCheckoutSessionId, workspaceId }) {
      if (dodoSubscriptionId) {
        const bySub = subscriptions.find((s) => s.dodoSubscriptionId === dodoSubscriptionId);
        if (bySub) return bySub;
      }
      if (dodoCheckoutSessionId) {
        const bySess = subscriptions.find((s) => s.dodoCheckoutSessionId === dodoCheckoutSessionId);
        if (bySess) return bySess;
      }
      if (workspaceId) {
        return this.getLatestSubscriptionForWorkspace(workspaceId);
      }
      return null;
    },

    async upsertSubscription(record) {
      const idx = subscriptions.findIndex(
        (s) =>
          (record.id && s.id === record.id) ||
          (record.dodoSubscriptionId && s.dodoSubscriptionId === record.dodoSubscriptionId) ||
          (record.workspaceId && s.workspaceId === record.workspaceId && s.status === 'pending')
      );
      const saved: SubscriptionRecord = {
        ...record,
        id: record.id || (idx >= 0 ? subscriptions[idx].id : `sub_${idSeq++}`),
        updatedAt: record.updatedAt || new Date().toISOString(),
      };
      if (idx >= 0) {
        subscriptions[idx] = saved;
      } else {
        subscriptions.push(saved);
      }
      return saved;
    },

    async hasWebhookEvent(webhookId) {
      return webhookIds.has(webhookId);
    },

    async recordWebhookEvent({ webhookId }) {
      if (webhookIds.has(webhookId)) return false;
      webhookIds.add(webhookId);
      return true;
    },

    async listWorkspaceMembers(workspaceId) {
      return [...(members.get(workspaceId) || [])];
    },

    async addWorkspaceMember({ workspaceId, email }) {
      const list = members.get(workspaceId) || [];
      const existing = list.find((m) => m.email.toLowerCase() === email.toLowerCase());
      if (existing) return existing;
      const added: WorkspaceMemberRecord = {
        id: `mem_${idSeq++}`,
        workspaceId,
        userUid: null,
        email: email.toLowerCase(),
        role: 'member',
      };
      list.push(added);
      members.set(workspaceId, list);
      return added;
    },

    async removeWorkspaceMember({ workspaceId, memberId }) {
      const list = members.get(workspaceId) || [];
      members.set(
        workspaceId,
        list.filter((m) => !(m.id === memberId && m.role !== 'owner'))
      );
    },

    async listPromiseVerses(workspaceId) {
      return [...(promiseVerses.get(workspaceId) || [])].sort((a, b) => a.sortOrder - b.sortOrder);
    },

    async createPromiseVerses({ workspaceId, submittedByUid, items }) {
      const list = promiseVerses.get(workspaceId) || [];
      const start = list.length > 0 ? Math.max(...list.map((v) => v.sortOrder)) + 1 : 0;
      const created = items.map((item, idx) => ({
        id: `pv_${idSeq++}`,
        workspaceId,
        title: item.title,
        reference: item.reference,
        month: item.month,
        imageUrl: item.imageUrl,
        sortOrder: start + idx,
        submittedBy: submittedByUid,
      }));
      promiseVerses.set(workspaceId, [...list, ...created]);
      return created;
    },

    async updatePromiseVerse({ workspaceId, id, title, reference, month, sortOrder }) {
      const list = promiseVerses.get(workspaceId) || [];
      const target = list.find((v) => v.id === id);
      if (!target) return null;
      if (typeof title === 'string') target.title = title;
      if (typeof reference === 'string') target.reference = reference;
      if (typeof month === 'string') target.month = month;
      if (typeof sortOrder === 'number') target.sortOrder = sortOrder;
      return target;
    },

    async reorderPromiseVerses({ workspaceId, orderedIds }) {
      const list = promiseVerses.get(workspaceId) || [];
      orderedIds.forEach((id, idx) => {
        const found = list.find((v) => v.id === id);
        if (found) found.sortOrder = idx;
      });
      promiseVerses.set(workspaceId, [...list].sort((a, b) => a.sortOrder - b.sortOrder));
      return this.listPromiseVerses(workspaceId);
    },

    async deletePromiseVerse({ workspaceId, id }) {
      const list = promiseVerses.get(workspaceId) || [];
      const next = list.filter((v) => v.id !== id);
      promiseVerses.set(workspaceId, next);
      return next.length < list.length;
    },
  };
}

function createFakeDodoGateway(capturedCheckouts: Array<{ plan: string; productId: string }>): DodoGateway {
  const realVerifier = createDodoGateway(BASE_ENV);
  return {
    isCheckoutConfigured: () => realVerifier.isCheckoutConfigured(),
    isWebhookConfigured: () => realVerifier.isWebhookConfigured(),
    resolveProductId: (plan) => realVerifier.resolveProductId(plan),
    verifyWebhook: (rawBody, headers) => realVerifier.verifyWebhook(rawBody, headers),
    async createCheckoutSession({ plan, productId }) {
      capturedCheckouts.push({ plan, productId });
      return {
        checkoutUrl: `https://test.checkout.dodopayments.com/session_${plan}`,
        sessionId: `cks_${plan}_123`,
        plan,
        productId,
      };
    },
    async createCustomerPortalSession({ customerId }) {
      return {
        portalUrl: `https://test.portal.dodopayments.com/${customerId}`,
      };
    },
  };
}

function signWebhookPayload(payload: object, msgId: string, secret = TEST_WEBHOOK_SECRET) {
  const rawBody = JSON.stringify(payload);
  const now = new Date();
  const wh = new Webhook(secret);
  const signature = wh.sign(msgId, now, rawBody);
  return {
    rawBody,
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': msgId,
      'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
      'webhook-signature': signature,
    },
  };
}

const OWNER_USER: VerifiedFirebaseUser = {
  uid: 'uid_pastor_david',
  email: 'pastor.david@gracechurch.in',
  emailVerified: true,
  name: 'Pastor David',
};

const TEAM_MEMBER_USER: VerifiedFirebaseUser = {
  uid: 'uid_media_sarah',
  email: 'media.sarah@gracechurch.in',
  emailVerified: true,
  name: 'Sarah Media',
};

const STRANGER_USER: VerifiedFirebaseUser = {
  uid: 'uid_stranger_sam',
  email: 'sam@otherchurch.in',
  emailVerified: true,
  name: 'Sam',
};

describe('Promise Verse Premium Pricing & Entitlement Lifecycle', () => {
  it('configures exact INR plans (₹99/mo & ₹999/yr saving ₹189 vs ₹1,188) without USD conversion', () => {
    const plans = getPlanConfigs();
    expect(plans.monthly.currency).toBe('INR');
    expect(plans.monthly.priceInr).toBe(99);
    expect(plans.monthly.intervalLabel).toBe('Every month');
    expect(plans.monthly.recommended).toBe(false);

    expect(plans.annual.currency).toBe('INR');
    expect(plans.annual.priceInr).toBe(999);
    expect(plans.annual.intervalLabel).toBe('Every year');
    expect(plans.annual.recommended).toBe(true);
    expect(plans.annual.regularAnnualInr).toBe(1188);
    expect(plans.annual.savingsInr).toBe(189);
    expect(plans.annual.savingsText).toContain('₹189');
  });

  it('supports configurable INR pricing overrides from environment variables', () => {
    const custom = getPlanConfigs({ monthlyPriceInr: '149', annualPriceInr: '1499' });
    expect(custom.monthly.priceInr).toBe(149);
    expect(custom.annual.priceInr).toBe(1499);
    expect(custom.annual.regularAnnualInr).toBe(1788);
    expect(custom.annual.savingsInr).toBe(289);
  });

  it('evaluates full Dodo subscription lifecycle transitions accurately', () => {
    const t0 = Date.parse('2026-11-01T00:00:00Z');
    const periodEnd = '2026-12-01T00:00:00Z';
    const mapping = {
      monthlyProductId: 'pdt_monthly_inr_99',
      annualProductId: 'pdt_annual_inr_999',
      monthlyPriceInr: 99,
      annualPriceInr: 999,
    };

    const pending: SubscriptionRecord = {
      workspaceId: 'ws_1',
      userUid: 'uid_1',
      billingPlan: 'annual',
      status: 'pending',
      currency: 'INR',
      amountInr: 999,
    };
    expect(computeEntitlementState(pending, t0).hasAccess).toBe(false);

    // 1. Activated via verified webhook
    const active = applyDodoWebhookEvent(
      pending,
      {
        type: 'subscription.active',
        data: {
          subscription_id: 'sub_dodo_1',
          product_id: 'pdt_annual_inr_999',
          previous_billing_date: '2026-11-01T00:00:00Z',
          next_billing_date: periodEnd,
          customer: { customer_id: 'cus_1', email: 'pastor@gracechurch.in' },
        },
      },
      mapping,
      '2026-11-01T00:01:00Z'
    )!;
    expect(active.status).toBe('active');
    expect(active.billingPlan).toBe('annual');
    expect(computeEntitlementState(active, t0).hasAccess).toBe(true);

    // 2. Renewal maintains active access with updated period end
    const renewed = applyDodoWebhookEvent(
      active,
      {
        type: 'subscription.renewed',
        data: {
          subscription_id: 'sub_dodo_1',
          previous_billing_date: periodEnd,
          next_billing_date: '2027-12-01T00:00:00Z',
          payment_id: 'pay_renew_1',
        },
      },
      mapping,
      '2026-12-01T00:00:05Z'
    )!;
    expect(renewed.status).toBe('renewed');
    expect(computeEntitlementState(renewed, Date.parse('2027-01-15T00:00:00Z')).hasAccess).toBe(true);

    // 3. Cancellation keeps access until paid period ends, then revokes automatically
    const cancelled = applyDodoWebhookEvent(
      renewed,
      {
        type: 'subscription.cancelled',
        data: {
          subscription_id: 'sub_dodo_1',
          cancelled_at: '2027-02-10T00:00:00Z',
          expires_at: '2027-12-01T00:00:00Z',
          next_billing_date: '2027-12-01T00:00:00Z',
        },
      },
      mapping,
      '2027-02-10T00:00:00Z'
    )!;
    const beforeEnd = computeEntitlementState(cancelled, Date.parse('2027-06-01T00:00:00Z'));
    expect(beforeEnd.hasAccess).toBe(true);
    expect(beforeEnd.isCancelledButActive).toBe(true);

    const afterEnd = computeEntitlementState(cancelled, Date.parse('2027-12-02T00:00:00Z'));
    expect(afterEnd.hasAccess).toBe(false);
    expect(afterEnd.accessReason).toBe('cancelled_expired');

    // 4. Payment failure on pending does not unlock; on active puts on_hold & revokes
    const failedPending = applyDodoWebhookEvent(
      pending,
      { type: 'payment.failed', data: { payment_id: 'pay_fail_1' } },
      mapping
    )!;
    expect(failedPending.status).toBe('failed');
    expect(computeEntitlementState(failedPending, t0).hasAccess).toBe(false);

    const failedExisting = applyDodoWebhookEvent(
      active,
      { type: 'payment.failed', data: { payment_id: 'pay_fail_2' } },
      mapping
    )!;
    expect(failedExisting.status).toBe('on_hold');
    expect(computeEntitlementState(failedExisting, t0).hasAccess).toBe(false);

    // 5. Expired & Refunded immediately revoke access
    const expired = applyDodoWebhookEvent(active, { type: 'subscription.expired', data: {} }, mapping)!;
    expect(computeEntitlementState(expired, t0).hasAccess).toBe(false);

    const refunded = applyDodoWebhookEvent(active, { type: 'refund.succeeded', data: {} }, mapping)!;
    expect(refunded.status).toBe('refunded');
    expect(computeEntitlementState(refunded, t0).hasAccess).toBe(false);
  });
});

describe('Cloudflare Backend Handlers + Webhook Security + Authorization', () => {
  it('blocks unauthenticated and unsubscribed access to Promise Verse & billing endpoints', async () => {
    const store = createInMemoryStore();
    const dodo = createFakeDodoGateway([]);

    // 1. Unauthenticated caller gets 401
    const unauthVerses = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', { method: 'GET' }),
      BASE_ENV,
      { authenticate: async () => null, dodo, store }
    );
    expect(unauthVerses.status).toBe(401);

    const unauthCheckout = await handleCreateCheckoutSession(
      new Request('https://app.test/api/create-checkout-session', {
        method: 'POST',
        body: JSON.stringify({ plan: 'monthly' }),
      }),
      BASE_ENV,
      { authenticate: async () => null, dodo, store }
    );
    expect(unauthCheckout.status).toBe(401);

    // 2. Signed-in user without subscription gets 403 on Promise Verse gallery
    const freeUserVerses = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', { method: 'GET' }),
      BASE_ENV,
      { authenticate: async () => STRANGER_USER, dodo, store }
    );
    expect(freeUserVerses.status).toBe(403);
  });

  it('creates checkout via server-configured product IDs, verifies real webhook signatures, and handles idempotency', async () => {
    const store = createInMemoryStore();
    const checkouts: Array<{ plan: string; productId: string }> = [];
    const dodo = createFakeDodoGateway(checkouts);

    // Client attempts to spoof productId and price — backend MUST ignore them and select DODO_ANNUAL_PRODUCT_ID
    const checkoutRes = await handleCreateCheckoutSession(
      new Request('https://app.test/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: 'annual',
          product_id: 'pdt_attacker_free',
          amount: 0,
        }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = (await checkoutRes.json()) as { checkoutUrl: string; sessionId: string };
    expect(checkoutBody.checkoutUrl).toContain('session_annual');
    expect(checkouts).toEqual([{ plan: 'annual', productId: 'pdt_annual_inr_999' }]);

    // Even if user returns to ?checkout=return before webhook settles, access MUST remain locked (pending != active)
    const preWebhookStatusRes = await handleGetPremiumStatus(
      new Request('https://app.test/api/premium-status'),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    const preWebhookStatus = (await preWebhookStatusRes.json()) as any;
    expect(preWebhookStatus.hasAccess).toBe(false);
    expect(preWebhookStatus.entitlement.isPending).toBe(true);

    // Tampered / invalid webhook signature is rejected with 401
    const activeEventPayload = {
      type: 'subscription.active',
      data: {
        subscription_id: 'sub_live_grace_01',
        product_id: 'pdt_annual_inr_999',
        previous_billing_date: '2026-11-22T00:00:00Z',
        next_billing_date: '2027-11-22T00:00:00Z',
        customer: { customer_id: 'cus_grace_01', email: OWNER_USER.email },
        metadata: {
          workspace_id: preWebhookStatus.workspace.id,
          firebase_uid: OWNER_USER.uid,
          billing_plan: 'annual',
        },
      },
    };
    const badSigned = signWebhookPayload(
      activeEventPayload,
      'msg_bad_01',
      toWhsecSecret('completely-wrong-secret-key-bytes!!')
    );
    const badWebhookRes = await handleDodoWebhook(
      new Request('https://app.test/api/dodo-webhook', {
        method: 'POST',
        headers: badSigned.headers,
        body: badSigned.rawBody,
      }),
      BASE_ENV,
      { dodo, store }
    );
    expect(badWebhookRes.status).toBe(401);

    // Valid signed webhook unlocks subscription cleanly
    const validSigned = signWebhookPayload(activeEventPayload, 'msg_valid_01');
    const okWebhookRes = await handleDodoWebhook(
      new Request('https://app.test/api/dodo-webhook', {
        method: 'POST',
        headers: validSigned.headers,
        body: validSigned.rawBody,
      }),
      BASE_ENV,
      { dodo, store }
    );
    expect(okWebhookRes.status).toBe(200);

    // Replaying identical webhook ID is idempotent
    const replayRes = await handleDodoWebhook(
      new Request('https://app.test/api/dodo-webhook', {
        method: 'POST',
        headers: validSigned.headers,
        body: validSigned.rawBody,
      }),
      BASE_ENV,
      { dodo, store }
    );
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({ received: true, duplicate: true });

    // Authenticated reload restores active entitlement
    const postWebhookStatusRes = await handleGetPremiumStatus(
      new Request('https://app.test/api/premium-status'),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    const postWebhookStatus = (await postWebhookStatusRes.json()) as any;
    expect(postWebhookStatus.hasAccess).toBe(true);
    expect(postWebhookStatus.subscription.status).toBe('active');

    // Duplicate checkout is blocked while active
    const dupCheckout = await handleCreateCheckoutSession(
      new Request('https://app.test/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'monthly' }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(dupCheckout.status).toBe(409);

    // Batch upload, reorder, edit, and delete Promise Verse images + XSS guard
    const xssUpload = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              title: 'XSS SVG',
              imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            },
          ],
        }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(xssUpload.status).toBe(400);

    const batchRes = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              title: 'Promise Slide 1',
              reference: 'Psalm 23:1',
              month: 'January 2026',
              imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            },
            {
              title: 'Promise Slide 2',
              reference: 'Isaiah 41:10',
              month: 'January 2026',
              imageUrl: 'https://cdn.church.in/promise-2.jpg',
            },
          ],
        }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(batchRes.status).toBe(201);
    const batchData = (await batchRes.json()) as { verses: StoredPromiseVerse[] };
    expect(batchData.verses).toHaveLength(2);

    // Reorder second before first
    const reorderRes = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reorder',
          orderedIds: [batchData.verses[1].id, batchData.verses[0].id],
        }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(reorderRes.status).toBe(200);
    const reordered = (await reorderRes.json()) as { verses: StoredPromiseVerse[] };
    expect(reordered.verses[0].title).toBe('Promise Slide 2');

    // Workspace team sharing: Owner invites Sarah; Sarah gets gallery access, NOT portal billing ownership
    const addMemberRes = await handleWorkspaceMembers(
      new Request('https://app.test/api/workspace-members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: TEAM_MEMBER_USER.email }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(addMemberRes.status).toBe(200);

    const memberStatusRes = await handleGetPremiumStatus(
      new Request('https://app.test/api/premium-status'),
      BASE_ENV,
      { authenticate: async () => TEAM_MEMBER_USER, dodo, store }
    );
    const memberStatus = (await memberStatusRes.json()) as any;
    expect(memberStatus.hasAccess).toBe(true);
    expect(memberStatus.workspace.userRole).toBe('member');

    const memberListVerses = await handlePromiseVerses(
      new Request('https://app.test/api/promise-verses', { method: 'GET' }),
      BASE_ENV,
      { authenticate: async () => TEAM_MEMBER_USER, dodo, store }
    );
    expect(memberListVerses.status).toBe(200);
    expect(((await memberListVerses.json()) as any).verses).toHaveLength(2);

    // Member cannot open Customer Portal or invite/remove members
    const memberPortalRes = await handleCreateCustomerPortal(
      new Request('https://app.test/api/customer-portal', { method: 'POST' }),
      BASE_ENV,
      { authenticate: async () => TEAM_MEMBER_USER, dodo, store }
    );
    expect(memberPortalRes.status).toBe(403);

    const memberInviteRes = await handleWorkspaceMembers(
      new Request('https://app.test/api/workspace-members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'another@gracechurch.in' }),
      }),
      BASE_ENV,
      { authenticate: async () => TEAM_MEMBER_USER, dodo, store }
    );
    expect(memberInviteRes.status).toBe(403);

    // Owner CAN open Dodo Customer Portal
    const ownerPortalRes = await handleCreateCustomerPortal(
      new Request('https://app.test/api/customer-portal', { method: 'POST' }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store }
    );
    expect(ownerPortalRes.status).toBe(200);
    expect(((await ownerPortalRes.json()) as any).portalUrl).toContain('cus_grace_01');
  });

  it('degrades gracefully on PGRST205 missing schema without 500 console errors', async () => {
    const pgrstError = {
      code: 'PGRST205',
      details: null,
      hint: null,
      message: "Could not find the table 'public.workspace_members' in the schema cache",
    };
    const missingSchemaStore: PremiumStore = {
      ...createInMemoryStore(),
      async resolveWorkspaceForUser() {
        throw pgrstError;
      },
    };
    const dodo = createFakeDodoGateway([]);

    const statusRes = await handleGetPremiumStatus(
      new Request('https://app.test/api/premium-status'),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store: missingSchemaStore }
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as any;
    expect(statusJson.authenticated).toBe(true);
    expect(statusJson.hasAccess).toBe(false);
    expect(statusJson.isConfigured).toBe(false);
    expect(statusJson.setupIssue).toBe('database_schema_missing');

    const checkoutRes = await handleCreateCheckoutSession(
      new Request('https://app.test/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'monthly' }),
      }),
      BASE_ENV,
      { authenticate: async () => OWNER_USER, dodo, store: missingSchemaStore }
    );
    expect(checkoutRes.status).toBe(503);
    expect(((await checkoutRes.json()) as any).code).toBe('DB_SCHEMA_MISSING');
  });

  it('routes Cloudflare Worker /api/* requests to handlers and delegates static paths to ASSETS', async () => {
    let assetCalled = false;
    const mockEnv = {
      ...BASE_ENV,
      ASSETS: {
        fetch: async () => {
          assetCalled = true;
          return new Response('<html>SPA</html>', { status: 200 });
        },
      },
    };

    const checkoutPostRes = await worker.fetch(
      new Request('https://ecisongbook.workers.dev/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'annual' }),
      }),
      mockEnv
    );
    expect(checkoutPostRes.status).toBe(401);
    expect(((await checkoutPostRes.json()) as any).error).toContain('Authentication required');
    expect(assetCalled).toBe(false);

    const statusGetRes = await worker.fetch(
      new Request('https://ecisongbook.workers.dev/api/premium-status', { method: 'GET' }),
      mockEnv
    );
    expect(statusGetRes.status).toBe(200);
    expect(((await statusGetRes.json()) as any).authenticated).toBe(false);

    const unknownApiRes = await worker.fetch(
      new Request('https://ecisongbook.workers.dev/api/nonexistent', { method: 'POST' }),
      mockEnv
    );
    expect(unknownApiRes.status).toBe(404);

    const spaRes = await worker.fetch(
      new Request('https://ecisongbook.workers.dev/tamil-christian-songs', { method: 'GET' }),
      mockEnv
    );
    expect(spaRes.status).toBe(200);
    expect(assetCalled).toBe(true);
  });
});
