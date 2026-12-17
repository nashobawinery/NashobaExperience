import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  addCalendarDays,
  addHours,
  formatNewYork,
  formatNewYorkDay,
  mixClearance,
  newYorkDate,
  productTotal,
  stillClosed,
  tankLoads,
  treatedAcres,
  waterGallons,
  type Coverage,
} from "@shared/farming-calc";
import { intervalOpen, mixDecision, namesConflict, readMixRules, seasonBlocked } from "@shared/farming-rules";
import {
  farmApplicators,
  farmBlocks,
  farmLocations,
  farmProductUses,
  farmProducts,
  farmRows,
  farmSettings,
  farmSprayBlocks,
  farmSprayProducts,
  farmSprayers,
  farmSprays,
  farmWpsPostings,
  platformAuditLog,
  platformModules,
  platformUsers,
} from "@shared/schema";
import { db } from "./db";

const CONFLICT = "Someone else changed this record. Reload it before saving.";
const COVERAGES = new Set<Coverage>(["full", "alternate_row", "selected_rows", "spot"]);

type Failure = { ok: false; status: number; message: string; updatedAt?: string | null };
type Success<T> = { ok: true; value: T };
export type SprayActor = { userId: string | null; ipAddress: string | null; userAgent: string | null };
type ScoutTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

class SprayStop extends Error {
  failure: Failure;
  constructor(failure: Failure) {
    super(failure.message);
    this.failure = failure;
  }
}

function fail(status: number, message: string, updatedAt?: string | null): Failure {
  return { ok: false, status, message, updatedAt };
}

function iso(value: Date | string | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function sameTime(stored: Date | string, sent: unknown): boolean {
  if (typeof sent !== "string" || !sent) return false;
  return new Date(stored).getTime() === new Date(sent).getTime();
}

async function knownUser(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [person] = await db.select({ id: platformUsers.id }).from(platformUsers).where(eq(platformUsers.id, userId));
  return person ? userId : null;
}

async function audit(tx: ScoutTx, actor: SprayActor, action: string, entityId: string, changes: Record<string, unknown>) {
  const [moduleRow] = await tx.select({ id: platformModules.id }).from(platformModules).where(eq(platformModules.moduleKey, "farming"));
  await tx.insert(platformAuditLog).values({
    userId: await knownUser(actor.userId),
    moduleId: moduleRow?.id ?? null,
    action,
    entityType: "farm_sprays",
    entityId,
    changes,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });
}

type BlockChoice = { blockId: string; coverage: Coverage; rowLabels: string[]; spotAcres: number | null };
type ProductChoice = { productId: string; rate: number; rateUnit: string };

function readBlocks(value: unknown): BlockChoice[] | Failure {
  if (!Array.isArray(value) || value.length === 0) return fail(400, "Mark at least one block.");
  const choices: BlockChoice[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return fail(400, "A block choice is not valid.");
    const row = item as Record<string, unknown>;
    if (typeof row.blockId !== "string" || !COVERAGES.has(row.coverage as Coverage)) return fail(400, "Choose a block and how much of it was sprayed.");
    const spot = row.spotAcres === null || row.spotAcres === undefined || row.spotAcres === "" ? null : Number(row.spotAcres);
    choices.push({
      blockId: row.blockId,
      coverage: row.coverage as Coverage,
      rowLabels: Array.isArray(row.rowLabels) ? row.rowLabels.filter((label): label is string => typeof label === "string") : [],
      spotAcres: spot !== null && Number.isFinite(spot) ? spot : null,
    });
  }
  if (new Set(choices.map((choice) => choice.blockId)).size !== choices.length) return fail(400, "Each block is marked once.");
  return choices;
}

function readProducts(value: unknown): ProductChoice[] | Failure {
  if (!Array.isArray(value) || value.length === 0) return fail(400, "Choose at least one product.");
  const choices: ProductChoice[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return fail(400, "A product choice is not valid.");
    const row = item as Record<string, unknown>;
    const rate = Number(row.rate);
    if (typeof row.productId !== "string" || typeof row.rateUnit !== "string" || !(rate > 0)) return fail(400, "Each product needs a rate.");
    choices.push({ productId: row.productId, rate, rateUnit: row.rateUnit });
  }
  if (new Set(choices.map((choice) => choice.productId)).size !== choices.length) return fail(400, "Each product is listed once.");
  return choices;
}

async function prepare(body: Record<string, unknown>, finishing: boolean) {
  const blocks = readBlocks(body.blocks);
  if (!Array.isArray(blocks)) return blocks;
  const products = readProducts(body.products);
  if (!Array.isArray(products)) return products;
  const rows = await db.select().from(farmBlocks).where(inArray(farmBlocks.id, blocks.map((block) => block.blockId)));
  const storedRows = await db.select().from(farmRows).where(inArray(farmRows.blockId, blocks.map((block) => block.blockId)));
  if (rows.length !== blocks.length) return fail(400, "One of the blocks was not found.");
  const locations = new Set(rows.map((row) => row.locationId));
  if (locations.size !== 1 || !rows[0]?.locationId) return fail(400, "A spray covers one location. Start another record for a second location.");
  const [location] = await db.select().from(farmLocations).where(eq(farmLocations.id, rows[0].locationId));
  if (!location) return fail(400, "That location was not found.");
  const productRows = await db.select().from(farmProducts).where(inArray(farmProducts.id, products.map((product) => product.productId)));
  if (productRows.length !== products.length) return fail(400, "One of the products was not found.");
  const uses = await db.select().from(farmProductUses).where(inArray(farmProductUses.productId, products.map((product) => product.productId)));
  const problems: { code: string; message: string }[] = [];
  for (const choice of products) {
    const product = productRows.find((row) => row.id === choice.productId);
    if (!product) continue;
    if (product.isPesticide && !product.labelVerifiedAt) problems.push({ code: "unverified", message: `${product.name} is not a verified label.` });
    for (const block of rows) {
      const use = uses.find((item) => item.productId === product.id && item.crop === block.crop);
      if (product.isPesticide && (!use || use.applicationType === "postharvest dip")) {
        problems.push({ code: "crop", message: `${product.name} is not labeled for a field spray on ${block.crop}.` });
      }
      if (use && use.rateUnit !== choice.rateUnit) {
        problems.push({ code: "rate", message: `${product.name} rate unit does not match the label on ${block.code}.` });
      }
      if (use?.rateMax !== null && use?.rateMax !== undefined && use.rateUnit === choice.rateUnit && choice.rate > Number(use.rateMax)) {
        problems.push({ code: "rate", message: `${product.name} is above the label maximum on ${block.code}.` });
      }
    }
  }
  const gpa = body.gallonsPerAcre === null || body.gallonsPerAcre === undefined || body.gallonsPerAcre === "" ? null : Number(body.gallonsPerAcre);
  if (finishing && (typeof body.purpose !== "string" || !body.purpose.trim() || typeof body.method !== "string" || !body.method.trim())) {
    return fail(400, "Purpose and method are required.");
  }
  return { blocks, products, rows, storedRows, location, productRows, uses, problems, gallonsPerAcre: gpa !== null && Number.isFinite(gpa) ? gpa : null };
}

function blockLine(choice: BlockChoice, block: typeof farmBlocks.$inferSelect, location: typeof farmLocations.$inferSelect, totalRows: number) {
  const acres = Number(block.acres);
  const share = totalRows > 0 ? choice.rowLabels.length / totalRows : 0;
  const treated = treatedAcres(acres, choice.coverage, share, choice.spotAcres);
  if (!(treated > 0)) return fail(400, `${block.code} has no treated acres.`);
  return {
    blockId: block.id,
    coverage: choice.coverage,
    rowLabels: choice.rowLabels,
    treatedAcres: String(treated),
    treated,
    blockSnapshot: {
      code: block.code,
      name: block.name,
      crop: block.crop,
      acres,
      locationName: location.name,
      address: [location.address, location.town, location.state, location.zip].filter(Boolean).join(", "),
      postingLocation: location.postingLocation,
    },
  };
}

export async function createSpray(body: Record<string, unknown>, actor: SprayActor): Promise<Success<{ id: string; updatedAt: string | null }> | Failure> {
  const clientRef = typeof body.clientRef === "string" ? body.clientRef.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(clientRef)) return fail(400, "The spray needs its own reference.");
  const [existing] = await db.select({ id: farmSprays.id, updatedAt: farmSprays.updatedAt }).from(farmSprays).where(eq(farmSprays.clientRef, clientRef));
  if (existing) return { ok: true, value: { id: existing.id, updatedAt: iso(existing.updatedAt) } };
  const [saved] = await db.insert(farmSprays).values({
    clientRef,
    status: "draft",
    createdById: await knownUser(actor.userId),
    isPractice: false,
  }).returning({ id: farmSprays.id, updatedAt: farmSprays.updatedAt });
  return { ok: true, value: { id: saved.id, updatedAt: iso(saved.updatedAt) } };
}

export async function saveSpray(id: string, body: Record<string, unknown>): Promise<Success<{ updatedAt: string | null }> | Failure> {
  const [current] = await db.select().from(farmSprays).where(eq(farmSprays.id, id));
  if (!current) return fail(404, "That spray was not found.");
  if (current.status !== "draft" && current.status !== "in_progress") return fail(400, "A finished spray is corrected with a new record.");
  if (!sameTime(current.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
  const ready = await prepare(body, false);
  if ("ok" in ready) return ready;
  const lines = ready.blocks.map((choice) => {
    const block = ready.rows.find((row) => row.id === choice.blockId);
    return block ? blockLine(choice, block, ready.location, ready.storedRows.filter((row) => row.blockId === block.id).length) : fail(400, "A block was not found.");
  });
  const bad = lines.find((line) => "ok" in line);
  if (bad && "ok" in bad) return bad;
  const [updated] = await db.update(farmSprays).set({
    purpose: typeof body.purpose === "string" ? body.purpose.trim() : current.purpose,
    method: typeof body.method === "string" ? body.method.trim() : current.method,
    gallonsPerAcre: ready.gallonsPerAcre === null ? null : String(ready.gallonsPerAcre),
    applicatorId: typeof body.applicatorId === "string" ? body.applicatorId : current.applicatorId,
    plannedById: typeof body.plannedById === "string" ? body.plannedById : current.plannedById,
    sprayerId: typeof body.sprayerId === "string" ? body.sprayerId : current.sprayerId,
    isPractice: ready.location.isSample,
    updatedAt: new Date(),
  }).where(eq(farmSprays.id, id)).returning({ updatedAt: farmSprays.updatedAt });
  await db.delete(farmSprayBlocks).where(eq(farmSprayBlocks.sprayId, id));
  await db.delete(farmSprayProducts).where(eq(farmSprayProducts.sprayId, id));
  const good = lines.filter((line): line is Exclude<typeof line, Failure> => !("ok" in line));
  if (good.length) await db.insert(farmSprayBlocks).values(good.map((line) => ({ ...line, sprayId: id, reiHours: null, phiDays: null })));
  const treated = good.reduce((sum, line) => sum + line.treated, 0);
  if (ready.products.length) {
    await db.insert(farmSprayProducts).values(ready.products.map((choice) => {
      const product = ready.productRows.find((row) => row.id === choice.productId);
      return {
        sprayId: id,
        productId: choice.productId,
        rate: String(choice.rate),
        rateUnit: choice.rateUnit,
        totalAmount: String(productTotal(choice.rate, treated)),
        totalUnit: product?.stockUnit ?? choice.rateUnit,
        unitCost: product?.unitCost ?? null,
        productSnapshot: { name: product?.name, epaRegNo: product?.epaRegNo, stockUnit: product?.stockUnit },
      };
    }));
  }
  return { ok: true, value: { updatedAt: iso(updated.updatedAt) } };
}

function ingredientText(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [item];
    if (item && typeof item === "object" && "name" in item && typeof item.name === "string") return [item.name];
    return [];
  });
}

function uniqueProblems(items: { code: string; message: string }[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.message)) return false;
    seen.add(item.message);
    return true;
  });
}

type Prepared = {
  blocks: BlockChoice[];
  products: ProductChoice[];
  rows: (typeof farmBlocks.$inferSelect)[];
  location: typeof farmLocations.$inferSelect;
  productRows: (typeof farmProducts.$inferSelect)[];
  uses: (typeof farmProductUses.$inferSelect)[];
  problems: { code: string; message: string }[];
};

async function extraProblems(ready: Prepared, when: Date, confirmMix: boolean) {
  const problems: { code: string; message: string }[] = [];
  const sprayDate = newYorkDate(when);
  const year = sprayDate.slice(0, 4);
  const blockIds = ready.rows.map((row) => row.id);
  const pastLinks = blockIds.length ? await db.select().from(farmSprayBlocks).where(inArray(farmSprayBlocks.blockId, blockIds)) : [];
  const pastIds = Array.from(new Set(pastLinks.map((link) => link.sprayId)));
  const pastSprays = pastIds.length ? await db.select().from(farmSprays).where(inArray(farmSprays.id, pastIds)) : [];
  const legal = pastSprays.filter((spray) => spray.status === "completed" && !spray.isPractice && spray.endedAt);
  const pastProducts = legal.length ? await db.select().from(farmSprayProducts).where(inArray(farmSprayProducts.sprayId, legal.map((spray) => spray.id))) : [];
  if (!ready.location.isSample) {
    for (const choice of ready.products) {
      const product = ready.productRows.find((row) => row.id === choice.productId);
      if (!product) continue;
      for (const block of ready.rows) {
        const use = ready.uses.find((item) => item.productId === product.id && item.crop === block.crop);
        const onBlock = legal.filter((spray) => pastLinks.some((link) => link.sprayId === spray.id && link.blockId === block.id) && pastProducts.some((line) => line.sprayId === spray.id && line.productId === product.id && line.rateUnit === choice.rateUnit));
        const thisYear = onBlock.filter((spray) => spray.endedAt && newYorkDate(spray.endedAt).startsWith(year));
        const used = thisYear.reduce((sum, spray) => sum + Number(pastProducts.find((line) => line.sprayId === spray.id && line.productId === product.id)?.rate ?? 0), 0);
        const season = seasonBlocked(thisYear.length, used, choice.rate, use?.maxApplicationsPerSeason ?? null, use?.maxAmountPerAcrePerSeason == null ? null : Number(use.maxAmountPerAcrePerSeason));
        if (season) problems.push({ code: "season", message: `${product.name} would pass its ${season} on ${block.code}.` });
        const last = onBlock.map((spray) => spray.endedAt).filter((value): value is Date => value instanceof Date).sort((left, right) => right.getTime() - left.getTime())[0] ?? null;
        if (last && !intervalOpen(newYorkDate(last), use?.minIntervalDays ?? null, sprayDate)) {
          problems.push({ code: "interval", message: `${product.name} is inside its minimum interval on ${block.code}. Next use after ${formatNewYorkDay(addCalendarDays(newYorkDate(last), use?.minIntervalDays ?? 0))}.` });
        }
      }
    }
  }
  for (const choice of ready.products) {
    const product = ready.productRows.find((row) => row.id === choice.productId);
    if (!product) continue;
    for (const rule of readMixRules(product.mixConflicts)) {
      const tankMate = ready.productRows.find((other) => other.id !== product.id && namesConflict(rule, other.name, ingredientText(other.activeIngredients)));
      if (tankMate) {
        const decision = mixDecision(rule, null, sprayDate, true);
        if (decision === "block") problems.push({ code: "mix", message: `${product.name} conflicts with ${tankMate.name} in this tank. ${rule.statement}` });
        if (decision === "confirm" && !confirmMix) problems.push({ code: "mix", message: `${product.name} and ${rule.material} are in this tank. The label gives no number of days. Confirm you checked.` });
      }
      if (ready.location.isSample) continue;
      let latest: string | null = null;
      for (const spray of legal) {
        if (!spray.endedAt || !pastLinks.some((link) => link.sprayId === spray.id && blockIds.includes(link.blockId))) continue;
        const matched = pastProducts.some((line) => {
          if (line.sprayId !== spray.id) return false;
          const snapshot = line.productSnapshot as { name?: string; activeIngredients?: unknown };
          return namesConflict(rule, snapshot.name ?? "", ingredientText(snapshot.activeIngredients));
        });
        if (!matched) continue;
        const day = newYorkDate(spray.endedAt);
        if (!latest || day > latest) latest = day;
      }
      const decision = mixDecision(rule, latest, sprayDate, false);
      if (decision === "block") problems.push({ code: "mix", message: `${product.name} is inside the labeled wait for ${rule.material}. Last used ${latest}. ${rule.statement}` });
      if (decision === "confirm" && !confirmMix) problems.push({ code: "mix", message: `${product.name}: ${rule.material} was last used ${latest}. The label gives no number of days. Confirm you checked.` });
    }
  }
  return uniqueProblems(problems);
}

async function calibrationWarning(sprayerId: unknown): Promise<{ code: string; message: string } | null> {
  if (typeof sprayerId !== "string" || !sprayerId) return null;
  const [sprayer] = await db.select().from(farmSprayers).where(eq(farmSprayers.id, sprayerId));
  if (sprayer && !sprayer.lastCalibratedOn) return { code: "calibration", message: "This sprayer has no calibration on file." };
  return null;
}

async function licenseProblem(applicatorId: string | null): Promise<{ code: string; message: string } | null> {
  if (!applicatorId) return { code: "license", message: "Choose the applicator." };
  const [person] = await db.select().from(farmApplicators).where(eq(farmApplicators.id, applicatorId));
  if (!person?.licenseExpires) return { code: "license", message: "The applicator has no license expiration on file." };
  if (person.licenseExpires < newYorkDate(new Date())) return { code: "license", message: "The applicator's license has expired." };
  return null;
}

export async function startSpray(id: string, body: Record<string, unknown>, actor: SprayActor): Promise<Success<{ updatedAt: string | null; warnings: string[] }> | Failure> {
  const saved = await saveSpray(id, body);
  if (!saved.ok) return saved;
  const ready = await prepare(body, false);
  if ("ok" in ready) return ready;
  const license = await licenseProblem(typeof body.applicatorId === "string" ? body.applicatorId : null);
  const history = await extraProblems(ready, new Date(), body.mixConfirmed === true);
  const problems = uniqueProblems([...(license ? [license] : []), ...ready.problems, ...history]);
  if (problems.length) return fail(400, problems.map((problem) => problem.message).join(" "), saved.value.updatedAt);
  const warning = await calibrationWarning(body.sprayerId);
  const [updated] = await db.update(farmSprays).set({ status: "in_progress", startedAt: new Date(), updatedAt: new Date() }).where(and(eq(farmSprays.id, id), eq(farmSprays.status, "draft"))).returning({ updatedAt: farmSprays.updatedAt });
  if (!updated) return fail(409, CONFLICT, saved.value.updatedAt);
  await db.transaction(async (tx) => audit(tx, actor, "farm_spray_start", id, {}));
  return { ok: true, value: { updatedAt: iso(updated.updatedAt), warnings: warning ? [warning.message] : [] } };
}

export async function finishSpray(id: string, body: Record<string, unknown>, actor: SprayActor): Promise<Success<{ updatedAt: string | null; notice: string | null }> | Failure> {
  const [current] = await db.select().from(farmSprays).where(eq(farmSprays.id, id));
  if (!current || (current.status !== "in_progress" && current.status !== "draft")) return fail(400, "This spray cannot be finished.");
  if (!sameTime(current.updatedAt, body.updatedAt)) return fail(409, CONFLICT);
  const ready = await prepare(body, true);
  if ("ok" in ready) return ready;
  const explanation = typeof body.explanation === "string" ? body.explanation.trim() : "";
  const endedAt = body.endedAt ? new Date(String(body.endedAt)) : new Date();
  const startedAt = current.startedAt ?? (body.startedAt ? new Date(String(body.startedAt)) : endedAt);
  if (Number.isNaN(endedAt.getTime()) || Number.isNaN(startedAt.getTime()) || endedAt < startedAt) return fail(400, "The finish time must be after the start.");
  const license = await licenseProblem(typeof body.applicatorId === "string" ? body.applicatorId : current.applicatorId);
  const history = await extraProblems(ready, endedAt, body.mixConfirmed === true);
  const warning = await calibrationWarning(body.sprayerId ?? current.sprayerId);
  const blockers = uniqueProblems([...(license ? [license] : []), ...ready.problems, ...history]);
  if (blockers.length && explanation.length < 3) {
    return fail(400, "Explain the exception. The record still has to say what happened.");
  }
  const exceptions = [...blockers, ...(warning ? [warning] : [])].map((problem) => ({ ...problem, explanation }));
  const ended = endedAt;
  const started = startedAt;
  const [settings] = await db.select().from(farmSettings).where(eq(farmSettings.id, "default"));
  const [applicator] = await db.select().from(farmApplicators).where(eq(farmApplicators.id, String(body.applicatorId ?? current.applicatorId ?? "")));
  if (!applicator) return fail(400, "Choose the applicator.");
  try {
    const updatedAt = await db.transaction(async (tx) => {
      const lines = ready.blocks.map((choice) => blockLine(choice, ready.rows.find((row) => row.id === choice.blockId)!, ready.location, ready.storedRows.filter((row) => row.blockId === choice.blockId).length));
      const badLine = lines.find((line) => "ok" in line);
      if (badLine && "ok" in badLine) throw new SprayStop(badLine);
      const good = lines.filter((line): line is Exclude<typeof line, Failure> => !("ok" in line));
      const treated = good.reduce((sum, line) => sum + line.treated, 0);
      const water = ready.gallonsPerAcre === null ? null : waterGallons(ready.gallonsPerAcre, treated);
      const mix = ready.products.map((choice) => {
        const product = ready.productRows.find((row) => row.id === choice.productId)!;
        const crops = new Set(ready.rows.map((row) => row.crop));
        const cropUses = ready.uses.filter((use) => use.productId === product.id && crops.has(use.crop));
        return {
          choice,
          product,
          reiHours: cropUses.every((use) => use.reiHours !== null) ? Math.max(...cropUses.map((use) => Number(use.reiHours))) : null,
          phiDays: cropUses.every((use) => use.phiDays !== null) ? Math.max(...cropUses.map((use) => use.phiDays ?? 0)) : null,
        };
      });
      const clearance = mixClearance(ended, mix.map((item) => ({ reiHours: item.reiHours, phiDays: item.phiDays })));
      await tx.delete(farmSprayBlocks).where(eq(farmSprayBlocks.sprayId, id));
      await tx.delete(farmSprayProducts).where(eq(farmSprayProducts.sprayId, id));
      await tx.insert(farmSprayBlocks).values(good.map((line) => ({
        sprayId: id,
        blockId: line.blockId,
        coverage: line.coverage,
        rowLabels: line.rowLabels,
        treatedAcres: line.treatedAcres,
        blockSnapshot: line.blockSnapshot,
        reiHours: clearance.known ? String(clearance.reiHours) : null,
        reiClearsAt: clearance.known ? clearance.clearsAt : null,
        phiDays: clearance.known ? clearance.phiDays : null,
        harvestClearsOn: clearance.known ? clearance.harvestOn : null,
        clearanceDetail: mix.map((item) => ({ name: item.product.name, reiHours: item.reiHours, phiDays: item.phiDays })),
      })));
      await tx.insert(farmSprayProducts).values(mix.map((item) => ({
        sprayId: id,
        productId: item.product.id,
        rate: String(item.choice.rate),
        rateUnit: item.choice.rateUnit,
        totalAmount: String(productTotal(item.choice.rate, treated)),
        totalUnit: item.product.stockUnit,
        unitCost: item.product.unitCost,
        productSnapshot: {
          name: item.product.name,
          epaRegNo: item.product.epaRegNo,
          activeIngredients: item.product.activeIngredients,
          signalWord: item.product.signalWord,
          ppe: item.product.ppe,
          respirator: item.product.respirator,
          workerNotice: item.product.workerNotice,
          pollinatorWarning: item.product.pollinatorWarning,
          fieldSignsRequired: item.product.fieldSignsRequired,
          afterSprayDuties: item.product.afterSprayDuties,
        },
      })));
      const [updated] = await tx.update(farmSprays).set({
        status: "completed",
        startedAt: started,
        endedAt: ended,
        completedAt: new Date(),
        applicatorId: applicator.id,
        purpose: String(body.purpose).trim(),
        method: String(body.method).trim(),
        gallonsPerAcre: ready.gallonsPerAcre === null ? null : String(ready.gallonsPerAcre),
        totalWaterGallons: water === null ? null : String(water),
        pollutionIncident: body.pollutionIncident === true,
        illnessReported: body.illnessReported === true,
        pollutionDetails: typeof body.pollutionDetails === "string" ? body.pollutionDetails : null,
        illnessDetails: typeof body.illnessDetails === "string" ? body.illnessDetails : null,
        insurerName: settings?.insurerName ?? null,
        insuranceAmount: settings?.insuranceAmount ?? null,
        applicatorSnapshot: { name: applicator.fullName, licenseType: applicator.licenseType, licenseNumber: applicator.licenseNumber, licenseExpires: applicator.licenseExpires },
        isPractice: ready.location.isSample,
        exceptions,
        updatedAt: new Date(),
      }).where(eq(farmSprays.id, id)).returning({ updatedAt: farmSprays.updatedAt, endedAt: farmSprays.endedAt });
      const end = updated.endedAt ?? ended;
      const reiEnd = clearance.known ? clearance.clearsAt : end;
      await tx.insert(farmWpsPostings).values({
        sprayId: id,
        postBy: addHours(end, 24),
        displayUntil: addHours(reiEnd, 24 * 30),
        retainUntil: [addCalendarDays(newYorkDate(reiEnd), 365 * 2), addCalendarDays(newYorkDate(end), 365 * 3)].sort().at(-1) ?? null,
      }).onConflictDoNothing();
      await audit(tx, actor, "farm_spray_finish", id, { practice: ready.location.isSample });
      return updated.updatedAt;
    });
    const notice = body.pollutionIncident === true || body.illnessReported === true ? "Report this to the state within 48 hours of learning of it." : null;
    return { ok: true, value: { updatedAt: iso(updatedAt), notice } };
  } catch (error) {
    if (error instanceof SprayStop) return error.failure;
    throw error;
  }
}

export async function correctSpray(id: string, body: Record<string, unknown>, actor: SprayActor): Promise<Success<{ id: string }> | Failure> {
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3) return fail(400, "A correction needs a reason.");
  const [current] = await db.select().from(farmSprays).where(eq(farmSprays.id, id));
  if (!current || current.status !== "completed") return fail(400, "Only a finished spray can be corrected.");
  const clientRef = typeof body.clientRef === "string" ? body.clientRef.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(clientRef)) return fail(400, "The correction needs its own reference.");
  const created = await db.transaction(async (tx) => {
    await tx.update(farmSprays).set({ status: "void", voidReason: reason, voidedAt: new Date(), updatedAt: new Date() }).where(eq(farmSprays.id, id));
    const [next] = await tx.insert(farmSprays).values({
      clientRef,
      status: "draft",
      amendsSprayId: id,
      amendmentReason: reason,
      isPractice: current.isPractice,
      createdById: await knownUser(actor.userId),
    }).returning({ id: farmSprays.id });
    await audit(tx, actor, "farm_spray_correct", id, { replacement: next.id, reason });
    return next.id;
  });
  return { ok: true, value: { id: created } };
}

export async function deleteDraft(id: string): Promise<Success<{ deleted: true }> | Failure> {
  const [current] = await db.select().from(farmSprays).where(eq(farmSprays.id, id));
  if (!current) return fail(404, "That spray was not found.");
  if (current.status !== "draft" || current.startedAt) return fail(400, "Only a draft that was never started can be deleted.");
  await db.delete(farmSprayProducts).where(eq(farmSprayProducts.sprayId, id));
  await db.delete(farmSprayBlocks).where(eq(farmSprayBlocks.sprayId, id));
  await db.delete(farmSprays).where(eq(farmSprays.id, id));
  return { ok: true, value: { deleted: true } };
}

export async function listSprays() {
  const rows = await db.select().from(farmSprays).orderBy(desc(farmSprays.createdAt));
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    purpose: row.purpose,
    isPractice: row.isPractice,
    updatedAt: iso(row.updatedAt),
    sprayNumber: row.sprayNumber,
  }));
}

type BoardLine = { tone: "red" | "orange" | "blue" | "gray" | "green"; text: string };

export async function todayBoard() {
  const blocks = await db.select().from(farmBlocks).where(eq(farmBlocks.active, true));
  const locations = await db.select().from(farmLocations);
  const sprays = await db.select().from(farmSprays).where(inArray(farmSprays.status, ["completed", "in_progress"]));
  const links = sprays.length ? await db.select().from(farmSprayBlocks).where(inArray(farmSprayBlocks.sprayId, sprays.map((spray) => spray.id))) : [];
  const sprayProducts = sprays.length ? await db.select().from(farmSprayProducts).where(inArray(farmSprayProducts.sprayId, sprays.map((spray) => spray.id))) : [];
  const uses = await db.select().from(farmProductUses);
  const now = new Date();
  const today = newYorkDate(now);
  const grouped = locations.filter((location) => location.active).map((location) => ({
    id: location.id,
    name: location.name,
    blocks: blocks.filter((block) => block.locationId === location.id).map((block) => {
      const mine = links.filter((link) => {
        if (link.blockId !== block.id) return false;
        const spray = sprays.find((item) => item.id === link.sprayId);
        return Boolean(spray && (!spray.isPractice || location.isSample));
      });
      const lines: BoardLine[] = [];
      let unknown = false;
      for (const link of mine) {
        const spray = sprays.find((item) => item.id === link.sprayId);
        if (!spray) continue;
        if (spray.status === "in_progress") {
          lines.push({ tone: "red", text: "KEEP OUT until this spray is finished" });
          continue;
        }
        if (!spray.endedAt) continue;
        const detail = Array.isArray(link.clearanceDetail) ? link.clearanceDetail as { name?: string; reiHours?: number | null; phiDays?: number | null }[] : [];
        if (detail.length === 0 && (link.reiClearsAt === null || link.harvestClearsOn === null)) unknown = true;
        for (const item of detail) {
          const name = item.name || "A product";
          if (item.reiHours === null || item.reiHours === undefined) unknown = true;
          else {
            const clearsAt = addHours(spray.endedAt, Number(item.reiHours));
            if (stillClosed(now, clearsAt)) lines.push({ tone: "red", text: `KEEP OUT until ${formatNewYork(clearsAt)} · ${name}` });
          }
          if (item.phiDays === null || item.phiDays === undefined) unknown = true;
          else {
            const harvestOn = addCalendarDays(newYorkDate(spray.endedAt), Number(item.phiDays));
            if (harvestOn > today) lines.push({ tone: "orange", text: `NO HARVEST until ${formatNewYorkDay(harvestOn)} · ${name}` });
          }
        }
        for (const line of sprayProducts.filter((product) => product.sprayId === spray.id)) {
          const snapshot = line.productSnapshot as { name?: string; ppe?: string; respirator?: string; workerNotice?: string; pollinatorWarning?: string; fieldSignsRequired?: boolean; afterSprayDuties?: { duty?: string; days?: number }[] };
          const productUses = uses.filter((use) => use.productId === line.productId && use.crop === block.crop);
          for (const use of productUses) {
            const activities = Array.isArray(use.activityRei) ? use.activityRei as { activity?: string; hours?: number }[] : [];
            for (const activity of activities) {
              if (!activity.activity || activity.hours == null) continue;
              const clearsAt = addHours(spray.endedAt, Number(activity.hours));
              if (stillClosed(now, clearsAt)) lines.push({ tone: "red", text: `${activity.activity}: KEEP OUT until ${formatNewYork(clearsAt)} · ${snapshot.name ?? "Product"}` });
            }
          }
          for (const duty of snapshot.afterSprayDuties ?? []) {
            if (!duty.duty || duty.days == null) continue;
            const until = addCalendarDays(newYorkDate(spray.endedAt), Number(duty.days));
            if (until >= today) lines.push({ tone: "blue", text: `${duty.duty} until ${formatNewYorkDay(until)}` });
          }
          if (stillClosed(now, link.reiClearsAt)) {
            const gear = [snapshot.ppe, snapshot.respirator, snapshot.workerNotice, snapshot.pollinatorWarning, snapshot.fieldSignsRequired ? "Field signs" : ""].filter(Boolean).join(". ");
            if (gear) lines.push({ tone: "blue", text: `${snapshot.name ?? "Product"}: ${gear}` });
          }
        }
      }
      if (unknown) lines.push({ tone: "gray", text: "Unknown: keep closed" });
      if (lines.length === 0) lines.push({ tone: "green", text: "Open" });
      const keep = lines.find((line) => line.tone === "red");
      const harvest = lines.find((line) => line.tone === "orange");
      return {
        id: block.id,
        code: block.code,
        name: block.name,
        status: unknown ? "Unknown: keep closed" : keep?.text ?? "Open",
        harvest: harvest?.text ?? null,
        unknown,
        open: !unknown && !keep,
        lines,
      };
    }),
  }));
  const postings = await db.select().from(farmWpsPostings);
  const due = postings.filter((posting) => {
    const spray = sprays.find((item) => item.id === posting.sprayId);
    return !spray?.isPractice && !posting.postedAt && posting.postBy <= now;
  }).length;
  const practice = sprays.filter((spray) => spray.isPractice).length;
  return { locations: grouped, postingsDue: due, practiceLeftOut: practice };
}

export async function yearUse(year: number) {
  const sprays = await db.select().from(farmSprays).where(and(eq(farmSprays.status, "completed"), eq(farmSprays.isPractice, false), ne(farmSprays.status, "void")));
  const inYear = sprays.filter((spray) => spray.endedAt && newYorkDate(spray.endedAt).startsWith(String(year)));
  const products = inYear.length ? await db.select().from(farmSprayProducts).where(inArray(farmSprayProducts.sprayId, inYear.map((spray) => spray.id))) : [];
  const totals = new Map<string, { name: string; epaRegNo: string | null; amount: number; unit: string }>();
  for (const product of products) {
    const snapshot = product.productSnapshot as { name?: string; epaRegNo?: string | null };
    const key = `${snapshot.epaRegNo ?? ""}|${snapshot.name ?? ""}|${product.totalUnit}`;
    const current = totals.get(key) ?? { name: snapshot.name ?? "Product", epaRegNo: snapshot.epaRegNo ?? null, amount: 0, unit: product.totalUnit };
    current.amount += Number(product.totalAmount);
    totals.set(key, current);
  }
  const practiceRows = await db.select().from(farmSprays).where(and(eq(farmSprays.status, "completed"), eq(farmSprays.isPractice, true)));
  const practiceLeftOut = practiceRows.filter((spray) => spray.endedAt && newYorkDate(spray.endedAt).startsWith(String(year))).length;
  return { year, products: Array.from(totals.values()), practiceLeftOut };
}

const STATE_NOTICE = "Report this to the state within 48 hours of learning of it.";

export async function getSpray(id: string) {
  const [spray] = await db.select().from(farmSprays).where(eq(farmSprays.id, id));
  if (!spray) return fail(404, "That spray was not found.");
  const blocks = await db.select().from(farmSprayBlocks).where(eq(farmSprayBlocks.sprayId, id));
  const products = await db.select().from(farmSprayProducts).where(eq(farmSprayProducts.sprayId, id));
  const [sprayer] = spray.sprayerId ? await db.select().from(farmSprayers).where(eq(farmSprayers.id, spray.sprayerId)) : [];
  const treated = blocks.reduce((sum, block) => sum + Number(block.treatedAcres), 0);
  const water = spray.gallonsPerAcre === null ? null : waterGallons(Number(spray.gallonsPerAcre), treated);
  const loads = water !== null && sprayer ? products.map((product) => ({
    productId: product.productId,
    ...tankLoads(water, Number(sprayer.tankGallons), Number(product.totalAmount)),
  })) : [];
  return {
    ok: true as const,
    spray: {
      id: spray.id,
      status: spray.status,
      purpose: spray.purpose,
      method: spray.method,
      gallonsPerAcre: spray.gallonsPerAcre,
      applicatorId: spray.applicatorId,
      sprayerId: spray.sprayerId,
      isPractice: spray.isPractice,
      updatedAt: iso(spray.updatedAt),
      startedAt: iso(spray.startedAt),
      endedAt: iso(spray.endedAt),
      sprayNumber: spray.sprayNumber,
      pollutionIncident: spray.pollutionIncident,
      illnessReported: spray.illnessReported,
      exceptions: spray.exceptions,
      amendmentReason: spray.amendmentReason,
      amendsSprayId: spray.amendsSprayId,
      notice: spray.pollutionIncident || spray.illnessReported ? STATE_NOTICE : null,
      blocks: blocks.map((block) => ({
        blockId: block.blockId,
        coverage: block.coverage,
        rowLabels: block.rowLabels,
        treatedAcres: block.treatedAcres,
        snapshot: block.blockSnapshot,
      })),
      products: products.map((product) => ({
        productId: product.productId,
        rate: product.rate,
        rateUnit: product.rateUnit,
        totalAmount: product.totalAmount,
        totalUnit: product.totalUnit,
        snapshot: product.productSnapshot,
      })),
      water,
      loads,
    },
  };
}

export async function repeatSpray(id: string, body: Record<string, unknown>, actor: SprayActor): Promise<Success<{ id: string; updatedAt: string | null }> | Failure> {
  const current = await getSpray(id);
  if (!current.ok) return current;
  if (current.spray.status === "void") return fail(400, "A voided spray is not repeated. Open its correction.");
  const created = await createSpray(body, actor);
  if (!created.ok) return created;
  const saved = await saveSpray(created.value.id, {
    updatedAt: created.value.updatedAt,
    purpose: current.spray.purpose,
    method: current.spray.method,
    gallonsPerAcre: current.spray.gallonsPerAcre,
    applicatorId: typeof body.applicatorId === "string" ? body.applicatorId : current.spray.applicatorId,
    sprayerId: current.spray.sprayerId,
    blocks: current.spray.blocks.map((block) => ({
      blockId: block.blockId,
      coverage: block.coverage,
      rowLabels: block.rowLabels,
      spotAcres: block.coverage === "spot" ? Number(block.treatedAcres) : null,
    })),
    products: current.spray.products.map((product) => ({
      productId: product.productId,
      rate: Number(product.rate),
      rateUnit: product.rateUnit,
    })),
  });
  if (!saved.ok) return saved;
  return { ok: true, value: { id: created.value.id, updatedAt: saved.value.updatedAt } };
}

export async function listPostings() {
  const postings = await db.select().from(farmWpsPostings);
  const sprays = postings.length ? await db.select().from(farmSprays).where(inArray(farmSprays.id, postings.map((posting) => posting.sprayId))) : [];
  return postings.flatMap((posting) => {
    const spray = sprays.find((item) => item.id === posting.sprayId);
    if (!spray || spray.isPractice) return [];
    return [{
      id: posting.id,
      sprayId: posting.sprayId,
      sprayNumber: spray.sprayNumber,
      postBy: iso(posting.postBy),
      postedAt: iso(posting.postedAt),
      displayUntil: iso(posting.displayUntil),
      retainUntil: posting.retainUntil,
      removedAt: iso(posting.removedAt),
      due: !posting.postedAt && posting.postBy <= new Date(),
    }];
  });
}

export async function markPosting(id: string, action: "posted" | "removed", actor: SprayActor): Promise<Success<{ id: string }> | Failure> {
  const [row] = await db.select().from(farmWpsPostings).where(eq(farmWpsPostings.id, id));
  if (!row) return fail(404, "That posting was not found.");
  if (action === "removed" && !row.postedAt) return fail(400, "Mark the sheet posted before removing it.");
  await db.update(farmWpsPostings).set(action === "posted"
    ? { postedAt: row.postedAt ?? new Date(), postedBy: await knownUser(actor.userId) }
    : { removedAt: new Date() }).where(eq(farmWpsPostings.id, id));
  return { ok: true, value: { id } };
}

export async function missingRecords() {
  const sprays = await db.select().from(farmSprays);
  const postings = await db.select().from(farmWpsPostings);
  const now = new Date();
  const items: { sprayId: string; text: string }[] = [];
  for (const posting of postings) {
    const spray = sprays.find((item) => item.id === posting.sprayId);
    if (!spray || spray.isPractice) continue;
    if (!posting.postedAt && posting.postBy <= now) items.push({ sprayId: spray.id, text: `Spray ${spray.sprayNumber ?? "record"} is due to be posted.` });
    if (posting.postedAt && !posting.removedAt && posting.displayUntil && posting.displayUntil < now) items.push({ sprayId: spray.id, text: `Spray ${spray.sprayNumber ?? "record"} can come down and is not marked removed.` });
  }
  for (const spray of sprays) {
    if (spray.isPractice || spray.status === "draft" || spray.status === "void") continue;
    if (spray.status === "completed" && !spray.insurerName) items.push({ sprayId: spray.id, text: `Spray ${spray.sprayNumber ?? "record"} has no insurer copied onto it.` });
    if (spray.status === "completed" && Array.isArray(spray.exceptions) && spray.exceptions.length > 0) items.push({ sprayId: spray.id, text: `Spray ${spray.sprayNumber ?? "record"} was saved with an exception.` });
    if ((spray.pollutionIncident || spray.illnessReported) && spray.endedAt && now.getTime() - spray.endedAt.getTime() < 48 * 60 * 60 * 1000) {
      items.push({ sprayId: spray.id, text: `Spray ${spray.sprayNumber ?? "record"}: ${STATE_NOTICE}` });
    }
  }
  return { items, practiceLeftOut: sprays.filter((spray) => spray.isPractice && spray.status === "completed").length };
}

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch] ?? ch));
}

export async function postingSheet(sprayId: string): Promise<Success<{ html: string }> | Failure> {
  const found = await getSpray(sprayId);
  if (!found.ok) return found;
  const spray = found.spray;
  const [posting] = await db.select().from(farmWpsPostings).where(eq(farmWpsPostings.sprayId, sprayId));
  const place = spray.blocks[0]?.snapshot as { locationName?: string; address?: string; postingLocation?: string; crop?: string } | undefined;
  const productRows = spray.products.length ? await db.select().from(farmProducts).where(inArray(farmProducts.id, spray.products.map((product) => product.productId))) : [];
  const rows = spray.products.map((product) => {
    const snapshot = product.snapshot as { name?: string; epaRegNo?: string; activeIngredients?: unknown; ppe?: string; respirator?: string };
    const live = productRows.find((row) => row.id === product.productId);
    const ingredients = ingredientText(snapshot.activeIngredients).join(", ");
    return `<h2>${esc(snapshot.name)}</h2><p>EPA ${esc(snapshot.epaRegNo || "none")}</p><p>Active ingredients: ${esc(ingredients || "see the label")}</p><p>Amount: ${esc(product.totalAmount)} ${esc(product.totalUnit)}</p><p>${esc(snapshot.ppe || "")} ${esc(snapshot.respirator || "")}</p>${live?.sdsDocumentId ? `<p><a href="/api/farming/documents/${esc(live.sdsDocumentId)}">Safety data sheet</a></p>` : "<p>No safety data sheet is attached.</p>"}`;
  }).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Posting ${esc(spray.sprayNumber ?? "")}</title><style>body{font-family:sans-serif;margin:24px} h1{font-size:22px}</style></head><body>${spray.isPractice ? "<p><strong>PRACTICE: not a legal record</strong></p>" : ""}<h1>Worker protection posting</h1><p>${esc(place?.locationName)} · ${esc(place?.address)}</p><p>Posting place: ${esc(place?.postingLocation || "Not set")}</p><p>Crop: ${esc(place?.crop)}</p><p>Start ${esc(spray.startedAt)} · End ${esc(spray.endedAt)}</p><p>Post by ${esc(posting ? iso(posting.postBy) : "")}. Leave it up until ${esc(posting ? iso(posting.displayUntil) : "")}.</p><p>Purpose: ${esc(spray.purpose)}. Method: ${esc(spray.method)}.</p>${rows}<p>Keep people out while the sprayer is running, and warn workers or post field signs.</p></body></html>`;
  return { ok: true, value: { html } };
}

export async function inspectorRows(from: string, to: string) {
  const sprays = await db.select().from(farmSprays);
  const chosen = sprays.filter((spray) => {
    if (spray.isPractice || !spray.endedAt) return false;
    const day = newYorkDate(spray.endedAt);
    return day >= from && day <= to;
  });
  const blocks = chosen.length ? await db.select().from(farmSprayBlocks).where(inArray(farmSprayBlocks.sprayId, chosen.map((spray) => spray.id))) : [];
  const products = chosen.length ? await db.select().from(farmSprayProducts).where(inArray(farmSprayProducts.sprayId, chosen.map((spray) => spray.id))) : [];
  const rows = chosen.flatMap((spray) => {
    const places = blocks.filter((block) => block.sprayId === spray.id).map((block) => {
      const snapshot = block.blockSnapshot as { code?: string; locationName?: string };
      return `${snapshot.locationName ?? ""} ${snapshot.code ?? ""}`.trim();
    }).join(", ");
    const mix = products.filter((product) => product.sprayId === spray.id);
    const lines = mix.length ? mix : [null];
    return lines.map((product) => {
      const snapshot = (product?.productSnapshot ?? {}) as { name?: string; epaRegNo?: string };
      return {
        spray: spray.sprayNumber,
        status: spray.status,
        place: places,
        started: iso(spray.startedAt),
        ended: iso(spray.endedAt),
        product: snapshot.name ?? "",
        epa: snapshot.epaRegNo ?? "",
        amount: product ? `${product.totalAmount} ${product.totalUnit}` : "",
        purpose: spray.purpose ?? "",
        method: spray.method ?? "",
        applicator: JSON.stringify(spray.applicatorSnapshot ?? {}),
        insurer: spray.insurerName ?? "",
        insurance: spray.insuranceAmount ?? "",
        pollution: spray.pollutionIncident,
        illness: spray.illnessReported,
        amendment: spray.amendmentReason ?? "",
        voidReason: spray.voidReason ?? "",
        exceptions: JSON.stringify(spray.exceptions ?? []),
      };
    });
  });
  return { rows, practiceLeftOut: sprays.filter((spray) => spray.isPractice && spray.endedAt && newYorkDate(spray.endedAt) >= from && newYorkDate(spray.endedAt) <= to).length };
}
