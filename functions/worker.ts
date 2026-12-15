import {
  handleCreateCheckoutSession,
  handleCreateCustomerPortal,
  handleDodoWebhook,
  handleGetPremiumStatus,
  handlePromiseVerses,
  handleWorkspaceMembers,
} from './_lib/handlers';
import {
  handleExternalSongs,
  handleGetAdminRole,
  handleMySongs,
} from './_lib/songbookHandlers';
import type { BackendEnv } from './_lib/types';

function jsonNotFound(message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function normalizePathname(rawUrl: string): string {
  const pathname = new URL(rawUrl).pathname.replace(/\/+$/, '');
  return pathname === '' ? '/' : pathname;
}

export async function handleWorkerRequest(request: Request, env: BackendEnv): Promise<Response> {
  const pathname = normalizePathname(request.url);

  if (pathname === '/api/premium-status') {
    return handleGetPremiumStatus(request, env);
  }
  if (pathname === '/api/create-checkout-session') {
    return handleCreateCheckoutSession(request, env);
  }
  if (pathname === '/api/dodo-webhook') {
    return handleDodoWebhook(request, env);
  }
  if (pathname === '/api/customer-portal') {
    return handleCreateCustomerPortal(request, env);
  }
  if (pathname === '/api/workspace-members') {
    return handleWorkspaceMembers(request, env);
  }
  if (pathname === '/api/promise-verses') {
    return handlePromiseVerses(request, env);
  }
  if (pathname === '/api/admin-role') {
    return handleGetAdminRole(request, env);
  }
  if (pathname === '/api/my-songs') {
    return handleMySongs(request, env);
  }
  if (pathname === '/api/external-songs') {
    return handleExternalSongs(request, env);
  }

  if (pathname.startsWith('/api/')) {
    return jsonNotFound('API route not found');
  }

  if (env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  return jsonNotFound('Asset binding unavailable');
}

export default {
  fetch(request: Request, env: BackendEnv): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
};
