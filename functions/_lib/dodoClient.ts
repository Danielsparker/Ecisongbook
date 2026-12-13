import DodoPayments from 'dodopayments';
import { Webhook } from 'standardwebhooks';
import type { BillingPlan } from '../../src/lib/premiumLifecycle';
import type { BackendEnv, CreateCheckoutResult, CustomerPortalResult, DodoGateway } from './types';

function resolveDodoEnvironment(raw?: string): 'test_mode' | 'live_mode' {
  const normalized = (raw || '').trim().toLowerCase();
  return normalized === 'live_mode' || normalized === 'live' ? 'live_mode' : 'test_mode';
}

export function createDodoGateway(env: BackendEnv): DodoGateway {
  const apiKey = (env.DODO_PAYMENTS_API_KEY || '').trim();
  const webhookKey = (env.DODO_PAYMENTS_WEBHOOK_KEY || '').trim();
  const environment = resolveDodoEnvironment(env.DODO_PAYMENTS_ENVIRONMENT);
  const monthlyProductId = (env.DODO_MONTHLY_PRODUCT_ID || '').trim();
  const annualProductId = (env.DODO_ANNUAL_PRODUCT_ID || '').trim();

  const createClient = () => {
    if (!apiKey) {
      throw new Error('DODO_PAYMENTS_API_KEY is not configured');
    }
    return new DodoPayments({
      bearerToken: apiKey,
      environment,
    });
  };

  return {
    isCheckoutConfigured() {
      const missing: string[] = [];
      if (!apiKey) missing.push('DODO_PAYMENTS_API_KEY');
      if (!monthlyProductId) missing.push('DODO_MONTHLY_PRODUCT_ID');
      if (!annualProductId) missing.push('DODO_ANNUAL_PRODUCT_ID');
      return { ok: missing.length === 0, missing };
    },

    isWebhookConfigured() {
      return Boolean(webhookKey);
    },

    resolveProductId(plan: BillingPlan): string | null {
      if (plan === 'monthly') return monthlyProductId || null;
      if (plan === 'annual') return annualProductId || null;
      return null;
    },

    async createCheckoutSession({
      plan,
      productId,
      customerEmail,
      customerName,
      returnUrl,
      workspaceId,
      firebaseUid,
    }): Promise<CreateCheckoutResult> {
      const client = createClient();
      const cleanEmail = (customerEmail || '').trim();
      const cleanName = (customerName || '').trim();
      const session = await client.checkoutSessions.create({
        product_cart: [{ product_id: productId, quantity: 1 }],
        billing_currency: 'INR',
        ...(cleanEmail
          ? {
              customer: {
                email: cleanEmail,
                name: cleanName || cleanEmail.split('@')[0],
              },
            }
          : {}),
        return_url: returnUrl,
        metadata: {
          workspace_id: workspaceId,
          firebase_uid: firebaseUid,
          billing_plan: plan,
          product_name: 'Tamil Worship Lyrics - Promise Verse Premium',
        },
      });

      if (!session.checkout_url || !session.session_id) {
        throw new Error('Dodo Payments did not return a checkout URL');
      }

      return {
        checkoutUrl: session.checkout_url,
        sessionId: session.session_id,
        plan,
        productId,
      };
    },

    async createCustomerPortalSession({
      customerId,
      returnUrl,
    }): Promise<CustomerPortalResult> {
      const client = createClient();
      const portal = await client.customers.customerPortal.create(customerId, {
        return_url: returnUrl,
      });
      if (!portal.link) {
        throw new Error('Dodo Payments did not return a Customer Portal link');
      }
      return { portalUrl: portal.link };
    },

    verifyWebhook(rawBody: string, headers: Record<string, string>): Record<string, unknown> {
      if (!webhookKey) {
        throw new Error('DODO_PAYMENTS_WEBHOOK_KEY is not configured');
      }
      const wh = new Webhook(webhookKey);
      const verified = wh.verify(rawBody, {
        'webhook-id': headers['webhook-id'] || '',
        'webhook-timestamp': headers['webhook-timestamp'] || '',
        'webhook-signature': headers['webhook-signature'] || '',
      });
      return verified as Record<string, unknown>;
    },
  };
}
