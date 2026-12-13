import {
  applyDodoWebhookEvent,
  computeEntitlementState,
  getPlanConfigs,
  type BillingPlan,
  type DodoWebhookEventPayload,
  type PremiumStatusResponse,
  type SubscriptionRecord,
} from '../../src/lib/premiumLifecycle';
import { createDodoGateway } from './dodoClient';
import { authenticateRequest } from './firebaseAuth';
import { createSupabasePremiumStore } from './supabaseAdmin';
import type { BackendEnv, DodoGateway, PremiumStore, VerifiedFirebaseUser } from './types';

export interface HandlerDeps {
  authenticate?: (request: Request, env: BackendEnv) => Promise<VerifiedFirebaseUser | null>;
  dodo?: DodoGateway;
  store?: PremiumStore;
  nowMs?: () => number;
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

function formatErrorMessage(err: unknown): string {
  if (!err) return 'Unknown error';
  if (err instanceof Error) return err.message || 'Unknown error';
  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message) {
      return record.code ? `[${String(record.code)}] ${record.message}` : record.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return 'Unserializable error object';
    }
  }
  return String(err);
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

function isValidImageSource(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 3_500_000) return false;
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return true;
  return false;
}

function getSafeReturnUrl(request: Request, env: BackendEnv, querySuffix: string): string {
  const configured = (env.DODO_RETURN_URL || '').trim();
  if (configured) {
    try {
      const url = new URL(configured);
      return url.toString();
    } catch {
      // Fall back to request origin below
    }
  }
  const reqUrl = new URL(request.url);
  return `${reqUrl.origin}/${querySuffix.startsWith('?') ? querySuffix : `?${querySuffix}`}`;
}

function resolveDependencies(env: BackendEnv, deps?: HandlerDeps) {
  return {
    authenticate: deps?.authenticate || authenticateRequest,
    dodo: deps?.dodo || createDodoGateway(env),
    store: deps?.store || createSupabasePremiumStore(env),
    nowMs: deps?.nowMs || (() => Date.now()),
  };
}

export async function handleGetPremiumStatus(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { authenticate, dodo, store, nowMs } = resolveDependencies(env, deps);
  const plans = getPlanConfigs({
    monthlyPriceInr: env.VITE_PROMISE_MONTHLY_PRICE_INR,
    annualPriceInr: env.VITE_PROMISE_ANNUAL_PRICE_INR,
  });
  const checkoutCfg = dodo.isCheckoutConfigured();
  const isConfigured = store.isConfigured() && checkoutCfg.ok && dodo.isWebhookConfigured();

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    const payload: PremiumStatusResponse = {
      authenticated: false,
      hasAccess: false,
      isConfigured,
      workspace: null,
      subscription: null,
      entitlement: computeEntitlementState(null, nowMs()),
      members: [],
      plans,
    };
    return jsonResponse(payload, 200);
  }

  if (!store.isConfigured()) {
    const payload: PremiumStatusResponse = {
      authenticated: true,
      hasAccess: false,
      isConfigured: false,
      workspace: null,
      subscription: null,
      entitlement: computeEntitlementState(null, nowMs()),
      members: [],
      plans,
    };
    return jsonResponse(payload, 200);
  }

  try {
    const workspace = await store.resolveWorkspaceForUser(user);
    if (!workspace) {
      const payload: PremiumStatusResponse = {
        authenticated: true,
        hasAccess: false,
        isConfigured,
        workspace: null,
        subscription: null,
        entitlement: computeEntitlementState(null, nowMs()),
        members: [],
        plans,
      };
      return jsonResponse(payload, 200);
    }

    const subscription = await store.getLatestSubscriptionForWorkspace(workspace.id);
    const entitlement = computeEntitlementState(subscription, nowMs());
    const members = subscription ? await store.listWorkspaceMembers(workspace.id) : [];

    const payload: PremiumStatusResponse = {
      authenticated: true,
      hasAccess: entitlement.hasAccess,
      isConfigured,
      workspace,
      subscription,
      entitlement,
      members,
      plans,
    };
    return jsonResponse(payload, 200);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      const payload: PremiumStatusResponse = {
        authenticated: true,
        hasAccess: false,
        isConfigured: false,
        setupIssue: 'database_schema_missing',
        workspace: null,
        subscription: null,
        entitlement: computeEntitlementState(null, nowMs()),
        members: [],
        plans,
      };
      return jsonResponse(payload, 200);
    }
    console.error('Error loading premium status:', formatErrorMessage(err));
    return jsonResponse({ error: 'Failed to verify subscription status' }, 500);
  }
}

export async function handleCreateCheckoutSession(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { authenticate, dodo, store, nowMs } = resolveDependencies(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    return jsonResponse({ error: 'Authentication required to start checkout' }, 401);
  }

  if (!store.isConfigured()) {
    return jsonResponse(
      { error: 'Subscription database is not yet configured on this environment.' },
      503
    );
  }

  const checkoutConfig = dodo.isCheckoutConfigured();
  if (!checkoutConfig.ok) {
    return jsonResponse(
      {
        error: `Dodo Payments checkout is not configured yet (missing ${checkoutConfig.missing.join(', ')}).`,
      },
      503
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  const plan = body.plan;
  if (plan !== 'monthly' && plan !== 'annual') {
    return jsonResponse({ error: 'Invalid billing plan. Select monthly or annual.' }, 400);
  }

  const productId = dodo.resolveProductId(plan);
  if (!productId) {
    return jsonResponse({ error: 'Selected plan product is not configured on the server.' }, 503);
  }

  try {
    const existingWs = await store.resolveWorkspaceForUser(user);
    const workspace = existingWs || (await store.ensureOwnerWorkspace(user));

    const existingSub = await store.getLatestSubscriptionForWorkspace(workspace.id);
    if (existingSub) {
      const existingEval = computeEntitlementState(existingSub, nowMs());
      if (existingEval.hasAccess && !existingEval.isCancelledButActive) {
        return jsonResponse(
          { error: 'Your workspace already has an active Promise Verse Premium subscription.' },
          409
        );
      }
    }

    const plans = getPlanConfigs({
      monthlyPriceInr: env.VITE_PROMISE_MONTHLY_PRICE_INR,
      annualPriceInr: env.VITE_PROMISE_ANNUAL_PRICE_INR,
    });
    const planConfig = plans[plan];

    const returnUrl = getSafeReturnUrl(request, env, '?tab=promiseVerse&checkout=return');
    const session = await dodo.createCheckoutSession({
      plan,
      productId,
      customerEmail: user.email,
      customerName: user.name,
      returnUrl,
      workspaceId: workspace.id,
      firebaseUid: user.uid,
    });

    // Only create/update a pending checkout record when no active/past verified subscription already exists
    if (!existingSub || existingSub.status === 'pending' || existingSub.status === 'failed' || existingSub.status === 'expired' || existingSub.status === 'refunded') {
      const pendingRecord: SubscriptionRecord = {
        ...(existingSub?.status === 'pending' && existingSub.id ? { id: existingSub.id } : {}),
        workspaceId: workspace.id,
        userUid: user.uid,
        userEmail: user.email,
        dodoProductId: productId,
        dodoCheckoutSessionId: session.sessionId,
        billingPlan: plan,
        status: 'pending',
        currency: 'INR',
        amountInr: planConfig.priceInr,
        metadata: {
          workspace_id: workspace.id,
          firebase_uid: user.uid,
          billing_plan: plan,
        },
      };
      await store.upsertSubscription(pendingRecord);
    }

    return jsonResponse(
      {
        checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId,
        plan,
      },
      200
    );
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        {
          error:
            'Promise Verse Premium database tables are not initialized yet. Please run supabase/migrations/20261122_promise_verse_premium.sql in your Supabase SQL Editor.',
          code: 'DB_SCHEMA_MISSING',
        },
        503
      );
    }
    console.error('Failed to create Dodo checkout session:', formatErrorMessage(err));
    return jsonResponse(
      { error: err?.message || 'Unable to start checkout session right now.' },
      500
    );
  }
}

export async function handleDodoWebhook(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { dodo, store, nowMs } = resolveDependencies(env, deps);

  if (!dodo.isWebhookConfigured() || !store.isConfigured()) {
    return jsonResponse({ error: 'Webhook verification or database is not configured' }, 503);
  }

  const rawBody = await request.text();
  if (!rawBody) {
    return jsonResponse({ error: 'Empty webhook payload' }, 400);
  }

  const headers: Record<string, string> = {
    'webhook-id': request.headers.get('webhook-id') || '',
    'webhook-timestamp': request.headers.get('webhook-timestamp') || '',
    'webhook-signature': request.headers.get('webhook-signature') || '',
  };

  let verifiedEvent: DodoWebhookEventPayload;
  try {
    verifiedEvent = dodo.verifyWebhook(rawBody, headers) as DodoWebhookEventPayload;
  } catch (err: any) {
    console.warn('Rejected invalid Dodo webhook signature:', err?.message);
    return jsonResponse({ error: 'Invalid webhook signature' }, 401);
  }

  const webhookId = headers['webhook-id'];
  if (!webhookId) {
    return jsonResponse({ error: 'Missing webhook-id header' }, 400);
  }

  try {
    const alreadyProcessed = await store.hasWebhookEvent(webhookId);
    if (alreadyProcessed) {
      return jsonResponse({ received: true, duplicate: true }, 200);
    }

    const eventData = verifiedEvent.data || {};
    const dodoSubscriptionId = eventData.subscription_id || null;
    const dodoPaymentId = eventData.payment_id || null;
    const metadataWorkspaceId = eventData.metadata?.workspace_id || null;

    const inserted = await store.recordWebhookEvent({
      webhookId,
      eventType: String(verifiedEvent.type || 'unknown'),
      dodoSubscriptionId,
      dodoPaymentId,
      payload: verifiedEvent,
    });
    if (!inserted) {
      return jsonResponse({ received: true, duplicate: true }, 200);
    }

    const existingSub = await store.findSubscriptionByDodoIds({
      dodoSubscriptionId,
      workspaceId: metadataWorkspaceId,
    });

    const plans = getPlanConfigs({
      monthlyPriceInr: env.VITE_PROMISE_MONTHLY_PRICE_INR,
      annualPriceInr: env.VITE_PROMISE_ANNUAL_PRICE_INR,
    });

    const nextSub = applyDodoWebhookEvent(
      existingSub,
      verifiedEvent,
      {
        monthlyProductId: (env.DODO_MONTHLY_PRODUCT_ID || '').trim() || undefined,
        annualProductId: (env.DODO_ANNUAL_PRODUCT_ID || '').trim() || undefined,
        monthlyPriceInr: plans.monthly.priceInr,
        annualPriceInr: plans.annual.priceInr,
      },
      new Date(nowMs()).toISOString()
    );

    if (nextSub) {
      await store.upsertSubscription(nextSub);
    }

    return jsonResponse({ received: true, eventType: verifiedEvent.type || 'unknown' }, 200);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        {
          error:
            'Promise Verse Premium database tables are not initialized yet. Run supabase/migrations/20261122_promise_verse_premium.sql first.',
          code: 'DB_SCHEMA_MISSING',
        },
        503
      );
    }
    console.error('Error processing Dodo webhook:', formatErrorMessage(err));
    return jsonResponse({ error: 'Failed to process webhook' }, 500);
  }
}

export async function handleCreateCustomerPortal(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const { authenticate, dodo, store } = resolveDependencies(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  if (!store.isConfigured()) {
    return jsonResponse({ error: 'Subscription storage is not configured' }, 503);
  }

  try {
    const workspace = await store.resolveWorkspaceForUser(user);
    if (!workspace) {
      return jsonResponse({ error: 'No subscription workspace found' }, 404);
    }

    if (workspace.userRole !== 'owner') {
      return jsonResponse(
        { error: 'Only the workspace billing owner can manage billing in the customer portal.' },
        403
      );
    }

    const subscription = await store.getLatestSubscriptionForWorkspace(workspace.id);
    if (!subscription?.dodoCustomerId) {
      return jsonResponse(
        { error: 'No Dodo customer billing profile found for this subscription yet.' },
        404
      );
    }

    const returnUrl = getSafeReturnUrl(request, env, '?tab=promiseVerse');
    const result = await dodo.createCustomerPortalSession({
      customerId: subscription.dodoCustomerId,
      returnUrl,
    });

    return jsonResponse({ portalUrl: result.portalUrl }, 200);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        {
          error:
            'Promise Verse Premium database tables are not initialized yet. Please run supabase/migrations/20261122_promise_verse_premium.sql in your Supabase SQL Editor.',
          code: 'DB_SCHEMA_MISSING',
        },
        503
      );
    }
    console.error('Customer portal session error:', formatErrorMessage(err));
    return jsonResponse({ error: err?.message || 'Unable to open billing portal' }, 500);
  }
}

export async function handleWorkspaceMembers(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  const { authenticate, store, nowMs } = resolveDependencies(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  if (!store.isConfigured()) {
    return jsonResponse({ error: 'Workspace database is not configured' }, 503);
  }

  try {
    const workspace = await store.resolveWorkspaceForUser(user);
    if (!workspace) {
      return jsonResponse({ members: [] }, 200);
    }

    const subscription = await store.getLatestSubscriptionForWorkspace(workspace.id);
    const entitlement = computeEntitlementState(subscription, nowMs());

    if (request.method === 'GET') {
      const members = await store.listWorkspaceMembers(workspace.id);
      return jsonResponse({ members }, 200);
    }

    if (workspace.userRole !== 'owner') {
      return jsonResponse(
        { error: 'Only the church workspace owner can manage workspace members.' },
        403
      );
    }

    if (!entitlement.hasAccess) {
      return jsonResponse(
        { error: 'Active Promise Verse Premium subscription required to manage workspace team members.' },
        403
      );
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { email?: unknown };
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ error: 'Please enter a valid team member email address.' }, 400);
      }

      const existing = await store.listWorkspaceMembers(workspace.id);
      if (existing.length >= 25 && !existing.some((m) => m.email.toLowerCase() === email)) {
        return jsonResponse({ error: 'Workspace team member limit (25) reached.' }, 400);
      }

      const added = await store.addWorkspaceMember({
        workspaceId: workspace.id,
        email,
        invitedByUid: user.uid,
      });
      const members = await store.listWorkspaceMembers(workspace.id);
      return jsonResponse({ member: added, members }, 200);
    }

    if (request.method === 'DELETE') {
      const url = new URL(request.url);
      let memberId = url.searchParams.get('id') || '';
      if (!memberId) {
        const body = (await request.json().catch(() => ({}))) as { memberId?: unknown };
        memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
      }
      if (!memberId) {
        return jsonResponse({ error: 'Missing memberId' }, 400);
      }

      await store.removeWorkspaceMember({ workspaceId: workspace.id, memberId });
      const members = await store.listWorkspaceMembers(workspace.id);
      return jsonResponse({ members }, 200);
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        {
          error:
            'Promise Verse Premium database tables are not initialized yet. Please run supabase/migrations/20261122_promise_verse_premium.sql in your Supabase SQL Editor.',
          code: 'DB_SCHEMA_MISSING',
        },
        503
      );
    }
    console.error('Workspace members error:', formatErrorMessage(err));
    return jsonResponse({ error: err?.message || 'Workspace operation failed' }, 500);
  }
}

export async function handlePromiseVerses(
  request: Request,
  env: BackendEnv,
  deps?: HandlerDeps
): Promise<Response> {
  const { authenticate, store, nowMs } = resolveDependencies(env, deps);

  let user: VerifiedFirebaseUser | null = null;
  try {
    user = await authenticate(request, env);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Invalid authentication token' }, 401);
  }

  if (!user) {
    return jsonResponse(
      { error: 'Please sign in to access Promise Verse Premium.', code: 'AUTH_REQUIRED' },
      401
    );
  }

  if (!store.isConfigured()) {
    return jsonResponse(
      { error: 'Promise Verse Premium storage is not configured on this server.' },
      503
    );
  }

  try {
    const workspace = await store.resolveWorkspaceForUser(user);
    if (!workspace) {
      return jsonResponse(
        {
          error: 'Promise Verse Premium subscription required.',
          code: 'PREMIUM_REQUIRED',
        },
        403
      );
    }

    const subscription = await store.getLatestSubscriptionForWorkspace(workspace.id);
    const entitlement = computeEntitlementState(subscription, nowMs());
    if (!entitlement.hasAccess) {
      return jsonResponse(
        {
          error: 'Active Promise Verse Premium subscription required.',
          code: 'PREMIUM_REQUIRED',
          status: entitlement.status,
        },
        403
      );
    }

    if (request.method === 'GET') {
      const verses = await store.listPromiseVerses(workspace.id);
      return jsonResponse({ verses }, 200);
    }

    if (request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        items?: Array<{
          title?: unknown;
          reference?: unknown;
          month?: unknown;
          imageUrl?: unknown;
        }>;
        title?: unknown;
        reference?: unknown;
        month?: unknown;
        imageUrl?: unknown;
      };

      const rawItems = Array.isArray(body.items)
        ? body.items
        : body.imageUrl
          ? [
              {
                title: body.title,
                reference: body.reference,
                month: body.month,
                imageUrl: body.imageUrl,
              },
            ]
          : [];

      if (rawItems.length === 0 || rawItems.length > 20) {
        return jsonResponse(
          { error: 'Provide between 1 and 20 Promise Verse images per upload.' },
          400
        );
      }

      const validItems = [];
      for (const raw of rawItems) {
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
        const reference = typeof raw.reference === 'string' ? raw.reference.trim().slice(0, 120) : '';
        const month = typeof raw.month === 'string' ? raw.month.trim().slice(0, 80) : '';
        const imageUrl = typeof raw.imageUrl === 'string' ? raw.imageUrl.trim() : '';

        if (!title || !isValidImageSource(imageUrl)) {
          return jsonResponse(
            { error: 'Each Promise Verse needs a title and a valid JPG/PNG/WebP image or HTTPS URL.' },
            400
          );
        }
        validItems.push({ title, reference, month, imageUrl });
      }

      const created = await store.createPromiseVerses({
        workspaceId: workspace.id,
        submittedByUid: user.uid,
        items: validItems,
      });
      const verses = await store.listPromiseVerses(workspace.id);
      return jsonResponse({ created, verses }, 201);
    }

    if (request.method === 'PATCH') {
      const body = (await request.json().catch(() => ({}))) as {
        action?: unknown;
        orderedIds?: unknown;
        id?: unknown;
        title?: unknown;
        reference?: unknown;
        month?: unknown;
      };

      if (body.action === 'reorder' && Array.isArray(body.orderedIds)) {
        const orderedIds = body.orderedIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
        if (orderedIds.length === 0) {
          return jsonResponse({ error: 'orderedIds array is required' }, 400);
        }
        const verses = await store.reorderPromiseVerses({
          workspaceId: workspace.id,
          orderedIds,
        });
        return jsonResponse({ verses }, 200);
      }

      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        return jsonResponse({ error: 'Missing Promise Verse id' }, 400);
      }

      const updated = await store.updatePromiseVerse({
        workspaceId: workspace.id,
        id,
        title: typeof body.title === 'string' ? body.title.trim().slice(0, 140) : undefined,
        reference: typeof body.reference === 'string' ? body.reference.trim().slice(0, 120) : undefined,
        month: typeof body.month === 'string' ? body.month.trim().slice(0, 80) : undefined,
      });
      if (!updated) {
        return jsonResponse({ error: 'Promise Verse not found' }, 404);
      }
      const verses = await store.listPromiseVerses(workspace.id);
      return jsonResponse({ updated, verses }, 200);
    }

    if (request.method === 'DELETE') {
      const url = new URL(request.url);
      let id = url.searchParams.get('id') || '';
      if (!id) {
        const body = (await request.json().catch(() => ({}))) as { id?: unknown };
        id = typeof body.id === 'string' ? body.id.trim() : '';
      }
      if (!id) {
        return jsonResponse({ error: 'Missing Promise Verse id' }, 400);
      }

      const deleted = await store.deletePromiseVerse({ workspaceId: workspace.id, id });
      if (!deleted) {
        return jsonResponse({ error: 'Promise Verse not found' }, 404);
      }
      const verses = await store.listPromiseVerses(workspace.id);
      return jsonResponse({ verses }, 200);
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
  } catch (err: any) {
    if (isMissingSchemaError(err)) {
      return jsonResponse(
        {
          error:
            'Promise Verse Premium database tables are not initialized yet. Please run supabase/migrations/20261122_promise_verse_premium.sql in your Supabase SQL Editor.',
          code: 'DB_SCHEMA_MISSING',
        },
        503
      );
    }
    console.error('Promise verses handler error:', formatErrorMessage(err));
    return jsonResponse({ error: err?.message || 'Failed to manage Promise Verses' }, 500);
  }
}

export function extractBillingPlanFromRequestBody(raw: { plan?: BillingPlan }): BillingPlan | null {
  return raw.plan === 'monthly' || raw.plan === 'annual' ? raw.plan : null;
}
