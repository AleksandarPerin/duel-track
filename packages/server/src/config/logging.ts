import type { FastifyRequest } from 'fastify';

// What a request's address may show in the log. Sign-up links carry a secret
// token in the path; query strings carry others (a redirect back to such a
// link, Google's sign-in code).
export function logUrl(url: string): string {
  return url.split('?')[0]!.replace(/^((?:\/+api\/+public)?\/+register\/+)[^/]+/i, '$1[token]');
}

// An error without what Postgres quotes from the row (`detail`, `where`),
// which can be someone's name or email address.
export function logError(err: Error & { code?: string; statusCode?: number; constraint?: string; table?: string }) {
  // Why, when the message doesn't say: a refused connection, for example.
  const reason = (err.cause ?? (err instanceof AggregateError ? err.errors[0] : undefined)) as Error | undefined;
  return {
    type: err.name,
    message: err.message,
    stack: err.stack ?? '',
    code: err.code,
    statusCode: err.statusCode,
    constraint: err.constraint,
    table: err.table,
    cause: reason?.message,
  };
}

// Replace Fastify's own.
export const serializers = {
  req: (request: FastifyRequest) => ({
    method: request.method,
    url: logUrl(request.url),
    remoteAddress: request.ip,
  }),
  err: logError,
};
