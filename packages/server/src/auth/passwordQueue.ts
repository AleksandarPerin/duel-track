import { AppError } from '../errors/AppError';

// bcryptjs runs on the server's only JavaScript thread, about 0.2 s of it per
// password. Checking one password at a time leaves room for everything else
// between its slices, however many people sign in at once.
export function createQueue(maxWaiting: number) {
  let last: Promise<unknown> = Promise.resolve();
  let pending = 0; // running and waiting

  // Runs `work` after everything queued before it; throws SERVER_BUSY at once
  // when `maxWaiting` are already waiting.
  return function enqueue<T>(work: () => Promise<T>): Promise<T> {
    if (pending > maxWaiting) {
      return Promise.reject(new AppError('SERVER_BUSY', 'Too many sign-ins at once'));
    }
    pending++;
    const result = last.then(work).finally(() => { pending--; });
    last = result.catch(() => {}); // one failure must not fail the next
    return result;
  };
}

// 50 waiting is about 10 seconds, well within the client's 20 s timeout.
export const queuePasswordWork = createQueue(Number(process.env.PASSWORD_QUEUE_MAX) || 50);
