import type { FastifyInstance } from 'fastify';

const GRACE_MS = 2_000;

// On shutdown: says goodbye to every live-update connection, then cuts those
// that don't answer (a phone out of range), which would hold it up.
export function closeSockets(this: FastifyInstance, done: () => void): void {
  const { clients } = this.websocketServer;
  for (const client of clients) client.close(1001);
  const cut = setTimeout(() => {
    for (const client of clients) client.terminate();
  }, GRACE_MS);
  this.websocketServer.close(() => {
    clearTimeout(cut);
    done();
  });
}
