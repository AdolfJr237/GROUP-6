import { ERROR_DESCRIPTIONS, type ErrorResponse } from '../errors/index.js';
import { type DocumentedError, errorResponses } from './api-responses.js';

interface Documented {
  status: number;
  description: string;
  example?: ErrorResponse;
  examples?: Record<string, { summary: string; value: ErrorResponse }>;
}

function onlyResponse(...errors: DocumentedError[]): Documented {
  const responses = errorResponses(...errors) as Documented[];
  expect(responses).toHaveLength(1);
  return responses[0] as Documented;
}

const summaries = (response: Documented) =>
  Object.entries(response.examples ?? {}).map(([name, { summary }]) => [name, summary]);

describe('errorResponses', () => {
  it('documents a status with one example as a plain example', () => {
    const response = onlyResponse({
      code: 'E_VALIDATION',
      details: [{ field: 'name', message: 'Must not be blank' }],
    });

    expect(response.examples).toBeUndefined();
    expect(response.example).toEqual({
      statusCode: 422,
      code: 'E_VALIDATION',
      message: 'The request contains invalid values.',
      details: [{ field: 'name', message: 'Must not be blank' }],
    });
  });

  it('names and summarises two validation examples by their first detail', () => {
    const response = onlyResponse(
      {
        code: 'E_VALIDATION',
        details: [
          { field: 'role', message: 'Must be one of owner, manager, staff' },
          { field: 'fullName', message: 'Must not be blank' },
        ],
      },
      { code: 'E_VALIDATION', details: [{ field: 'id', message: 'Must be a UUID' }] },
    );

    expect(response.example).toBeUndefined();
    expect(summaries(response)).toEqual([
      ['E_VALIDATION_role', 'role: Must be one of owner, manager, staff'],
      ['E_VALIDATION_id', 'id: Must be a UUID'],
    ]);
    expect(response.examples?.E_VALIDATION_id?.value.details).toEqual([
      { field: 'id', message: 'Must be a UUID' },
    ]);
  });

  it('numbers examples whose first detail names the same field', () => {
    const response = onlyResponse(
      {
        code: 'E_VALIDATION',
        details: [{ field: 'newPassword', message: 'Must be at least 12 characters' }],
      },
      {
        code: 'E_VALIDATION',
        details: [{ field: 'newPassword', message: 'Must differ from the current password' }],
      },
    );

    expect(summaries(response)).toEqual([
      ['E_VALIDATION_newPassword', 'newPassword: Must be at least 12 characters'],
      ['E_VALIDATION_newPassword_2', 'newPassword: Must differ from the current password'],
    ]);
  });

  it('raises the number until the name is unused, even when a field already ends in _2', () => {
    const idError = (field: string) => ({
      code: 'E_VALIDATION' as const,
      details: [{ field, message: 'Must be a UUID' }],
    });

    const response = onlyResponse(idError('id_2'), idError('id'), idError('id'));

    expect(Object.keys(response.examples ?? {})).toEqual([
      'E_VALIDATION_id_2',
      'E_VALIDATION_id',
      'E_VALIDATION_id_3',
    ]);

    const skipsTwice = onlyResponse(idError('id'), idError('id_2'), idError('id'), idError('id'));

    expect(Object.keys(skipsTwice.examples ?? {})).toEqual([
      'E_VALIDATION_id',
      'E_VALIDATION_id_2',
      'E_VALIDATION_id_3',
      'E_VALIDATION_id_4',
    ]);
  });

  it('uses the detail message alone when the detail names no field', () => {
    const response = onlyResponse(
      { code: 'E_VALIDATION', details: [{ field: '', message: 'Must include fullName or role' }] },
      { code: 'E_VALIDATION', details: [{ field: 'role', message: 'Must be one of owner' }] },
    );

    expect(summaries(response)).toEqual([
      ['E_VALIDATION', 'Must include fullName or role'],
      ['E_VALIDATION_role', 'role: Must be one of owner'],
    ]);
  });

  it('names examples without details by their code and summarises them by their message', () => {
    const conflict = onlyResponse('E_CONFLICT', {
      code: 'E_CONFLICT',
      message: 'A probe with this name already exists.',
    });
    const unauthenticated = onlyResponse('E_UNAUTHENTICATED', 'E_INVALID_CREDENTIALS');

    expect(summaries(conflict)).toEqual([
      ['E_CONFLICT', 'The request conflicts with the current data.'],
      ['E_CONFLICT_2', 'A probe with this name already exists.'],
    ]);
    expect(summaries(unauthenticated)).toEqual([
      ['E_UNAUTHENTICATED', 'Authentication is required.'],
      ['E_INVALID_CREDENTIALS', 'The email or password is incorrect.'],
    ]);
  });

  describe('the response description', () => {
    const COOKIE = 'The refresh cookie is missing.';

    it("is each code's default when no example gives one", () => {
      expect(onlyResponse('E_UNAUTHENTICATED').description).toBe(
        ERROR_DESCRIPTIONS.E_UNAUTHENTICATED,
      );
      expect(onlyResponse('E_UNAUTHENTICATED', 'E_INVALID_CREDENTIALS').description).toBe(
        `${ERROR_DESCRIPTIONS.E_UNAUTHENTICATED} ${ERROR_DESCRIPTIONS.E_INVALID_CREDENTIALS}`,
      );
    });

    it('is the given one in place of the default, and stays out of the example body', () => {
      const response = onlyResponse({ code: 'E_UNAUTHENTICATED', description: COOKIE });

      expect(response.description).toBe(COOKIE);
      expect(response.example).toEqual({
        statusCode: 401,
        code: 'E_UNAUTHENTICATED',
        message: 'Authentication is required.',
        details: [],
      });
    });

    it('lets the given one win over the default when only one example of a code gives it', () => {
      for (const order of [
        ['E_UNAUTHENTICATED', { code: 'E_UNAUTHENTICATED', description: COOKIE }],
        [{ code: 'E_UNAUTHENTICATED', description: COOKIE }, 'E_UNAUTHENTICATED'],
      ] satisfies DocumentedError[][]) {
        const response = onlyResponse(...order);

        expect(response.description).toBe(COOKIE);
        expect(Object.values(response.examples ?? {})).toHaveLength(2);
      }
    });

    it('replaces only the described code when two codes share a status', () => {
      const response = onlyResponse(
        { code: 'E_UNAUTHENTICATED', description: COOKIE },
        'E_INVALID_CREDENTIALS',
      );

      expect(response.description).toBe(`${COOKIE} ${ERROR_DESCRIPTIONS.E_INVALID_CREDENTIALS}`);
    });

    it('keeps each distinct description given for one code, once', () => {
      const response = onlyResponse(
        { code: 'E_VALIDATION', details: [{ field: 'a', message: 'x' }], description: 'First.' },
        { code: 'E_VALIDATION', details: [{ field: 'b', message: 'y' }], description: 'Second.' },
        { code: 'E_VALIDATION', details: [{ field: 'c', message: 'z' }], description: 'First.' },
      );

      expect(response.description).toBe('First. Second.');
    });
  });
});
