import { auth } from '../lib/firebase';
import {
  getPlanConfigs,
  type BillingPlan,
  type PremiumStatusResponse,
  type WorkspaceMemberRecord,
} from '../lib/premiumLifecycle';
import type { PromiseVerse } from '../types';

export function getDefaultClientPlans() {
  return getPlanConfigs({
    monthlyPriceInr: import.meta.env.VITE_PROMISE_MONTHLY_PRICE_INR,
    annualPriceInr: import.meta.env.VITE_PROMISE_ANNUAL_PRICE_INR,
  });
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
    throw new Error('Please sign in with Google to continue.');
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
      (response.status === 405
        ? 'Request failed (405): API endpoint rejected this request. Ensure the latest Cloudflare Worker/Functions deployment is live.'
        : `Request failed (${response.status})`);
    const err = new Error(message) as Error & { status?: number; code?: string };
    err.status = response.status;
    if (payload && typeof payload.code === 'string') {
      err.code = payload.code;
    }
    throw err;
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('Checkout API returned an unexpected response. Please verify backend deployment.');
  }

  return payload as T;
}

export const premiumService = {
  async getPremiumStatus(): Promise<PremiumStatusResponse> {
    const headers = await getOptionalAuthHeaders();
    const res = await fetch('/api/premium-status', {
      method: 'GET',
      headers,
    });
    return parseJsonOrThrow<PremiumStatusResponse>(res);
  },

  async createCheckoutSession(plan: BillingPlan): Promise<{
    checkoutUrl: string;
    sessionId: string;
    plan: BillingPlan;
  }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/create-checkout-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ plan }),
    });
    return parseJsonOrThrow(res);
  },

  async createCustomerPortalSession(): Promise<{ portalUrl: string }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/customer-portal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({}),
    });
    return parseJsonOrThrow(res);
  },

  async listWorkspaceMembers(): Promise<{ members: WorkspaceMemberRecord[] }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/workspace-members', {
      method: 'GET',
      headers,
    });
    return parseJsonOrThrow(res);
  },

  async addWorkspaceMember(email: string): Promise<{ members: WorkspaceMemberRecord[] }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/workspace-members', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ email }),
    });
    return parseJsonOrThrow(res);
  },

  async removeWorkspaceMember(memberId: string): Promise<{ members: WorkspaceMemberRecord[] }> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch(`/api/workspace-members?id=${encodeURIComponent(memberId)}`, {
      method: 'DELETE',
      headers,
    });
    return parseJsonOrThrow(res);
  },

  async listPromiseVerses(): Promise<PromiseVerse[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/promise-verses', {
      method: 'GET',
      headers,
    });
    const data = await parseJsonOrThrow<{ verses: PromiseVerse[] }>(res);
    return data.verses || [];
  },

  async createPromiseVerses(
    items: Array<{ title: string; reference: string; month: string; imageUrl: string }>
  ): Promise<PromiseVerse[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/promise-verses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ items }),
    });
    const data = await parseJsonOrThrow<{ verses: PromiseVerse[] }>(res);
    return data.verses || [];
  },

  async updatePromiseVerse(params: {
    id: string;
    title: string;
    reference: string;
    month: string;
  }): Promise<PromiseVerse[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/promise-verses', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(params),
    });
    const data = await parseJsonOrThrow<{ verses: PromiseVerse[] }>(res);
    return data.verses || [];
  },

  async reorderPromiseVerses(orderedIds: string[]): Promise<PromiseVerse[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch('/api/promise-verses', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ action: 'reorder', orderedIds }),
    });
    const data = await parseJsonOrThrow<{ verses: PromiseVerse[] }>(res);
    return data.verses || [];
  },

  async deletePromiseVerse(id: string): Promise<PromiseVerse[]> {
    const headers = await getRequiredAuthHeaders();
    const res = await fetch(`/api/promise-verses?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    const data = await parseJsonOrThrow<{ verses: PromiseVerse[] }>(res);
    return data.verses || [];
  },
};
