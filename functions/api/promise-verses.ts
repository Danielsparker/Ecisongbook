import { handlePromiseVerses } from '../_lib/handlers';
import type { PagesContext } from '../_lib/types';

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handlePromiseVerses(context.request, context.env);
};
