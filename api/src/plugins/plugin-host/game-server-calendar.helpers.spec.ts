import { withTimeout } from './game-server-calendar.helpers';

type Outcome = { value: string } | { error: string };

function settle(promise: Promise<string>): Promise<Outcome> {
  return promise.then(
    (value) => ({ value }),
    (error: unknown) => ({
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

describe('withTimeout (batch O Codex P2)', () => {
  afterEach(() => jest.useRealTimers());

  it('rejects with the timeout even when the abort handler resolves the work synchronously', async () => {
    jest.useFakeTimers();
    const controller = new AbortController();
    let resolveWork: (value: string) => void = () => {};
    const work = new Promise<string>((resolve) => {
      resolveWork = resolve;
    });
    controller.signal.addEventListener('abort', () =>
      resolveWork('late result'),
    );
    const outcome = settle(withTimeout(work, 50, () => controller.abort()));
    await jest.advanceTimersByTimeAsync(50);
    expect(await outcome).toEqual({ error: 'timed out after 50ms' });
  });

  it('swallows a throwing onTimeout and still rejects with the timeout', async () => {
    jest.useFakeTimers();
    const work = new Promise<string>(() => {});
    const outcome = settle(
      withTimeout(work, 50, () => {
        throw new Error('abort blew up');
      }),
    );
    const tick = await jest.advanceTimersByTimeAsync(50).then(
      () => 'no uncaught throw',
      (error: unknown) => String(error),
    );
    expect({ tick, outcome: await outcome }).toEqual({
      tick: 'no uncaught throw',
      outcome: { error: 'timed out after 50ms' },
    });
  });
});
