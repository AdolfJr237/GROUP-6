import { Logger } from '@nestjs/common';
import request from 'supertest';
import { ERROR_MESSAGES } from '../src/common/errors/index.js';
import { ConventionsProbeModule } from './support/conventions-probe.js';
import { useTestApp } from './support/test-app.js';

const VALID_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';

function validationError(details: Array<{ field: string; message: string }>) {
  return { statusCode: 422, code: 'E_VALIDATION', message: ERROR_MESSAGES.E_VALIDATION, details };
}

describe('API conventions (e2e)', () => {
  const ctx = useTestApp({ imports: [ConventionsProbeModule] });
  const http = () => request(ctx.app.getHttpServer());

  describe('errors', () => {
    it('answers an unknown route with 404 in the error shape', async () => {
      const res = await http().get('/api/nope').expect(404);
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'E_NOT_FOUND',
        message: ERROR_MESSAGES.E_NOT_FOUND,
        details: [],
      });
    });

    it('never names the framework in an X-Powered-By header', async () => {
      const found = await http().get('/api/health/live').expect(200);
      const missing = await http().get('/api/nope').expect(404);

      expect(found.headers).not.toHaveProperty('x-powered-by');
      expect(missing.headers).not.toHaveProperty('x-powered-by');
    });

    it('answers a malformed JSON body with 400 and no parser text', async () => {
      const res = await http()
        .post('/api/probe')
        .set('Content-Type', 'application/json')
        .send('{"name": ')
        .expect(400);
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'E_BAD_REQUEST',
        message: ERROR_MESSAGES.E_BAD_REQUEST,
        details: [],
      });
    });

    it('hides a database error behind E_INTERNAL and logs it with its stack', async () => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        const res = await http().get('/api/probe/database-error').expect(500);

        expect(res.body).toEqual({
          statusCode: 500,
          code: 'E_INTERNAL',
          message: ERROR_MESSAGES.E_INTERNAL,
          details: [],
        });
        expect(res.text).not.toContain('no_such_table');
        expect(logged).toHaveBeenCalledTimes(1);
        const [message, context, stack] = logged.mock.calls[0] ?? [];
        expect(message).toBe(
          'DrizzleQueryError: select * from no_such_table' +
            ' | caused by DatabaseError 42P01: relation "no_such_table" does not exist',
        );
        expect(context).toEqual({ method: 'GET', path: '/api/probe/database-error' });
        expect(stack).toMatch(/^DrizzleQueryError\n\s+at /);
        expect(`${message}${stack}`).not.toContain('params:');
      } finally {
        logged.mockRestore();
      }
    });
  });

  describe('body validation', () => {
    it('accepts a valid body and hands the parsed value to the handler', async () => {
      const res = await http()
        .post('/api/probe')
        .send({
          name: '  Rice  ',
          quantity: 0,
          expiresOn: '2028-02-29',
          lines: [{ productId: VALID_ID }],
        })
        .expect(201);
      expect(res.body).toEqual({
        name: 'Rice',
        quantity: 0,
        expiresOn: '2028-02-29',
        lines: [{ productId: VALID_ID }],
      });
    });

    it('answers 422 with one detail per invalid field, using dotted paths', async () => {
      const res = await http()
        .post('/api/probe')
        .send({
          name: '   ',
          quantity: -1,
          expiresOn: '2026-02-30',
          lines: [{ productId: 'not-a-uuid' }],
          extra: true,
        })
        .expect(422);
      expect(res.body).toEqual(
        validationError([
          { field: 'name', message: 'Must not be blank' },
          { field: 'quantity', message: 'Must be zero or more' },
          { field: 'expiresOn', message: 'Must be a real date in YYYY-MM-DD format' },
          { field: 'lines.0.productId', message: 'Must be a UUID' },
          { field: 'extra', message: 'Unknown field' },
        ]),
      );
    });

    it('caps the details at 50 and says that more were left out', async () => {
      const lines = Array.from({ length: 100 }, () => ({ productId: 'nope' }));
      const res = await http()
        .post('/api/probe')
        .send({ name: 'Rice', quantity: 1, expiresOn: '2026-01-31', lines })
        .expect(422);

      expect(res.body.details).toHaveLength(51);
      expect(res.body.details[49]).toEqual({
        field: 'lines.49.productId',
        message: 'Must be a UUID',
      });
      expect(res.body.details[50]).toEqual({
        field: '',
        message: 'Further validation errors were omitted',
      });
    });

    it('answers an array over its limit in our own wording', async () => {
      const lines = Array.from({ length: 101 }, () => ({ productId: VALID_ID }));
      const res = await http()
        .post('/api/probe')
        .send({ name: 'Rice', quantity: 1, expiresOn: '2026-01-31', lines })
        .expect(422);
      expect(res.body).toEqual(
        validationError([{ field: 'lines', message: 'Must have at most 100 items' }]),
      );
    });

    it('reports a missing body field as required', async () => {
      const res = await http()
        .post('/api/probe')
        .send({ name: 'Rice', expiresOn: '2026-01-31' })
        .expect(422);
      expect(res.body).toEqual(validationError([{ field: 'quantity', message: 'Required' }]));
    });
  });

  describe('query validation', () => {
    it('applies the default page and limit', async () => {
      const res = await http().get('/api/probe').expect(200);
      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    });

    it('accepts the largest page and limit', async () => {
      const res = await http().get('/api/probe?page=1000000&limit=100').expect(200);
      expect(res.body.meta).toEqual({ page: 1_000_000, limit: 100, total: 0 });
    });

    it.each([
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=1000001', 'page', 'Must be at most 1000000'],
      ['page=1.5', 'page', 'Must be a whole number'],
      ['page=-1', 'page', 'Must be a whole number'],
      ['page=1&page=2', 'page', 'Must be a single value'],
      ['sort=name', 'sort', 'Unknown field'],
    ])('answers 422 for ?%s', async (query, field, message) => {
      const res = await http().get(`/api/probe?${query}`).expect(422);
      expect(res.body).toEqual(validationError([{ field, message }]));
    });

    it('rejects blank values instead of treating them as zero or the default', async () => {
      const res = await http().get('/api/probe?page=&limit=').expect(422);
      expect(res.body).toEqual(
        validationError([
          { field: 'page', message: 'Must not be blank' },
          { field: 'limit', message: 'Must not be blank' },
        ]),
      );
    });
  });

  describe('path validation', () => {
    it('accepts a UUID with a real version and variant', async () => {
      await http().get(`/api/probe/${VALID_ID}`).expect(200).expect({ id: VALID_ID });
    });

    it.each(['not-a-uuid', '00000000-0000-0000-0000-000000000000'])(
      'answers 422 for the id %s, naming the parameter',
      async (id) => {
        const res = await http().get(`/api/probe/${id}`).expect(422);
        expect(res.body).toEqual(validationError([{ field: 'id', message: 'Must be a UUID' }]));
      },
    );
  });
});
