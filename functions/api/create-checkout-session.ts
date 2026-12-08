import { handleCreateCheckoutSession } from '../_lib/handlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handleCreateCheckoutSession(context.request, context.env);
};
