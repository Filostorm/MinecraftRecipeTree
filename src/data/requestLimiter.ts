/** Runs at most `limit` tasks at once and starts waiting ones in the order they were asked for. */
export function createLimiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('A request limiter needs a positive limit.');
  }
  let running = 0;
  const waiting: (() => void)[] = [];
  return async task => {
    if (running < limit) running += 1;
    // A finishing task hands its place straight to the next one, so the count does not change.
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
