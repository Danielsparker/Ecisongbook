import { handleGetPremiumStatus } from '../_lib/handlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handleGetPremiumStatus(context.request, context.env);
};
