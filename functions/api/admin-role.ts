import { handleGetAdminRole } from '../_lib/songbookHandlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = (context: PagesContext) =>
  handleGetAdminRole(context.request, context.env);
