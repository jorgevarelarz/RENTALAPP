import request from "supertest";
import { app } from "../../src/app";
import { connectDb, disconnectDb, clearDb } from "../utils/db";
import { seedContractParties, LANDLORD_ID, TENANT_ID, PROPERTY_ID } from "../utils/contractParties";
import { Contract } from "../../src/models/contract.model";
import { Property } from "../../src/models/property.model";
import * as notification from "../../src/utils/notification";

const AGENCY_ID = "507f1f77bcf86cd799439031";
const STRANGER_ID = "507f1f77bcf86cd799439099";
const ADMIN_ID = "507f1f77bcf86cd799439098";
const HOUR = 60 * 60 * 1000;

const as = (req: request.Test, userId: string, role: string) =>
  req.set("x-user-id", userId).set("x-user-role", role);

describe("Terminar, activar y enviar avisos exige permiso de gestión", () => {
  let reminderSpy: jest.SpyInstance;
  let renewalSpy: jest.SpyInstance;

  const createContract = async (status: string, extra: Record<string, unknown> = {}) => {
    const c = await Contract.create({
      landlord: LANDLORD_ID,
      tenant: TENANT_ID,
      property: PROPERTY_ID,
      rent: 750,
      deposit: 750,
      startDate: new Date(Date.now() - 30 * 24 * HOUR),
      endDate: new Date(Date.now() + 335 * 24 * HOUR),
      region: "galicia",
      status,
      ...extra,
    });
    return String(c._id);
  };

  beforeAll(connectDb);
  afterAll(disconnectDb);
  beforeEach(async () => {
    await seedContractParties({ agencyId: AGENCY_ID });
    reminderSpy = jest.spyOn(notification, "sendRentReminderEmail").mockResolvedValue("sent");
    renewalSpy = jest.spyOn(notification, "sendContractRenewalNotification").mockResolvedValue("sent");
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await clearDb();
  });

  it("el inquilino recibe 403 al terminar y el contrato sigue activo", async () => {
    const id = await createContract("active");
    await as(request(app).post(`/api/contracts/${id}/terminate`), TENANT_ID, "tenant")
      .send({ reason: "me_voy" })
      .expect(403);
    const c: any = await Contract.findById(id).lean();
    expect(c.status).toBe("active");
    expect((c.history || []).some((h: any) => h.action === "TERMINATED")).toBe(false);
  });

  it("el inquilino recibe 403 al activar y el contrato sigue firmado", async () => {
    const id = await createContract("signed");
    await as(request(app).post(`/api/contracts/${id}/activate`), TENANT_ID, "tenant").send().expect(403);
    const c: any = await Contract.findById(id).lean();
    expect(c.status).toBe("signed");
  });

  it("el inquilino recibe 403 en remind y renew y no se envía correo", async () => {
    const id = await createContract("active");
    await as(request(app).post(`/api/contracts/${id}/remind`), TENANT_ID, "tenant").send().expect(403);
    await as(request(app).post(`/api/contracts/${id}/renew`), TENANT_ID, "tenant").send().expect(403);
    expect(reminderSpy).not.toHaveBeenCalled();
    expect(renewalSpy).not.toHaveBeenCalled();
    const c: any = await Contract.findById(id).lean();
    expect(c.history || []).toHaveLength(0);
  });

  it("quien no es parte del contrato recibe 403 en las cuatro rutas", async () => {
    const id = await createContract("signed");
    for (const action of ["terminate", "activate", "remind", "renew"]) {
      await as(request(app).post(`/api/contracts/${id}/${action}`), STRANGER_ID, "landlord").send().expect(403);
    }
    expect(reminderSpy).not.toHaveBeenCalled();
    expect(renewalSpy).not.toHaveBeenCalled();
  });

  it("el propietario puede activar y terminar", async () => {
    const id = await createContract("signed");
    const act = await as(request(app).post(`/api/contracts/${id}/activate`), LANDLORD_ID, "landlord").send().expect(200);
    expect(act.body.status).toBe("active");
    const term = await as(request(app).post(`/api/contracts/${id}/terminate`), LANDLORD_ID, "landlord")
      .send({ reason: "mutuo_acuerdo" })
      .expect(200);
    expect(term.body.status).toBe("terminated");
  });

  it("la agencia gestora con manage puede terminar; sin manage, 403", async () => {
    const id = await createContract("active", { agencyId: AGENCY_ID });
    await Property.updateOne({ _id: PROPERTY_ID }, { agencyAccess: "status_only" });
    await as(request(app).post(`/api/contracts/${id}/terminate`), AGENCY_ID, "agency").send().expect(403);
    expect(((await Contract.findById(id).lean()) as any).status).toBe("active");

    await Property.updateOne({ _id: PROPERTY_ID }, { agencyAccess: "manage" });
    const res = await as(request(app).post(`/api/contracts/${id}/terminate`), AGENCY_ID, "agency").send().expect(200);
    expect(res.body.status).toBe("terminated");
  });

  it("el admin puede terminar", async () => {
    const id = await createContract("active");
    const res = await as(request(app).post(`/api/contracts/${id}/terminate`), ADMIN_ID, "admin").send().expect(200);
    expect(res.body.status).toBe("terminated");
  });

  it("un segundo remind el mismo día da 429 y no envía otro correo", async () => {
    const id = await createContract("active");
    await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send().expect(200);
    const res = await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send().expect(429);
    expect(res.body).toEqual({ error: "reminder_too_soon" });
    expect(reminderSpy).toHaveBeenCalledTimes(1);
  });

  it("remind vuelve a funcionar pasadas 24 h", async () => {
    const id = await createContract("active", {
      history: [{ ts: new Date(Date.now() - 25 * HOUR), action: "rentReminderSent", payload: {} }],
    });
    await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send().expect(200);
    expect(reminderSpy).toHaveBeenCalledTimes(1);
  });

  it("un segundo renew da 429 y remind no bloquea renew", async () => {
    const id = await createContract("active");
    await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send().expect(200);
    await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send().expect(200);
    const calls = renewalSpy.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    const res = await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send().expect(429);
    expect(res.body).toEqual({ error: "renewal_notice_too_soon" });
    expect(renewalSpy).toHaveBeenCalledTimes(calls);
  });

  it("si el recordatorio no sale, no consume el límite y se puede reintentar enseguida", async () => {
    const id = await createContract("active");
    reminderSpy.mockResolvedValueOnce("failed");
    const first = await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send();
    expect(first.status).toBe(502);
    expect(first.body).toEqual({ error: "rent_reminder_failed" });
    const c: any = await Contract.findById(id).lean();
    expect((c.history || []).some((h: any) => h.action === "rentReminderSent")).toBe(false);
    await as(request(app).post(`/api/contracts/${id}/remind`), LANDLORD_ID, "landlord").send().expect(200);
    expect(reminderSpy).toHaveBeenCalledTimes(2);
  });

  it("si ningún aviso de renovación sale, no consume el límite y se puede reintentar enseguida", async () => {
    const id = await createContract("active");
    renewalSpy.mockResolvedValue("not_configured");
    const first = await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send();
    expect(first.status).toBe(502);
    expect(first.body).toEqual({ error: "renewal_notice_failed" });
    const c: any = await Contract.findById(id).lean();
    expect((c.history || []).some((h: any) => h.action === "renewalNoticeSent")).toBe(false);
    renewalSpy.mockResolvedValue("sent");
    await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send().expect(200);
  });

  it("si el aviso de renovación solo llega a una parte, lo informa y el reintento solo envía a la que falló", async () => {
    const id = await createContract("active");
    const landlordEmail = `casero-${LANDLORD_ID}@test.com`;
    const tenantEmail = `inquilina-${TENANT_ID}@test.com`;
    renewalSpy.mockImplementation(async (to: string) => (to === tenantEmail ? "failed" : "sent"));

    const first = await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send();
    expect(first.status).toBe(207);
    expect(first.body).toEqual({ error: "renewal_notice_partial", sent: ["landlord"], failed: ["tenant"] });

    renewalSpy.mockClear();
    renewalSpy.mockResolvedValue("sent");
    const retry = await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send();
    expect(retry.status).toBe(200);
    expect(renewalSpy).toHaveBeenCalledTimes(1);
    expect(renewalSpy.mock.calls[0][0]).toBe(tenantEmail);
    expect(renewalSpy).not.toHaveBeenCalledWith(landlordEmail, expect.anything(), expect.anything());

    renewalSpy.mockClear();
    const third = await as(request(app).post(`/api/contracts/${id}/renew`), LANDLORD_ID, "landlord").send().expect(429);
    expect(third.body).toEqual({ error: "renewal_notice_too_soon" });
    expect(renewalSpy).not.toHaveBeenCalled();
  });
});
