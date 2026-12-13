import { handleExternalSongs } from '../_lib/songbookHandlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = (context: PagesContext) =>
  handleExternalSongs(context.request, context.env);
