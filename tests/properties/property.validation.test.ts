import request from 'supertest';
import { app } from '../../src/app';

describe('POST /api/properties validación', () => {
  it('rechaza una imagen javascript: con invalid_image_url', async () => {
    const ownerId = '507f1f77bcf86cd799439011';
    const res = await request(app)
      .post('/api/properties')
      .set('x-user-id', ownerId)
      .set('x-user-role', 'landlord')
      .set('x-user-verified', 'true')
      .send({
        owner: ownerId,
        title: 'Piso céntrico',
        address: 'C/ Mayor 1',
        region: 'galicia',
        city: 'A Coruña',
        location: { lng: -8.409, lat: 43.362 },
        price: 850,
        deposit: 850,
        sizeM2: 72,
        rooms: 2,
        bathrooms: 1,
        furnished: true,
        petsAllowed: false,
        availableFrom: '2025-10-01',
        images: ['javascript:alert(1)'],
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('validation_error');
    expect(res.body.details.fieldErrors.images).toContain('invalid_image_url');
  });
});
