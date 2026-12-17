import { and, asc, eq } from "drizzle-orm";
import { PDFParse } from "pdf-parse";
import { BLOCK_CROPS } from "@shared/farm-block-geometry";
import { costPerAcre, priceIsOld } from "@shared/farming-cost";
import { catalogProblemChoices } from "./farming-catalog";
import { keepQuotedValue } from "@shared/farming-label";
import {
  farmCatalogProducts,
  farmDocuments,
  farmProductUses,
  farmProducts,
  platformAuditLog,
  platformModules,
  platformUsers,
} from "@shared/schema";
import { db } from "./db";

const EPA = /^\d+-\d+(-\d+)?$/;
const PAGE_BYTES = 15 * 1024 * 1024;
const CONFLICT = "Someone else changed this record. Reload it before saving.";
const NOTICES = new Set(["oral", "signs", "both", "either"]);
const APPLICATIONS = new Set(["foliar", "soil", "postharvest dip", "other"]);
const SEASONS = new Set(["year", "crop_cycle"]);

type Failure = { ok: false; status: number; message: string };
type Success<T> = { ok: true; value: T };
export type ProductActor = { userId: string | null; ipAddress: string | null; userAgent: string | null };

function fail(status: number, message: string): Failure {
  return { ok: false, status, message };
}

function sameTime(stored: Date | string, sent: unknown): boolean {
  if (typeof sent !== "string" || !sent) return false;
  return new Date(stored).getTime() === new Date(sent).getTime();
}

function iso(value: Date | string | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function text(value: unknown, label: string, max: number, required: boolean): { ok: true; value: string | null } | Failure {
  if (value === null || value === undefined || value === "") {
    return required ? fail(400, `${label} is required.`) : { ok: true, value: null };
  }
  if (typeof value !== "string") return fail(400, `${label} must be text.`);
  const trimmed = value.trim();
  if (!trimmed) return required ? fail(400, `${label} is required.`) : { ok: true, value: null };
  if (trimmed.length > max) return fail(400, `${label} is too long.`);
  return { ok: true, value: trimmed };
}

function num(value: unknown, label: string): { ok: true; value: number | null } | Failure {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(raw) || raw < 0) return fail(400, `${label} must be a number.`);
  return { ok: true, value: raw };
}

async function knownUser(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [person] = await db.select({ id: platformUsers.id }).from(platformUsers).where(eq(platformUsers.id, userId));
  return person ? userId : null;
}

async function audit(actor: ProductActor, action: string, entityId: string, changes: Record<string, unknown>) {
  const [moduleRow] = await db.select({ id: platformModules.id }).from(platformModules).where(eq(platformModules.moduleKey, "farming"));
  await db.insert(platformAuditLog).values({
    userId: await knownUser(actor.userId),
    moduleId: moduleRow?.id ?? null,
    action,
    entityType: "farm_products",
    entityId,
    changes,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });
}

type UseInput = {
  crop: string;
  targets: string[];
  rateMin: number | null;
  rateMax: number | null;
  rateUnit: string;
  reiHours: number | null;
  phiDays: number | null;
  minIntervalDays: number | null;
  maxApplicationsPerSeason: number | null;
  maxAmountPerAcrePerSeason: number | null;
  labelNotes: string | null;
  applicationType: string;
  seasonBasis: string | null;
  varietyWarnings: string | null;
  activityRei: { activity: string; hours: number }[];
  labelEvidence: Record<string, unknown>;
};

function readUse(raw: unknown): { ok: true; value: UseInput } | Failure {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail(400, "A crop use is not valid.");
  const body = raw as Record<string, unknown>;
  const crop = text(body.crop, "Crop", 30, true);
  if (!crop.ok || !crop.value) return crop.ok ? fail(400, "Crop is required.") : crop;
  if (!BLOCK_CROPS.includes(crop.value as (typeof BLOCK_CROPS)[number])) return fail(400, "That crop is not one of ours.");
  const targets = Array.isArray(body.targets) ? body.targets.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean) : [];
  if (targets.some((item) => item.length > 80) || targets.length > 20) return fail(400, "The targets are not valid.");
  const rateMin = num(body.rateMin, "Low rate");
  if (!rateMin.ok) return rateMin;
  const rateMax = num(body.rateMax, "High rate");
  if (!rateMax.ok) return rateMax;
  const rateUnit = text(body.rateUnit, "Rate unit", 20, true);
  if (!rateUnit.ok || !rateUnit.value) return rateUnit.ok ? fail(400, "Rate unit is required.") : rateUnit;
  const reiHours = num(body.reiHours, "Re-entry hours");
  if (!reiHours.ok) return reiHours;
  const phiDays = num(body.phiDays, "Days to harvest");
  if (!phiDays.ok) return phiDays;
  const minIntervalDays = num(body.minIntervalDays, "Days between sprays");
  if (!minIntervalDays.ok) return minIntervalDays;
  const maxApplications = num(body.maxApplicationsPerSeason, "Season applications");
  if (!maxApplications.ok) return maxApplications;
  const maxAmount = num(body.maxAmountPerAcrePerSeason, "Season amount");
  if (!maxAmount.ok) return maxAmount;
  const notes = text(body.labelNotes, "Label notes", 4000, false);
  if (!notes.ok) return notes;
  const application = text(body.applicationType ?? "foliar", "Application", 30, true);
  if (!application.ok || !application.value || !APPLICATIONS.has(application.value)) return fail(400, "Choose how this crop is treated.");
  const season = text(body.seasonBasis, "Season basis", 30, false);
  if (!season.ok) return season;
  if (season.value && !SEASONS.has(season.value)) return fail(400, "The season basis must be per year or per crop cycle.");
  const warnings = text(body.varietyWarnings, "Variety warnings", 2000, false);
  if (!warnings.ok) return warnings;
  const activityRei: { activity: string; hours: number }[] = [];
  if (Array.isArray(body.activityRei)) {
    for (const item of body.activityRei) {
      if (!item || typeof item !== "object") return fail(400, "An activity re-entry is not valid.");
      const row = item as Record<string, unknown>;
      const activity = text(row.activity, "Activity", 80, true);
      const hours = num(row.hours, "Activity hours");
      if (!activity.ok || !activity.value || !hours.ok || hours.value === null) return fail(400, "An activity re-entry needs a name and hours.");
      activityRei.push({ activity: activity.value, hours: hours.value });
    }
  }
  return {
    ok: true,
    value: {
      crop: crop.value,
      targets,
      rateMin: rateMin.value,
      rateMax: rateMax.value,
      rateUnit: rateUnit.value,
      reiHours: reiHours.value,
      phiDays: phiDays.value === null ? null : Math.round(phiDays.value),
      minIntervalDays: minIntervalDays.value === null ? null : Math.round(minIntervalDays.value),
      maxApplicationsPerSeason: maxApplications.value === null ? null : Math.round(maxApplications.value),
      maxAmountPerAcrePerSeason: maxAmount.value,
      labelNotes: notes.value,
      applicationType: application.value,
      seasonBasis: season.value,
      varietyWarnings: warnings.value,
      activityRei,
      labelEvidence: body.labelEvidence && typeof body.labelEvidence === "object" && !Array.isArray(body.labelEvidence) ? body.labelEvidence as Record<string, unknown> : {},
    },
  };
}

function presentUse(row: typeof farmProductUses.$inferSelect) {
  return {
    id: row.id,
    crop: row.crop,
    targets: row.targets,
    rateMin: row.rateMin,
    rateMax: row.rateMax,
    rateUnit: row.rateUnit,
    reiHours: row.reiHours,
    phiDays: row.phiDays,
    minIntervalDays: row.minIntervalDays,
    maxApplicationsPerSeason: row.maxApplicationsPerSeason,
    maxAmountPerAcrePerSeason: row.maxAmountPerAcrePerSeason,
    labelNotes: row.labelNotes,
    applicationType: row.applicationType,
    seasonBasis: row.seasonBasis,
    varietyWarnings: row.varietyWarnings,
    activityRei: row.activityRei,
    labelEvidence: row.labelEvidence,
  };
}

function presentProduct(row: typeof farmProducts.$inferSelect, uses: ReturnType<typeof presentUse>[], seePrice: boolean, gallonsPerAcre: number | null) {
  const priced = uses.map((use) => {
    if (!seePrice || row.unitCost === null || row.unitCost === undefined) return { crop: use.crop, cost: null as null, message: seePrice ? "Add price" : null };
    const cost = costPerAcre({
      rateMin: use.rateMin === null ? null : Number(use.rateMin),
      rateMax: use.rateMax === null ? null : Number(use.rateMax),
      rateUnit: use.rateUnit,
      stockUnit: row.stockUnit,
      unitCost: Number(row.unitCost),
      gallonsPerAcre,
    });
    return { crop: use.crop, cost: cost.ok ? { low: cost.low, high: cost.high } : null, message: cost.ok ? null : cost.message };
  });
  const high = Math.max(0, ...priced.flatMap((item) => item.cost ? [item.cost.high] : []));
  return {
    id: row.id,
    name: row.name,
    productType: row.productType,
    isPesticide: row.isPesticide,
    epaRegNo: row.epaRegNo,
    epaExempt: row.epaExempt,
    activeIngredients: row.activeIngredients,
    resistanceGroups: row.resistanceGroups,
    signalWord: row.signalWord,
    restrictedUse: row.restrictedUse,
    stockUnit: row.stockUnit,
    ppe: row.ppe,
    pollinatorWarning: row.pollinatorWarning,
    fieldSignsRequired: row.fieldSignsRequired,
    respirator: row.respirator,
    workerNotice: row.workerNotice,
    afterSprayDuties: row.afterSprayDuties,
    mixConflicts: row.mixConflicts,
    stateRegistrationStatus: row.stateRegistrationStatus,
    stateRegistrationExpires: row.stateRegistrationExpires,
    stateRestrictedUse: row.stateRestrictedUse,
    stateCheckedAt: iso(row.stateCheckedAt),
    labelDocumentId: row.labelDocumentId,
    sdsDocumentId: row.sdsDocumentId,
    labelVerifiedAt: iso(row.labelVerifiedAt),
    verified: Boolean(row.labelVerifiedAt),
    active: row.active,
    notes: row.notes,
    updatedAt: iso(row.updatedAt),
    uses,
    costs: seePrice ? priced : [],
    price: seePrice ? {
      unitCost: row.unitCost,
      asOf: row.unitCostAsOf,
      source: row.unitCostSource,
      old: priceIsOld(row.unitCostAsOf, new Date().toISOString().slice(0, 10)),
      note: "Fuel, labor and adjuvants are not included.",
      sort: row.unitCost === null ? null : high,
    } : null,
    registrationExpired: Boolean(row.stateRegistrationExpires && row.stateRegistrationExpires < new Date().toISOString().slice(0, 10)),
  };
}

async function loadUses(productId: string) {
  return db.select().from(farmProductUses).where(eq(farmProductUses.productId, productId)).orderBy(asc(farmProductUses.crop));
}

export async function listOurProducts(query: Record<string, unknown>, seePrice: boolean) {
  const fruit = typeof query.fruit === "string" ? query.fruit : "";
  const problem = typeof query.problem === "string" ? query.problem : "";
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const rows = await db.select().from(farmProducts).orderBy(asc(farmProducts.name));
  const uses = await db.select().from(farmProductUses);
  const gallons = query.gpa === undefined || query.gpa === "" ? null : Number(query.gpa);
  const items = rows.map((row) => presentProduct(row, uses.filter((use) => use.productId === row.id).map(presentUse), seePrice, Number.isFinite(gallons) ? gallons : null));
  const filtered = items.filter((item) => {
    if (!item.active && query.retired !== "1") return false;
    if (q && !`${item.name} ${item.epaRegNo ?? ""}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (fruit && !item.uses.some((use) => use.crop === fruit)) return false;
    if (problem && !item.uses.some((use) => (!fruit || use.crop === fruit) && use.targets.includes(problem))) return false;
    return true;
  });
  if (query.sort === "cost" && seePrice) {
    filtered.sort((left, right) => {
      const a = left.price?.sort;
      const b = right.price?.sort;
      if (a === null || a === undefined) return 1;
      if (b === null || b === undefined) return -1;
      return b - a;
    });
  }
  return { total: filtered.length, products: filtered, problems: catalogProblemChoices() };
}

export async function getOurProduct(id: string, seePrice: boolean) {
  const [row] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!row) return fail(404, "That product was not found.");
  const uses = await loadUses(id);
  const [catalog] = row.epaRegNo ? await db.select({ resistanceGroups: farmCatalogProducts.resistanceGroups }).from(farmCatalogProducts).where(eq(farmCatalogProducts.epaRegNo, row.epaRegNo)) : [];
  const product = presentProduct(row, uses.map(presentUse), seePrice, null);
  return { ok: true as const, product: { ...product, catalogGroups: catalog?.resistanceGroups ?? [] } };
}

export async function createOurProduct(body: Record<string, unknown>, actor: ProductActor): Promise<Success<{ id: string }> | Failure> {
  const pesticide = body.isPesticide !== false;
  const name = text(body.name, "Name", 200, true);
  if (!name.ok || !name.value) return name.ok ? fail(400, "Name is required.") : name;
  const stock = text(body.stockUnit, "Stock unit", 20, true);
  if (!stock.ok || !stock.value) return stock.ok ? fail(400, "Stock unit is required.") : stock;
  let epa: string | null = null;
  let ingredients: unknown = [];
  let groups: string[] = [];
  let signal: string | null = null;
  let restricted = false;
  if (pesticide && body.epaExempt !== true) {
    const number = text(body.epaRegNo, "EPA number", 40, true);
    if (!number.ok || !number.value) return number.ok ? fail(400, "EPA number is required.") : number;
    if (!EPA.test(number.value)) return fail(400, "The EPA number must look like 12345-67 or 12345-67-890.");
    const [catalog] = await db.select().from(farmCatalogProducts).where(eq(farmCatalogProducts.epaRegNo, number.value));
    if (!catalog && body.manual !== true) return fail(400, "That EPA number is not in the catalog. Enter the product from the container.");
    epa = number.value;
    if (catalog) {
      ingredients = catalog.activeIngredients;
      groups = catalog.resistanceGroups;
      signal = catalog.signalWord;
      restricted = catalog.restrictedUse === true;
    }
  }
  const [saved] = await db.insert(farmProducts).values({
    name: name.value,
    productType: pesticide ? "pesticide" : "nutrient",
    isPesticide: pesticide,
    epaRegNo: epa,
    epaExempt: body.epaExempt === true,
    activeIngredients: ingredients as never,
    resistanceGroups: groups,
    signalWord: signal,
    restrictedUse: restricted,
    stockUnit: stock.value,
  }).returning({ id: farmProducts.id });
  await audit(actor, "farm_product_create", saved.id, { name: name.value, epaRegNo: epa });
  return { ok: true, value: { id: saved.id } };
}

export async function saveOurProduct(id: string, body: Record<string, unknown>, actor: ProductActor): Promise<Success<{ updatedAt: string | null }> | Failure> {
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current) return fail(404, "That product was not found.");
  if (!sameTime(current.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
  const name = text(body.name ?? current.name, "Name", 200, true);
  if (!name.ok) return name;
  if (!name.value) return fail(400, "Name is required.");
  const productName = name.value;
  const stock = text(body.stockUnit ?? current.stockUnit, "Stock unit", 20, true);
  if (!stock.ok) return stock;
  if (!stock.value) return fail(400, "Stock unit is required.");
  const unitName = stock.value;
  const signal = text(body.signalWord, "Signal word", 20, false);
  if (!signal.ok) return signal;
  const ppe = text(body.ppe, "Protective gear", 4000, false);
  if (!ppe.ok) return ppe;
  const pollinator = text(body.pollinatorWarning, "Pollinator warning", 2000, false);
  if (!pollinator.ok) return pollinator;
  const respirator = text(body.respirator, "Respirator", 2000, false);
  if (!respirator.ok) return respirator;
  const notice = text(body.workerNotice, "Worker notice", 20, false);
  if (!notice.ok) return notice;
  if (notice.value && !NOTICES.has(notice.value)) return fail(400, "Worker notice must be oral, signs, both, or either.");
  const groups = text(body.resistanceGroupsText, "Resistance group", 200, false);
  if (!groups.ok) return groups;
  const stateStatus = text(body.stateRegistrationStatus, "Massachusetts status", 20, false);
  if (!stateStatus.ok) return stateStatus;
  const stateExpires = text(body.stateRegistrationExpires, "Massachusetts expiration", 10, false);
  if (!stateExpires.ok) return stateExpires;
  if (stateExpires.value && !/^\d{4}-\d{2}-\d{2}$/.test(stateExpires.value)) return fail(400, "Massachusetts expiration must be a date.");
  if (!Array.isArray(body.uses)) return fail(400, "The crop uses are missing.");
  const uses: UseInput[] = [];
  for (const raw of body.uses) {
    const use = readUse(raw);
    if (!use.ok) return use;
    uses.push(use.value);
  }
  if (new Set(uses.map((use) => use.crop)).size !== uses.length) return fail(400, "Each crop is listed once.");
  const saved = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(farmProducts).where(eq(farmProducts.id, id));
    if (!locked || !sameTime(locked.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
    await tx.delete(farmProductUses).where(eq(farmProductUses.productId, id));
    if (uses.length) {
      await tx.insert(farmProductUses).values(uses.map((use) => ({
        productId: id,
        crop: use.crop,
        targets: use.targets,
        rateMin: use.rateMin === null ? null : String(use.rateMin),
        rateMax: use.rateMax === null ? null : String(use.rateMax),
        rateUnit: use.rateUnit,
        reiHours: use.reiHours === null ? null : String(use.reiHours),
        phiDays: use.phiDays,
        minIntervalDays: use.minIntervalDays,
        maxApplicationsPerSeason: use.maxApplicationsPerSeason,
        maxAmountPerAcrePerSeason: use.maxAmountPerAcrePerSeason === null ? null : String(use.maxAmountPerAcrePerSeason),
        labelNotes: use.labelNotes,
        applicationType: use.applicationType,
        seasonBasis: use.seasonBasis,
        varietyWarnings: use.varietyWarnings,
        activityRei: use.activityRei,
        labelEvidence: use.labelEvidence,
      })));
    }
    const [updated] = await tx.update(farmProducts).set({
      name: productName,
      stockUnit: unitName,
      signalWord: signal.value,
      restrictedUse: body.restrictedUse === true,
      ppe: ppe.value,
      pollinatorWarning: pollinator.value,
      fieldSignsRequired: body.fieldSignsRequired === true,
      respirator: respirator.value,
      workerNotice: notice.value,
      afterSprayDuties: Array.isArray(body.afterSprayDuties) ? body.afterSprayDuties : [],
      mixConflicts: Array.isArray(body.mixConflicts) ? body.mixConflicts : [],
      resistanceGroups: groups.value ? groups.value.split(",").map((item) => item.trim()).filter(Boolean) : locked.resistanceGroups,
      stateRegistrationStatus: stateStatus.value,
      stateRegistrationExpires: stateExpires.value,
      stateRestrictedUse: body.stateRestrictedUse === true,
      stateCheckedBy: await knownUser(actor.userId),
      stateCheckedAt: new Date(),
      labelVerifiedBy: null,
      labelVerifiedAt: null,
      updatedAt: new Date(),
    }).where(eq(farmProducts.id, id)).returning({ updatedAt: farmProducts.updatedAt });
    return { ok: true as const, updatedAt: iso(updated.updatedAt) };
  });
  if (!saved.ok) return saved;
  await audit(actor, "farm_product_save", id, { name: productName });
  return { ok: true, value: { updatedAt: saved.updatedAt } };
}

export async function saveProductPrice(id: string, body: Record<string, unknown>, actor: ProductActor): Promise<Success<{ updatedAt: string | null }> | Failure> {
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current) return fail(404, "That product was not found.");
  if (!sameTime(current.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
  const cost = num(body.unitCost, "Price");
  if (!cost.ok || cost.value === null) return cost.ok ? fail(400, "Price is required.") : cost;
  const asOf = text(body.unitCostAsOf, "Price date", 10, true);
  if (!asOf.ok || !asOf.value || !/^\d{4}-\d{2}-\d{2}$/.test(asOf.value)) return fail(400, "Price date must be a date.");
  const source = text(body.unitCostSource, "Invoice or quote", 200, true);
  if (!source.ok || !source.value) return source.ok ? fail(400, "Say whether this price is from an invoice or a quote.") : source;
  const [updated] = await db.update(farmProducts).set({
    unitCost: String(cost.value),
    unitCostAsOf: asOf.value,
    unitCostSource: source.value,
    updatedAt: new Date(),
  }).where(and(eq(farmProducts.id, id), eq(farmProducts.updatedAt, current.updatedAt))).returning({ updatedAt: farmProducts.updatedAt });
  if (!updated) return fail(409, CONFLICT);
  await audit(actor, "farm_product_price", id, { asOf: asOf.value, source: source.value });
  return { ok: true, value: { updatedAt: iso(updated.updatedAt) } };
}

export async function uploadProductFile(id: string, kind: "label" | "sds", file: { buffer: Buffer; originalname: string }, actor: ProductActor): Promise<Success<{ documentId: string }> | Failure> {
  if (file.buffer.length === 0 || file.buffer.length > PAGE_BYTES) return fail(400, "The file must be 15 MB or smaller.");
  if (file.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return fail(400, "The label and the safety sheet must be PDFs.");
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current) return fail(404, "That product was not found.");
  const name = (file.originalname || kind).replace(/[/\\]/g, "").slice(0, 200) || kind;
  const [document] = await db.insert(farmDocuments).values({
    kind,
    filename: name,
    mimeType: "application/pdf",
    fileSize: file.buffer.length,
    content: file.buffer,
    uploadedById: await knownUser(actor.userId),
  }).returning({ id: farmDocuments.id });
  await db.update(farmProducts).set({
    ...(kind === "label" ? { labelDocumentId: document.id, labelVerifiedBy: null, labelVerifiedAt: null } : { sdsDocumentId: document.id }),
    updatedAt: new Date(),
  }).where(eq(farmProducts.id, id));
  await audit(actor, "farm_product_file", id, { kind });
  return { ok: true, value: { documentId: document.id } };
}

export async function verifyOurProduct(id: string, body: Record<string, unknown>, actor: ProductActor): Promise<Success<{ updatedAt: string | null }> | Failure> {
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current) return fail(404, "That product was not found.");
  if (!sameTime(current.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
  if (body.compared !== true) return fail(400, "Compare the EPA number and each value with the container before verifying.");
  if (current.isPesticide) {
    if (!current.labelDocumentId) return fail(400, "Attach the label before verifying.");
    if (current.stateRegistrationStatus !== "registered") return fail(400, "Record a current Massachusetts registration before verifying.");
    if (!current.stateRegistrationExpires || current.stateRegistrationExpires < new Date().toISOString().slice(0, 10)) {
      return fail(400, "The Massachusetts registration is missing or has expired.");
    }
    const uses = await loadUses(id);
    if (uses.length === 0 || uses.some((use) => use.reiHours === null || use.phiDays === null)) {
      return fail(400, "Every crop needs re-entry hours and days to harvest before verifying.");
    }
  }
  const [updated] = await db.update(farmProducts).set({
    labelVerifiedBy: await knownUser(actor.userId),
    labelVerifiedAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(farmProducts.id, id)).returning({ updatedAt: farmProducts.updatedAt });
  await audit(actor, "farm_product_verify", id, {});
  return { ok: true, value: { updatedAt: iso(updated.updatedAt) } };
}

export async function retireOurProduct(id: string, actor: ProductActor): Promise<Success<{ active: false }> | Failure> {
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current) return fail(404, "That product was not found.");
  await db.update(farmProducts).set({ active: false, updatedAt: new Date() }).where(eq(farmProducts.id, id));
  await audit(actor, "farm_product_retire", id, {});
  return { ok: true, value: { active: false } };
}

async function askModel(system: string, user: string): Promise<Success<{ text: string }> | Failure> {
  if (!process.env.OPENAI_API_KEY) return fail(503, "AI is not configured: the OpenAI API key (OPENAI_API_KEY) is missing on the server.");
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o",
        temperature: 0,
        messages: [{ role: "system", content: system }, { role: "user", content: user.slice(0, 80000) }],
      }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    console.error(`[Farming] label reading failed: ${name}`);
    return fail(502, "The label could not be read.");
  }
  if (!response.ok) return fail(502, "The label could not be read.");
  const payload = await response.json() as { choices?: { finish_reason?: string; message?: { content?: string } }[] };
  if (payload.choices?.[0]?.finish_reason !== "stop") return fail(502, "The label reading was cut off. Nothing was saved.");
  return { ok: true, value: { text: payload.choices[0]?.message?.content ?? "" } };
}

export async function readProductLabel(id: string, actor: ProductActor): Promise<Success<{ updatedAt: string | null; blank: string[] }> | Failure> {
  const [current] = await db.select().from(farmProducts).where(eq(farmProducts.id, id));
  if (!current?.labelDocumentId) return fail(400, "Attach the label before reading it.");
  const [document] = await db.select().from(farmDocuments).where(eq(farmDocuments.id, current.labelDocumentId));
  if (!document) return fail(400, "Attach the label before reading it.");
  const parser = new PDFParse({ data: document.content });
  const parsed = await parser.getText();
  const pages = parsed.pages.map((page) => `Page ${page.num}\n${page.text}`).join("\n\n");
  const answer = await askModel(
    "Read only the label text. Return JSON. For every value include page and sentence copied exactly from that page. Never use outside knowledge. If the sentence is not on the page, omit the value.",
    pages,
  );
  if (!answer.ok) return answer;
  let draft: Record<string, unknown> = {};
  try {
    draft = JSON.parse(answer.value.text.replace(/^```json\s*|```$/g, "")) as Record<string, unknown>;
  } catch {
    return fail(502, "The label reading was not usable. Nothing was saved.");
  }
  const blank: string[] = [];
  const pageText = (page: unknown) => parsed.pages.find((item) => item.num === Number(page))?.text ?? "";
  const quoted = (key: string, value: unknown, page: unknown, sentence: unknown) => {
    const kept = keepQuotedValue(pageText(page), value, sentence);
    if (kept.value === null) blank.push(key);
    return kept;
  };
  const signal = quoted("signalWord", draft.signalWord, (draft.signal as { page?: unknown } | undefined)?.page, (draft.signal as { sentence?: unknown } | undefined)?.sentence);
  await db.update(farmProducts).set({
    signalWord: typeof signal.value === "string" ? signal.value.slice(0, 20) : current.signalWord,
    respirator: current.respirator ?? "none stated",
    labelVerifiedBy: null,
    labelVerifiedAt: null,
    updatedAt: new Date(),
  }).where(eq(farmProducts.id, id));
  await audit(actor, "farm_product_read_label", id, { blank });
  const [updated] = await db.select({ updatedAt: farmProducts.updatedAt }).from(farmProducts).where(eq(farmProducts.id, id));
  return { ok: true, value: { updatedAt: iso(updated?.updatedAt ?? null), blank } };
}

export async function readProductDocument(id: string): Promise<Success<{ filename: string; mimeType: string; content: Buffer }> | Failure> {
  const [document] = await db.select({
    filename: farmDocuments.filename,
    mimeType: farmDocuments.mimeType,
    content: farmDocuments.content,
  }).from(farmDocuments).where(eq(farmDocuments.id, id));
  if (!document) return fail(404, "That file was not found.");
  return { ok: true, value: document };
}
