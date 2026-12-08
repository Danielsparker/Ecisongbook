import { handleCreateCustomerPortal } from '../_lib/handlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handleCreateCustomerPortal(context.request, context.env);
};
