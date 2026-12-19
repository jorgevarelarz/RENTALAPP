import { loadEnv } from '../../src/config/env';

describe('loadEnv PORT', () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  it('usa el número 3000 si no viene PORT', () => {
    process.env = { ...original, NODE_ENV: 'test' };
    delete process.env.PORT;
    expect(loadEnv().PORT).toBe(3000);
  });

  it('convierte PORT a número', () => {
    process.env = { ...original, NODE_ENV: 'test', PORT: '8080' };
    expect(loadEnv().PORT).toBe(8080);
  });
});
