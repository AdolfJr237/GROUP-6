import { MAX_LIMIT, MAX_PAGE } from '../validation/index.js';
import { pageOffset, toPaginated } from './pagination.js';

describe('pageOffset', () => {
  it('starts the first page at 0', () => {
    expect(pageOffset({ page: 1, limit: 20 })).toBe(0);
    expect(pageOffset({ page: 3, limit: 20 })).toBe(40);
  });

  it('stays an exact integer that fits 32 bits on the last allowed page', () => {
    const offset = pageOffset({ page: MAX_PAGE, limit: MAX_LIMIT });

    expect(offset).toBe(99_999_900);
    expect(Number.isSafeInteger(offset)).toBe(true);
    expect(offset).toBeLessThan(2 ** 31);
  });
});

describe('toPaginated', () => {
  it('wraps the rows with the page, the limit and the real total', () => {
    expect(toPaginated([{ id: 'a' }], 41, { page: 3, limit: 20 })).toEqual({
      data: [{ id: 'a' }],
      meta: { page: 3, limit: 20, total: 41 },
    });
  });

  it('keeps the real total on a page past the end', () => {
    expect(toPaginated([], 5, { page: 9, limit: 20 })).toEqual({
      data: [],
      meta: { page: 9, limit: 20, total: 5 },
    });
  });
});
