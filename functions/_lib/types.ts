import type {
  BillingPlan,
  SubscriptionRecord,
  WorkspaceMemberRecord,
  WorkspaceSummary,
} from '../../src/lib/premiumLifecycle';

export interface BackendEnv {
  DODO_PAYMENTS_API_KEY?: string;
  DODO_PAYMENTS_WEBHOOK_KEY?: string;
  DODO_PAYMENTS_ENVIRONMENT?: string;
  DODO_MONTHLY_PRODUCT_ID?: string;
  DODO_ANNUAL_PRODUCT_ID?: string;
  DODO_RETURN_URL?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  FIREBASE_PROJECT_ID?: string;
  VITE_PROMISE_MONTHLY_PRICE_INR?: string;
  VITE_PROMISE_ANNUAL_PRICE_INR?: string;
  ASSETS?: {
    fetch: (input: Request | string) => Promise<Response>;
  };
}

export interface PagesContext {
  request: Request;
  env: BackendEnv;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export interface StoredPromiseVerse {
  id: string;
  workspaceId: string;
  title: string;
  reference: string;
  month: string;
  imageUrl: string;
  sortOrder: number;
  submittedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateCheckoutResult {
  checkoutUrl: string;
  sessionId: string;
  plan: BillingPlan;
  productId: string;
}

export interface CustomerPortalResult {
  portalUrl: string;
}

export interface DodoGateway {
  isCheckoutConfigured(): { ok: boolean; missing: string[] };
  isWebhookConfigured(): boolean;
  resolveProductId(plan: BillingPlan): string | null;
  createCheckoutSession(params: {
    plan: BillingPlan;
    productId: string;
    customerEmail: string | null;
    customerName: string | null;
    returnUrl: string;
    workspaceId: string;
    firebaseUid: string;
  }): Promise<CreateCheckoutResult>;
  createCustomerPortalSession(params: {
    customerId: string;
    returnUrl: string;
  }): Promise<CustomerPortalResult>;
  verifyWebhook(
    rawBody: string,
    headers: Record<string, string>
  ): Record<string, unknown>;
}

export interface PremiumStore {
  isConfigured(): boolean;
  resolveWorkspaceForUser(user: VerifiedFirebaseUser): Promise<WorkspaceSummary | null>;
  ensureOwnerWorkspace(user: VerifiedFirebaseUser): Promise<WorkspaceSummary>;
  getLatestSubscriptionForWorkspace(workspaceId: string): Promise<SubscriptionRecord | null>;
  findSubscriptionByDodoIds(params: {
    dodoSubscriptionId?: string | null;
    dodoCheckoutSessionId?: string | null;
    workspaceId?: string | null;
  }): Promise<SubscriptionRecord | null>;
  upsertSubscription(record: SubscriptionRecord): Promise<SubscriptionRecord>;
  hasWebhookEvent(webhookId: string): Promise<boolean>;
  recordWebhookEvent(params: {
    webhookId: string;
    eventType: string;
    dodoSubscriptionId?: string | null;
    dodoPaymentId?: string | null;
    payload: unknown;
  }): Promise<boolean>;
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]>;
  addWorkspaceMember(params: {
    workspaceId: string;
    email: string;
    invitedByUid: string;
  }): Promise<WorkspaceMemberRecord>;
  removeWorkspaceMember(params: {
    workspaceId: string;
    memberId: string;
  }): Promise<void>;
  listPromiseVerses(workspaceId: string): Promise<StoredPromiseVerse[]>;
  createPromiseVerses(params: {
    workspaceId: string;
    submittedByUid: string;
    items: Array<{
      title: string;
      reference: string;
      month: string;
      imageUrl: string;
    }>;
  }): Promise<StoredPromiseVerse[]>;
  updatePromiseVerse(params: {
    workspaceId: string;
    id: string;
    title?: string;
    reference?: string;
    month?: string;
    sortOrder?: number;
  }): Promise<StoredPromiseVerse | null>;
  reorderPromiseVerses(params: {
    workspaceId: string;
    orderedIds: string[];
  }): Promise<StoredPromiseVerse[]>;
  deletePromiseVerse(params: {
    workspaceId: string;
    id: string;
  }): Promise<boolean>;
}
