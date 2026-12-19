jest.mock('../../src/utils/email', () => ({
  ...jest.requireActual('../../src/utils/email'),
  sendContractCreatedEmail: jest.fn().mockResolvedValue(undefined),
}));

import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../../src/app';
import { connectDb, disconnectDb, clearDb } from '../utils/db';
import { User } from '../../src/models/user.model';
import { Contract } from '../../src/models/contract.model';
import { ContractHistory } from '../../src/models/history.model';
import { sendContractCreatedEmail } from '../../src/utils/email';

const sentEmail = sendContractCreatedEmail as jest.MockedFunction<typeof sendContractCreatedEmail>;

// Solo el propietario del contrato firma como arrendador, y la respuesta solo trae lo que
// quien firma puede ver: su enlace de firma, sin el de la otra parte ni el IBAN cifrado.
describe('Firma del contrato: propiedad y vista de la respuesta', () => {
  const tenantId = '507f1f77bcf86cd799439c01';
  const landlordId = '507f1f77bcf86cd799439c02';
  const otherLandlordId = '507f1f77bcf86cd799439c03';
  const as = (id: string, role: string) => ({ 'x-user-id': id, 'x-user-role': role, 'x-user-verified': 'true' });

  const createContract = (extra: Record<string, unknown> = {}) =>
    Contract.create({
      landlord: new mongoose.Types.ObjectId(landlordId),
      tenant: new mongoose.Types.ObjectId(tenantId),
      property: new mongoose.Types.ObjectId(),
      rent: 800,
      deposit: 1600,
      startDate: new Date(),
      endDate: new Date(Date.now() + 365 * 24 * 3600 * 1000),
      region: 'madrid',
      status: 'draft',
      ...extra,
    });

  const withLinks = {
    signature: {
      provider: 'mock',
      envelopeId: 'env_1',
      status: 'sent',
      lockedAt: new Date(),
      recipientUrls: { landlordUrl: 'https://l', tenantUrl: 'https://t' },
    },
    ibanEncrypted: 'x',
  };

  beforeAll(connectDb);
  afterAll(disconnectDb);
  beforeEach(async () => {
    sentEmail.mockClear();
    await User.create([
      { _id: tenantId, name: 'Inquilina', email: 'inq-c01@test.com', role: 'tenant' },
      { _id: landlordId, name: 'Casero', email: 'cas-c02@test.com', role: 'landlord' },
      { _id: otherLandlordId, name: 'Otro', email: 'otro-c03@test.com', role: 'landlord' },
    ]);
  });
  afterEach(clearDb);

  it('un propietario ajeno no puede firmar como arrendador', async () => {
    const contract = await createContract();
    const res = await request(app)
      .patch(`/api/contracts/${contract._id}/sign`)
      .set(as(otherLandlordId, 'landlord'))
      .send()
      .expect(403);
    expect(res.body.error).toBe('No estás autorizado para firmar este contrato');

    const after = await Contract.findById(contract._id).lean();
    expect(after?.signedByLandlord).toBeFalsy();
    expect(after?.status).toBe('draft');
    expect(after?.signedAt).toBeFalsy();
    expect(await ContractHistory.countDocuments({ contract: contract._id, action: 'signedByLandlord' })).toBe(0);
    expect(sentEmail).not.toHaveBeenCalled();
  });

  it('un propietario ajeno recibe 403 también con un contrato en pending_signature ya firmado por el inquilino', async () => {
    const contract = await createContract({ status: 'pending_signature', signedByTenant: true });
    await request(app)
      .patch(`/api/contracts/${contract._id}/sign`)
      .set(as(otherLandlordId, 'landlord'))
      .send()
      .expect(403);

    const after = await Contract.findById(contract._id).lean();
    expect(after?.signedByLandlord).toBeFalsy();
    expect(after?.status).toBe('pending_signature');
    expect(after?.signedAt).toBeFalsy();
    expect(await ContractHistory.countDocuments({ contract: contract._id, action: 'signedByLandlord' })).toBe(0);
    expect(sentEmail).not.toHaveBeenCalled();
  });

  it('el propietario legítimo firma y solo recibe su enlace', async () => {
    const contract = await createContract(withLinks);
    // El contrato guardado sí tiene el campo interno: la respuesta debe quitarlo.
    expect(contract.signature?.lockedAt).toBeInstanceOf(Date);
    const res = await request(app)
      .patch(`/api/contracts/${contract._id}/sign`)
      .set(as(landlordId, 'landlord'))
      .send()
      .expect(200);

    expect(res.body.message).toBe('Contrato firmado');
    expect(res.body.contract.signedByLandlord).toBe(true);
    expect(res.body.contract.status).toBe('pending_signature');
    expect(res.body.contract.signature.recipientUrls).toEqual({ landlordUrl: 'https://l' });
    expect(res.body.contract).not.toHaveProperty('ibanEncrypted');
    expect(res.body.contract.signature).not.toHaveProperty('lockedAt');
    expect(JSON.stringify(res.body)).not.toContain('https://t');
    expect(sentEmail).toHaveBeenCalledWith('inq-c01@test.com', String(contract._id));
  });

  it('el inquilino titular firma y no recibe el enlace del propietario', async () => {
    const contract = await createContract(withLinks);
    const res = await request(app)
      .patch(`/api/contracts/${contract._id}/sign`)
      .set(as(tenantId, 'tenant'))
      .send()
      .expect(200);

    expect(res.body.contract.signedByTenant).toBe(true);
    expect(res.body.contract.signature.recipientUrls).toEqual({ tenantUrl: 'https://t' });
    expect(res.body.contract).not.toHaveProperty('ibanEncrypted');
    expect(res.body.contract.signature).not.toHaveProperty('lockedAt');
    expect(JSON.stringify(res.body)).not.toContain('https://l');
  });
});
