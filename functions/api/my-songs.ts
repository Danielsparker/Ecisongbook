import { handleMySongs } from '../_lib/songbookHandlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = (context: PagesContext) =>
  handleMySongs(context.request, context.env);
