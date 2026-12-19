import { zodToMeta } from '../../src/policies/clauses';
import { CLAUSES_BASE } from '../../src/policies/clauses/catalog.v1';

describe('zodToMeta', () => {
  it('serializa mascotas con booleano y número entero con límites y valor por defecto', () => {
    expect(zodToMeta(CLAUSES_BASE.mascotas.paramsSchema)).toEqual({
      type: 'object',
      fields: {
        permitidas: { type: 'boolean' },
        limite: { type: 'number', int: true, min: 0, max: 3, default: 0 },
      },
    });
  });

  it('serializa retraso_pago con un número no entero', () => {
    const meta = zodToMeta(CLAUSES_BASE.retraso_pago.paramsSchema);
    expect(meta).toEqual({
      type: 'object',
      fields: {
        diasGracia: { type: 'number', int: true, min: 0, max: 15, default: 5 },
        recargoPct: { type: 'number', int: false, min: 0, max: 0.05, default: 0 },
      },
    });
    expect(meta.fields.recargoPct.int).toBe(false);
  });

  it('serializa un booleano con valor por defecto', () => {
    expect(zodToMeta(CLAUSES_BASE.subarriendo.paramsSchema)).toEqual({
      type: 'object',
      fields: { permitido: { type: 'boolean', default: false } },
    });
  });
});
