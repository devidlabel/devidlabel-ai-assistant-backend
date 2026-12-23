/** Runs `work` on every item, a few at a time and in order; no new item is started once `work` answers false. */
export async function fewAtATime<T>(items: readonly T[], workers: number, work: (item: T) => Promise<boolean | void>): Promise<void> {
  let next = 0, going = true;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, workers), items.length) }, async () => {
    while (going && next < items.length) if (await work(items[next++]) === false) going = false;
  }));
}

/** Spaces calls out: each `await turn()` comes back at least `everyMs` after the one before it, whoever asked. */
export function turnstile(everyMs: number, now: () => number, sleep: (ms: number) => Promise<void>): () => Promise<void> {
  let next = 0;
  return async () => {
    const at = Math.max(now(), next);
    next = at + everyMs;
    if (at > now()) await sleep(at - now());
  };
}
