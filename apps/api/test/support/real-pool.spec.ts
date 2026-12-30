import { barrier } from './real-pool.js';

function track(promise: Promise<void>): { settled: boolean } {
  const state = { settled: false };
  promise.then(
    () => (state.settled = true),
    () => (state.settled = true),
  );
  return state;
}

describe('barrier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds the callers until all of them arrive, then lets them on and clears its timer', async () => {
    const arrive = barrier(3);
    const first = arrive();
    const second = arrive();
    const waiting = track(first);

    await vi.advanceTimersByTimeAsync(1000);
    expect(waiting.settled).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    await expect(Promise.all([first, second, arrive()])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects every caller who arrived when the rest are 2000 ms late', async () => {
    const arrive = barrier(3);
    const first = arrive();
    const second = arrive();
    const outcome = track(first);

    await vi.advanceTimersByTimeAsync(1999);
    expect(outcome.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(first).rejects.toThrow('barrier: 2 of 3 arrived within 2000 ms');
    await expect(second).rejects.toThrow('barrier: 2 of 3 arrived within 2000 ms');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the clock of the first arrival when another party arrives later', async () => {
    const arrive = barrier(3);
    const first = arrive();
    const outcome = track(first);
    await vi.advanceTimersByTimeAsync(1500);
    const second = arrive();
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(outcome.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome.settled).toBe(true);

    await expect(first).rejects.toThrow('barrier: 2 of 3 arrived within 2000 ms');
    await expect(second).rejects.toThrow('barrier: 2 of 3 arrived within 2000 ms');
  });

  it('gives a party who arrives after the timeout the same rejection', async () => {
    const arrive = barrier(2);
    const first = arrive().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2000);
    const error = await first;
    expect(error).toEqual(new Error('barrier: 1 of 2 arrived within 2000 ms'));

    await vi.advanceTimersByTimeAsync(500);

    await expect(arrive()).rejects.toBe(error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts the clock at the first arrival, not when it is made, and takes a custom timeout', async () => {
    const arrive = barrier(2, 50);
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.getTimerCount()).toBe(0);

    const first = arrive();
    const outcome = track(first);
    await vi.advanceTimersByTimeAsync(49);
    expect(outcome.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(first).rejects.toThrow('barrier: 1 of 2 arrived within 50 ms');
  });

  it('lets a single party straight through without a timer', async () => {
    await expect(barrier(1)()).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
