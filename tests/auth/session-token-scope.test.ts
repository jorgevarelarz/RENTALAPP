import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import bcrypt from 'bcryptjs';
import { startMongoMemoryServer } from '../../src/__tests__/utils/mongoMemoryServer';
import { User } from '../../src/models/user.model';
import {
  createOAuthFlow,
  OAUTH_COOKIE_AUDIENCE,
  OAUTH_COOKIE_ISSUER,
} from '../../src/services/oauth.service';
import { getJwtSecret } from '../../src/utils/getJwtSecret';
import { optionalAuthenticate } from '../../src/middleware/auth.middleware';

let app: any;
let mongo: MongoMemoryServer | undefined;
const UPLOAD_DIR = path.join(process.cwd(), 'uploads');
const uploaded: string[] = [];

// PNG mínimo de 1x1 válido
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  mongo = await startMongoMemoryServer();
  process.env.MONGO_URL = mongo.getUri();
  process.env.NODE_ENV = 'test';
  await mongoose.connect(mongo.getUri());
  const mod = await import('../../src/app');
  app = mod.app || mod.default;
});

afterAll(async () => {
  await Promise.all(
    uploaded.map(name => fs.promises.rm(path.join(UPLOAD_DIR, name), { force: true })),
  );
  await mongoose.connection.close();
  if (mongo) await mongo.stop();
});

beforeEach(async () => {
  await User.deleteMany({});
});

const listUploads = () => new Set(fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : []);

const uploadWith = (token: string) =>
  request(app)
    .post('/api/uploads/images')
    .set('Authorization', `Bearer ${token}`)
    .attach('files', PNG, { filename: 'foto.png', contentType: 'image/png' });

const sign = (payload: Record<string, unknown>, options: jwt.SignOptions = {}) =>
  jwt.sign(payload, getJwtSecret(), { expiresIn: '1h', ...options });

const meWith = (token: string) =>
  request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`);

const expectInvalidToken = (res: request.Response) => {
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('invalid_token');
};

describe('authenticate solo acepta tokens de sesión', () => {
  it('el token de la cookie de OAuth no sirve como sesión', async () => {
    const { cookieToken } = createOAuthFlow('google', 'login', 'landlord', '/');
    const before = listUploads();
    const res = await uploadWith(cookieToken);
    const created = [...listUploads()].filter(name => !before.has(name));
    uploaded.push(...created);
    expectInvalidToken(res);
    expect(created).toEqual([]);
  });

  it('el mismo token tampoco sirve en POST /api/contracts/demo', async () => {
    const { cookieToken } = createOAuthFlow('google', 'login', 'landlord', '/');
    const res = await request(app)
      .post('/api/contracts/demo')
      .set('Authorization', `Bearer ${cookieToken}`)
      .send({ landlord: 'A', tenant: 'B', property: 'C', rent: 500 });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('invalid_token');
  });

  it('token sin id → 401', async () => {
    expectInvalidToken(await meWith(sign({ role: 'admin' })));
  });

  it('token con id que no es ObjectId → 401', async () => {
    expectInvalidToken(await meWith(sign({ id: 'no-es-un-objectid', role: 'landlord' })));
  });

  it('token con id válido pero aud/iss de OAuth → 401', async () => {
    const user = await User.create({
      name: 'Ana',
      email: 'ana@example.com',
      role: 'landlord',
      isVerified: true,
      passwordHash: await bcrypt.hash('password123', 10),
    });
    const id = String(user._id);
    expectInvalidToken(await meWith(sign({ id, role: 'landlord' }, { audience: OAUTH_COOKIE_AUDIENCE })));
    expectInvalidToken(
      await meWith(sign({ id, role: 'landlord' }, { audience: ['otra', OAUTH_COOKIE_AUDIENCE] })),
    );
    expectInvalidToken(await meWith(sign({ id, role: 'landlord' }, { issuer: OAUTH_COOKIE_ISSUER })));
  });

  it('token con id de usuario inexistente → 401', async () => {
    const res = await meWith(sign({ id: new mongoose.Types.ObjectId().toString(), role: 'tenant' }));
    expect(res.status).toBe(401);
  });

  it('una sesión normal sigue funcionando', async () => {
    await User.create({
      name: 'Ana',
      email: 'ana@example.com',
      role: 'landlord',
      isVerified: true,
      passwordHash: await bcrypt.hash('password123', 10),
    });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ana@example.com', password: 'password123' });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    expect((await meWith(token)).status).toBe(200);

    const res = await uploadWith(token);
    for (const url of (res.body.urls || []) as string[]) uploaded.push(path.basename(url));
    expect(res.status).toBe(200);
    expect(res.body.urls).toHaveLength(1);
  });

  it('optionalAuthenticate trata el token de OAuth como anónimo', async () => {
    const { cookieToken } = createOAuthFlow('google', 'login', 'landlord', '/');
    const res = await request(app)
      .get('/api/properties')
      .set('Authorization', `Bearer ${cookieToken}`);
    expect(res.status).toBe(200);
  });

  it('optionalAuthenticate sigue sin req.user con el token de OAuth', async () => {
    const { cookieToken } = createOAuthFlow('google', 'login', 'landlord', '/');
    const req: any = { headers: { authorization: `Bearer ${cookieToken}` } };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    const next = jest.fn();

    await optionalAuthenticate(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
    expect(res.status).not.toHaveBeenCalled();
  });
});
