import request from "supertest";
import { app } from "../../src/app";

describe("GET /api/clauses", () => {
  it("devuelve catálogo base+Galicia con paramsMeta", async () => {
    const res = await request(app).get("/api/clauses?region=galicia&version=1.0.0").expect(200);
    expect(res.body.version).toBe("1.0.0");
    expect(res.body.region).toBe("galicia");
    expect(Array.isArray(res.body.items)).toBe(true);
    const igvs = res.body.items.find((i: any) => i.id === "fianza_autonomica");
    expect(igvs).toBeTruthy();
    // paramsMeta es un objeto (sin campos si la cláusula no tiene parámetros), nunca "unknown"
    expect(igvs.paramsMeta.type).toBe("object");
    expect(igvs.paramsMeta.type).not.toBe("unknown");
  });

  it("serializa los parámetros de mascotas", async () => {
    const res = await request(app).get("/api/clauses?region=galicia&version=1.0.0").expect(200);
    const mascotas = res.body.items.find((i: any) => i.id === "mascotas");
    expect(mascotas.paramsMeta).toEqual({
      type: "object",
      fields: {
        permitidas: { type: "boolean" },
        limite: { type: "number", int: true, min: 0, max: 3, default: 0 },
      },
    });
  });

  it("falla si version no es soportada", async () => {
    const res = await request(app).get("/api/clauses?region=madrid&version=0.9.0").expect(400);
    expect(res.body.error).toBe("unsupported_catalog_version");
  });

  it("falla si region inválida", async () => {
    const res = await request(app).get("/api/clauses?region=venus").expect(400);
    expect(res.body.error).toBe("region_not_supported");
  });
});
