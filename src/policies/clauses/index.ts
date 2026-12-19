import { ZodTypeAny } from "zod";
import { CLAUSES_BASE, CLAUSES_BY_REGION, CLAUSE_POLICY_VERSION } from "./catalog.v1";

type ClauseDef = {
  id: string;
  version: string;
  label: string;
  paramsSchema: ZodTypeAny;
  render: (params: any) => string;
};
type Catalog = Record<string, ClauseDef>;

/**
 * La región del inmueble es texto libre («Comunidad de Madrid», «Cataluña», «A Coruña, Galicia»…);
 * el catálogo solo conoce `madrid`, `galicia` y `catalunya`. Devuelve la clave o null si no encaja.
 * Misma regla que `contractRegion` del asistente (frontend/src/pages/contracts/contractDraft.ts).
 */
export function contractRegionKey(region?: string): string | null {
  const r = String(region || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!r) return null;
  if (r.includes("madrid")) return "madrid";
  if (r.includes("galicia") || r.includes("galiza")) return "galicia";
  if (r.includes("catalu") || r.includes("catalonia")) return "catalunya";
  return null;
}

/** Une base + cláusulas autonómicas según region */
export function getCatalogByRegion(region?: string): Catalog {
  const base: Catalog = CLAUSES_BASE as any;
  const r = (region || "").toLowerCase();
  if (r && !(CLAUSES_BY_REGION as any)[r]) {
    return {} as Catalog;
  }
  const regional: Catalog = (r && (CLAUSES_BY_REGION as any)[r]) || {};
  return { ...base, ...regional };
}

/**
 * Límite de un ZodNumber tal como lo escribió el catálogo: zod 4 da ±Infinity si no hay
 * límite y ±MAX_SAFE_INTEGER si solo hay `.int()`; en esos casos no se envía.
 */
function numberBound(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (Math.abs(value) === Number.MAX_SAFE_INTEGER) return undefined;
  return value;
}

/** Serializa un schema Zod (v4) a metadatos simples para formularios del front */
export function zodToMeta(schema: ZodTypeAny): any {
  const def: any = (schema as any)?._def;

  // Objetos
  if (def?.type === "object") {
    const shape = (schema as any).shape;
    const fields: Record<string, any> = {};
    for (const k of Object.keys(shape)) fields[k] = zodToMeta(shape[k]);
    return { type: "object", fields };
  }

  // Defaults / transformaciones (unwrap)
  if (def?.type === "default") {
    const inner = zodToMeta(def.innerType);
    inner.default = def.defaultValue;
    return inner;
  }
  if (def?.type === "pipe") {
    return zodToMeta(def.in);
  }

  // Primitivos
  if (def?.type === "number") {
    const num = schema as any;
    return {
      type: "number",
      int: !!num.isInt,
      min: numberBound(num.minValue),
      max: numberBound(num.maxValue),
    };
  }
  if (def?.type === "boolean") return { type: "boolean" };
  if (def?.type === "string") return { type: "string" };

  return { type: "unknown" };
}

export { CLAUSE_POLICY_VERSION };
