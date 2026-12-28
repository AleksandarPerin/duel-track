// Settings that differ between local development and a host.

type Env = Record<string, string | undefined>;

// The addresses the web app is opened at. Render sets RENDER_EXTERNAL_URL to
// the service's own address; CORS_ORIGIN is for a custom domain.
export function allowedOrigins(env: Env): string[] {
  const configured = env.CORS_ORIGIN || env.RENDER_EXTERNAL_URL;
  if (configured) return configured.split(',').map((o) => o.trim().replace(/\/+$/, ''));
  if (env.NODE_ENV === 'development') return ['http://localhost:5173'];
  throw new Error('CORS_ORIGIN must be set in non-development environments');
}

// Production verifies the database's certificate unless told not to.
// 'no-verify' still encrypts, but accepts a self-signed certificate: only for
// a database on the host's private network, such as Render's internal URL.
export function databaseSsl(env: Env): false | { rejectUnauthorized: boolean } {
  const mode = env.DATABASE_SSL || undefined;
  if (mode !== undefined && !['true', 'false', 'no-verify'].includes(mode)) {
    throw new Error(`DATABASE_SSL: "${mode}" is not true, false or no-verify`);
  }
  if (env.NODE_ENV === 'production') return { rejectUnauthorized: mode !== 'no-verify' };
  return mode === 'true' || mode === 'no-verify' ? { rejectUnauthorized: false } : false;
}
