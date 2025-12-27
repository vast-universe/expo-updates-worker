import type { Env } from './types';
import { handleManifest } from './handlers/manifest';
import { handleAssets } from './handlers/assets';
import { json, notFound } from './utils/response';

export type { Env };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      // Health check
      if (pathname === '/' || pathname === '/health') {
        return new Response('ok', {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }

      // Manifest endpoint
      if (pathname === '/api/manifest') {
        if (request.method !== 'GET') {
          return json({ error: 'Expected GET.' }, 405);
        }
        return handleManifest(request, env);
      }

      // Assets endpoint
      if (pathname === '/api/assets') {
        if (request.method !== 'GET') {
          return json({ error: 'Expected GET.' }, 405);
        }
        return handleAssets(request, env);
      }

      return notFound();
    } catch (error: unknown) {
      console.error('Unhandled error:', error);
      const message = error instanceof Error ? error.message : String(error);
      return json({ error: message }, 500);
    }
  },
};
