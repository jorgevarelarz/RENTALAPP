import { connectDb, disconnectDb, clearDb } from "../utils/db";
import { Contract } from "../../src/models/contract.model";
import { ensureCanManageContract } from "../../src/utils/contractAccess";

const LANDLORD_ID = "507f1f77bcf86cd799439011";
const TENANT_ID = "507f1f77bcf86cd799439012";
const PROPERTY_ID = "507f1f77bcf86cd799439013";

describe("ensureCanManageContract", () => {
  let id: string;

  beforeAll(connectDb);
  afterAll(disconnectDb);
  beforeEach(async () => {
    const c = await Contract.create({
      landlord: LANDLORD_ID,
      tenant: TENANT_ID,
      property: PROPERTY_ID,
      rent: 750,
      deposit: 750,
      startDate: new Date("2026-01-01"),
      endDate: new Date("2027-01-01"),
      region: "galicia",
      status: "active",
    });
    id = String(c._id);
  });
  afterEach(clearDb);

  it("deja pasar al propietario y al admin", async () => {
    await expect(ensureCanManageContract({ contractId: id, user: { id: LANDLORD_ID, role: "landlord" } })).resolves.toBeUndefined();
    await expect(ensureCanManageContract({ contractId: id, user: { id: "507f1f77bcf86cd799439098", role: "admin" } })).resolves.toBeUndefined();
  });

  it("lanza 403 para el inquilino", async () => {
    await expect(ensureCanManageContract({ contractId: id, user: { id: TENANT_ID, role: "tenant" } }))
      .rejects.toMatchObject({ status: 403, message: "forbidden" });
  });

  it("lanza 403 sin usuario", async () => {
    await expect(ensureCanManageContract({ contractId: id, user: null }))
      .rejects.toMatchObject({ status: 403, message: "unauthorized" });
  });

  it("lanza 400 con un id no válido", async () => {
    await expect(ensureCanManageContract({ contractId: "no-es-un-id", user: { id: LANDLORD_ID, role: "landlord" } }))
      .rejects.toMatchObject({ status: 400, message: "invalid_contract_id" });
  });

  it("lanza 404 si el contrato no existe", async () => {
    await expect(ensureCanManageContract({ contractId: "507f1f77bcf86cd799439077", user: { id: LANDLORD_ID, role: "landlord" } }))
      .rejects.toMatchObject({ status: 404, message: "not_found" });
  });
});
