import request from 'supertest';

let app: any;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_UNVERIFIED = 'true';
  const mod = await import('../app');
  app = mod.app || mod.default;
});

describe('POST /api/assistant/query validación', () => {
  it('responde validation_error con formErrors y fieldErrors', async () => {
    const res = await request(app)
      .post('/api/assistant/query')
      .set('x-user-id', '507f1f77bcf86cd799439011')
      .set('x-user-role', 'tenant')
      .send({ query: 'a' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe(400);
    expect(res.body.message).toBe('validation_error');
    expect(Array.isArray(res.body.details.formErrors)).toBe(true);
    expect(Array.isArray(res.body.details.fieldErrors.query)).toBe(true);
    expect(res.body.details.fieldErrors.query.length).toBeGreaterThan(0);
  });
});
