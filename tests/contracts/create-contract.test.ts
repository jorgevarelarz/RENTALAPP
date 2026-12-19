import request from "supertest";
import { app } from "../../src/app";
import { connectDb, disconnectDb, clearDb } from "../utils/db";
import { seedContractParties, LANDLORD_ID } from "../utils/contractParties";

describe("POST /api/contracts", () => {
  beforeAll(connectDb);
  afterAll(disconnectDb);
  afterEach(clearDb);

  it("crea contrato y genera pdfHash", async () => {
    await seedContractParties();
    const payload = {
      landlord: "507f1f77bcf86cd799439011",
      tenant: "507f1f77bcf86cd799439012",
      property: "507f1f77bcf86cd799439013",
      region: "galicia",
      rent: 750,
      deposit: 750,
      startDate: "2025-10-01",
      endDate: "2026-09-30",
      clauses: [
        { id: "duracion_prorroga", params: { mesesIniciales: 12, mesesProrroga: 12 } },
        { id: "fianza_autonomica", params: {} }
      ]
    };

    const res = await request(app).post("/api/contracts").set("x-user-id", LANDLORD_ID).send(payload).expect(201);

    expect(res.body.contract.region).toBe("galicia");
    expect(res.body.contract.pdfHash).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof res.body.contract.pdfPath).toBe("string");
  });

  const basePayload = {
    landlord: "507f1f77bcf86cd799439011",
    tenant: "507f1f77bcf86cd799439012",
    property: "507f1f77bcf86cd799439013",
    region: "galicia",
    rent: 750,
    deposit: 750,
    startDate: "2025-10-01",
    endDate: "2026-09-30",
  };

  it("rechaza una cláusula fuera de rango con invalid_clause_params", async () => {
    await seedContractParties();
    const res = await request(app)
      .post("/api/contracts")
      .set("x-user-id", LANDLORD_ID)
      .send({ ...basePayload, clauses: [{ id: "mascotas", params: { permitidas: true, limite: 9 } }] })
      .expect(400);

    expect(res.body.error).toBe("invalid_clause_params");
    expect(Array.isArray(res.body.details.formErrors)).toBe(true);
    expect(Array.isArray(res.body.details.fieldErrors.limite)).toBe(true);
    expect(res.body.details.fieldErrors.limite.length).toBeGreaterThan(0);
  });

  it("aplica los valores por defecto si la cláusula no trae params", async () => {
    await seedContractParties();
    const res = await request(app)
      .post("/api/contracts")
      .set("x-user-id", LANDLORD_ID)
      .send({ ...basePayload, clauses: [{ id: "retraso_pago" }] })
      .expect(201);

    const clause = res.body.contract.clauses.find((c: any) => c.id === "retraso_pago");
    expect(clause.params).toEqual({ diasGracia: 5, recargoPct: 0 });
  });
});
