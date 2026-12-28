import { cleanUp } from './account/cleanup';
import { buildApp } from './app';

// Hosts wait about 30 seconds after SIGTERM before they kill the process.
const SHUTDOWN_TIMEOUT_MS = 20_000;

async function start() {
  const app = await buildApp();

  // A deploy or restart: take no new requests, finish the ones under way and
  // close the database connections.
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info(`${signal} received, shutting down`);
    setTimeout(() => {
      app.log.error('Shutdown took too long, exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    app.close().then(
      () => process.exit(0),
      (err) => {
        app.log.error(err);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  try {
    const port = Number(process.env.PORT ?? 3000);
    await app.listen({ port, host: '0.0.0.0' });
    void cleanUp(app.log);
    setInterval(() => void cleanUp(app.log), 24 * 60 * 60_000).unref();
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
