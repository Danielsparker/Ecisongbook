export type BillingPlan = 'monthly' | 'annual';

export type SubscriptionStatus =
  | 'none'
  | 'pending'
  | 'active'
  | 'renewed'
  | 'cancelled'
  | 'on_hold'
  | 'failed'
  | 'expired'
  | 'refunded';

export interface PlanPricingConfig {
  id: BillingPlan;
  name: string;
  priceInr: number;
  currency: 'INR';
  intervalLabel: string;
  billingCycleShort: string;
  description: string;
  recommended: boolean;
  badgeText?: string;
  savingsText?: string;
  regularAnnualInr?: number;
  savingsInr?: number;
}

export const PROMISE_VERSE_PRODUCT_NAME = 'Tamil Worship Lyrics – Promise Verse Premium';
export const PROMISE_VERSE_PRODUCT_DESCRIPTION =
  'Unlock image-based Bible promise presentations for your church. Upload, organize and present your favourite promise verse images on projectors and TV screens.';

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
}

export function getPlanConfigs(env?: {
  monthlyPriceInr?: string;
  annualPriceInr?: string;
}): Record<BillingPlan, PlanPricingConfig> {
  const monthlyPriceInr = parsePositiveInt(env?.monthlyPriceInr, 99);
  const annualPriceInr = parsePositiveInt(env?.annualPriceInr, 999);
  const regularAnnualInr = monthlyPriceInr * 12;
  const savingsInr = Math.max(0, regularAnnualInr - annualPriceInr);

  return {
    monthly: {
      id: 'monthly',
      name: 'Monthly Premium',
      priceInr: monthlyPriceInr,
      currency: 'INR',
      intervalLabel: 'Every month',
      billingCycleShort: '/ month',
      description: 'Flexible month-to-month access for your church media team.',
      recommended: false,
    },
    annual: {
      id: 'annual',
      name: 'Annual Premium',
      priceInr: annualPriceInr,
      currency: 'INR',
      intervalLabel: 'Every year',
      billingCycleShort: '/ year',
      description: 'Full year of Promise Verse projection across your church workspace.',
      recommended: true,
      badgeText: 'Best Value',
      regularAnnualInr,
      savingsInr,
      savingsText:
        savingsInr > 0
          ? `Save ₹${savingsInr.toLocaleString('en-IN')} annually vs ₹${regularAnnualInr.toLocaleString('en-IN')}`
          : undefined,
    },
  };
}

export interface SubscriptionRecord {
  id?: string;
  workspaceId: string;
  userUid: string;
  userEmail?: string | null;
  dodoCustomerId?: string | null;
  dodoSubscriptionId?: string | null;
  dodoProductId?: string | null;
  dodoCheckoutSessionId?: string | null;
  billingPlan: BillingPlan;
  status: Exclude<SubscriptionStatus, 'none'>;
  currency: 'INR';
  amountInr: number;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtNextBillingDate?: boolean;
  cancelledAt?: string | null;
  expiresAt?: string | null;
  lastPaymentId?: string | null;
  lastPaymentStatus?: string | null;
  lastPaymentAt?: string | null;
  metadata?: Record<string, string>;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkspaceMemberRecord {
  id: string;
  workspaceId: string;
  userUid?: string | null;
  email: string;
  role: 'owner' | 'member';
  createdAt?: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  ownerUid: string;
  ownerEmail?: string | null;
  userRole: 'owner' | 'member';
}

export interface EntitlementEvaluation {
  hasAccess: boolean;
  status: SubscriptionStatus;
  isCancelledButActive: boolean;
  isPending: boolean;
  effectivePeriodEnd: string | null;
  accessReason:
    | 'active_subscription'
    | 'cancelled_grace_period'
    | 'pending_payment'
    | 'cancelled_expired'
    | 'expired'
    | 'on_hold'
    | 'payment_failed'
    | 'refunded'
    | 'no_subscription';
}

function parseIsoMs(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Computes real Promise Verse Premium entitlement purely from verified subscription state.
 * Never trusts client flags or redirect query params.
 */
export function computeEntitlementState(
  sub: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): EntitlementEvaluation {
  if (!sub) {
    return {
      hasAccess: false,
      status: 'none',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd: null,
      accessReason: 'no_subscription',
    };
  }

  const effectivePeriodEnd = sub.expiresAt || sub.currentPeriodEnd || null;
  const endMs = parseIsoMs(effectivePeriodEnd);

  if (sub.status === 'refunded') {
    return {
      hasAccess: false,
      status: 'refunded',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'refunded',
    };
  }

  if (sub.status === 'expired') {
    return {
      hasAccess: false,
      status: 'expired',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'expired',
    };
  }

  if (sub.status === 'failed') {
    return {
      hasAccess: false,
      status: 'failed',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'payment_failed',
    };
  }

  if (sub.status === 'on_hold') {
    return {
      hasAccess: false,
      status: 'on_hold',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'on_hold',
    };
  }

  if (sub.status === 'pending') {
    return {
      hasAccess: false,
      status: 'pending',
      isCancelledButActive: false,
      isPending: true,
      effectivePeriodEnd,
      accessReason: 'pending_payment',
    };
  }

  if (sub.status === 'cancelled') {
    // Keep access until the paid period ends if we have a future expiry/period end
    if (endMs !== null && nowMs < endMs) {
      return {
        hasAccess: true,
        status: 'cancelled',
        isCancelledButActive: true,
        isPending: false,
        effectivePeriodEnd,
        accessReason: 'cancelled_grace_period',
      };
    }
    return {
      hasAccess: false,
      status: 'cancelled',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'cancelled_expired',
    };
  }

  // status === 'active' | 'renewed'
  const scheduledToCancel = Boolean(sub.cancelAtNextBillingDate || sub.cancelledAt);
  if (scheduledToCancel && endMs !== null && nowMs >= endMs) {
    return {
      hasAccess: false,
      status: 'cancelled',
      isCancelledButActive: false,
      isPending: false,
      effectivePeriodEnd,
      accessReason: 'cancelled_expired',
    };
  }

  return {
    hasAccess: true,
    status: sub.status,
    isCancelledButActive: scheduledToCancel && (endMs === null || nowMs < endMs),
    isPending: false,
    effectivePeriodEnd,
    accessReason: scheduledToCancel ? 'cancelled_grace_period' : 'active_subscription',
  };
}

export interface DodoWebhookEventPayload {
  type?: string;
  business_id?: string;
  timestamp?: string;
  data?: {
    payload_type?: string;
    subscription_id?: string | null;
    payment_id?: string | null;
    refund_id?: string | null;
    product_id?: string | null;
    status?: string | null;
    currency?: string | null;
    recurring_pre_tax_amount?: number | null;
    total_amount?: number | null;
    previous_billing_date?: string | null;
    next_billing_date?: string | null;
    cancelled_at?: string | null;
    expires_at?: string | null;
    cancel_at_next_billing_date?: boolean | null;
    metadata?: Record<string, string> | null;
    customer?: {
      customer_id?: string | null;
      email?: string | null;
      name?: string | null;
    } | null;
  };
}

export interface ProductPlanMapping {
  monthlyProductId?: string;
  annualProductId?: string;
  monthlyPriceInr?: number;
  annualPriceInr?: number;
}

export function resolvePlanFromProductId(
  productId: string | null | undefined,
  mapping: ProductPlanMapping,
  fallbackPlan: BillingPlan = 'monthly'
): BillingPlan {
  if (productId && mapping.annualProductId && productId === mapping.annualProductId) {
    return 'annual';
  }
  if (productId && mapping.monthlyProductId && productId === mapping.monthlyProductId) {
    return 'monthly';
  }
  return fallbackPlan;
}

/**
 * Pure reducer translating a cryptographically verified Dodo Payments webhook event
 * into the updated SubscriptionRecord state.
 */
export function applyDodoWebhookEvent(
  existingSub: SubscriptionRecord | null,
  event: DodoWebhookEventPayload,
  mapping: ProductPlanMapping,
  nowIso: string = new Date().toISOString()
): SubscriptionRecord | null {
  const eventType = String(event.type || '').trim();
  const data = event.data || {};
  const metadata = data.metadata || {};

  const workspaceId = existingSub?.workspaceId || metadata.workspace_id || '';
  const userUid = existingSub?.userUid || metadata.firebase_uid || '';
  if (!workspaceId || !userUid) {
    // Cannot bind an unlinked webhook event cleanly without workspace/user identity
    return null;
  }

  const productId = data.product_id || existingSub?.dodoProductId || null;
  const metaPlan =
    metadata.billing_plan === 'annual' || metadata.billing_plan === 'monthly'
      ? metadata.billing_plan
      : undefined;
  const billingPlan = resolvePlanFromProductId(
    productId,
    mapping,
    existingSub?.billingPlan || metaPlan || 'monthly'
  );
  const amountInr =
    billingPlan === 'annual' ? mapping.annualPriceInr ?? 999 : mapping.monthlyPriceInr ?? 99;

  const base: SubscriptionRecord = {
    ...(existingSub || {}),
    workspaceId,
    userUid,
    userEmail: data.customer?.email || existingSub?.userEmail || null,
    dodoCustomerId: data.customer?.customer_id || existingSub?.dodoCustomerId || null,
    dodoSubscriptionId: data.subscription_id || existingSub?.dodoSubscriptionId || null,
    dodoProductId: productId,
    dodoCheckoutSessionId: existingSub?.dodoCheckoutSessionId || null,
    billingPlan,
    status: existingSub?.status || 'pending',
    currency: 'INR',
    amountInr,
    currentPeriodStart: data.previous_billing_date ?? existingSub?.currentPeriodStart ?? null,
    currentPeriodEnd:
      data.next_billing_date ?? data.expires_at ?? existingSub?.currentPeriodEnd ?? null,
    cancelAtNextBillingDate:
      data.cancel_at_next_billing_date ?? existingSub?.cancelAtNextBillingDate ?? false,
    cancelledAt: data.cancelled_at ?? existingSub?.cancelledAt ?? null,
    expiresAt: data.expires_at ?? existingSub?.expiresAt ?? null,
    lastPaymentId: data.payment_id ?? existingSub?.lastPaymentId ?? null,
    lastPaymentStatus: existingSub?.lastPaymentStatus ?? null,
    lastPaymentAt: existingSub?.lastPaymentAt ?? null,
    metadata: { ...(existingSub?.metadata || {}), ...(metadata || {}) },
    updatedAt: nowIso,
  };

  switch (eventType) {
    case 'subscription.active':
      return {
        ...base,
        status: 'active',
        cancelAtNextBillingDate: Boolean(data.cancel_at_next_billing_date),
        cancelledAt: data.cancelled_at || null,
        expiresAt: data.expires_at || base.expiresAt || null,
        currentPeriodStart: data.previous_billing_date || base.currentPeriodStart || nowIso,
        currentPeriodEnd: data.next_billing_date || data.expires_at || base.currentPeriodEnd || null,
      };

    case 'subscription.renewed':
      return {
        ...base,
        status: 'renewed',
        cancelAtNextBillingDate: Boolean(data.cancel_at_next_billing_date),
        currentPeriodStart: data.previous_billing_date || nowIso,
        currentPeriodEnd: data.next_billing_date || data.expires_at || base.currentPeriodEnd || null,
        expiresAt: data.expires_at || null,
        lastPaymentStatus: 'succeeded',
        lastPaymentAt: nowIso,
      };

    case 'subscription.cancelled':
      return {
        ...base,
        status: 'cancelled',
        cancelAtNextBillingDate: true,
        cancelledAt: data.cancelled_at || nowIso,
        expiresAt: data.expires_at || data.next_billing_date || base.currentPeriodEnd || base.expiresAt || nowIso,
        currentPeriodEnd: data.next_billing_date || data.expires_at || base.currentPeriodEnd || null,
      };

    case 'subscription.expired':
      return {
        ...base,
        status: 'expired',
        expiresAt: data.expires_at || nowIso,
      };

    case 'subscription.on_hold':
      return {
        ...base,
        status: 'on_hold',
      };

    case 'subscription.failed':
      return {
        ...base,
        status: 'failed',
        lastPaymentStatus: 'failed',
      };

    case 'subscription.updated': {
      const mappedStatus = mapRawDodoStatus(data.status, base.status);
      return {
        ...base,
        status: mappedStatus,
        cancelAtNextBillingDate:
          data.cancel_at_next_billing_date ?? base.cancelAtNextBillingDate ?? false,
      };
    }

    case 'payment.succeeded':
      return {
        ...base,
        // Keep active/renewed if already active; do not downgrade cancelled grace unless renewed
        status:
          base.status === 'pending' || base.status === 'on_hold' || base.status === 'failed'
            ? 'active'
            : base.status,
        lastPaymentId: data.payment_id || base.lastPaymentId || null,
        lastPaymentStatus: 'succeeded',
        lastPaymentAt: nowIso,
      };

    case 'payment.failed': {
      // Do NOT activate a pending subscription; for existing subscriptions mark failed/on_hold unless cancelled grace
      const nextStatus: SubscriptionRecord['status'] =
        base.status === 'pending'
          ? 'failed'
          : base.status === 'active' || base.status === 'renewed'
            ? 'on_hold'
            : base.status;
      return {
        ...base,
        status: nextStatus,
        lastPaymentId: data.payment_id || base.lastPaymentId || null,
        lastPaymentStatus: 'failed',
        lastPaymentAt: nowIso,
      };
    }

    case 'refund.succeeded':
      return {
        ...base,
        status: 'refunded',
        expiresAt: nowIso,
        lastPaymentStatus: 'refunded',
        lastPaymentAt: nowIso,
      };

    default:
      return base;
  }
}

function mapRawDodoStatus(
  raw: string | null | undefined,
  fallback: SubscriptionRecord['status']
): SubscriptionRecord['status'] {
  switch (String(raw || '').toLowerCase()) {
    case 'active':
      return 'active';
    case 'pending':
      return 'pending';
    case 'cancelled':
      return 'cancelled';
    case 'on_hold':
      return 'on_hold';
    case 'failed':
      return 'failed';
    case 'expired':
      return 'expired';
    default:
      return fallback;
  }
}

export interface PremiumStatusResponse {
  authenticated: boolean;
  hasAccess: boolean;
  isConfigured: boolean;
  setupIssue?: 'database_schema_missing' | 'billing_env_missing';
  workspace: WorkspaceSummary | null;
  subscription: SubscriptionRecord | null;
  entitlement: EntitlementEvaluation;
  members: WorkspaceMemberRecord[];
  plans: {
    monthly: PlanPricingConfig;
    annual: PlanPricingConfig;
  };
}
