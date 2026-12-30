import { escapeLike } from './escape-like.js';

describe('escapeLike', () => {
  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
    ['\\', '\\\\'],
  ])('escapes %s so LIKE matches it literally', (value, escaped) => {
    expect(escapeLike(value)).toBe(escaped);
  });

  it('leaves plain text alone', () => {
    expect(escapeLike('Bola Ade 50')).toBe('Bola Ade 50');
  });

  it('escapes every special character in a mixed value, each once', () => {
    expect(escapeLike('50%_off\\now %%__\\\\')).toBe('50\\%\\_off\\\\now \\%\\%\\_\\_\\\\\\\\');
  });
});
