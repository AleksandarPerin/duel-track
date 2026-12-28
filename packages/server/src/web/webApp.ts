import { existsSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';

// The route static files are served on. They are read from disk only, so they
// don't count towards the per-address limit that protects the API.
export const WEB_APP_ROUTE = '/*';

// Everything the app loads comes from its own address. No inline scripts, so
// text typed by a user can never run as one.
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  // Sign-up links contain a secret: never tell another site about them.
  'referrer-policy': 'same-origin',
};

export function addSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onRequest', async (_request, reply) => {
    reply.headers(SECURITY_HEADERS);
  });
}

// Serves the built client from `dir`. In development Vite does that instead.
export async function serveWebApp(app: FastifyInstance, dir: string): Promise<void> {
  const root = path.resolve(dir);
  if (!existsSync(path.join(root, 'index.html'))) {
    throw new Error(`CLIENT_DIST: no index.html in ${root}; build the client first`);
  }

  await app.register(fastifyStatic, {
    root,
    dotfiles: 'ignore',
    cacheControl: false, // set below
    setHeaders(reply, file) {
      // Vite puts a hash of the content in the names of files in assets/.
      // Everything else keeps its name between releases: check each time.
      const hashed = path.relative(root, file).startsWith(`assets${path.sep}`);
      reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

// Addresses such as /t/<id> exist only inside the app: opening one gets the
// app, where it is served. Anything else unknown (API calls, old script files)
// is a 404. Fastify's own handler would write the full address, with any
// sign-up token in it, to the log.
export function handleUnknownAddresses(app: FastifyInstance, servesWebApp: boolean): void {
  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split('?')[0]!;
    const isPage = (request.method === 'GET' || request.method === 'HEAD')
      && pathname !== '/api' && !pathname.startsWith('/api/')
      && !pathname.includes('.'); // a file
    if (servesWebApp && isPage) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'NOT_FOUND' });
  });
}
