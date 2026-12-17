import { asc, eq } from "drizzle-orm";
import { farmApplicators, farmSprayers, platformUsers } from "@shared/schema";
import { db } from "./db";

type Failure = { ok: false; status: number; message: string };
type Success<T> = { ok: true; value: T };

function fail(status: number, message: string): Failure {
  return { ok: false, status, message };
}

function text(value: unknown, label: string, max: number, required: boolean): string | Failure {
  if (value === null || value === undefined || value === "") return required ? fail(400, `${label} is required.`) : "";
  if (typeof value !== "string" || value.trim().length > max) return fail(400, `${label} is not valid.`);
  return value.trim();
}

export async function listCrew(userId: string | null) {
  const applicators = await db.select().from(farmApplicators).orderBy(asc(farmApplicators.fullName));
  const sprayers = await db.select().from(farmSprayers).orderBy(asc(farmSprayers.name));
  const people = await db.select({
    id: platformUsers.id,
    firstName: platformUsers.firstName,
    lastName: platformUsers.lastName,
  }).from(platformUsers).where(eq(platformUsers.active, true)).orderBy(asc(platformUsers.lastName));
  const mine = applicators.find((person) => person.active && person.platformUserId === userId) ?? null;
  return { applicators, sprayers, people, mine: mine?.id ?? null };
}

export async function saveApplicator(id: string | null, body: Record<string, unknown>): Promise<Success<{ id: string }> | Failure> {
  const fullName = text(body.fullName, "Name", 120, true);
  if (typeof fullName !== "string") return fullName;
  const licenseType = text(body.licenseType, "License type", 40, false);
  if (typeof licenseType !== "string") return licenseType;
  const licenseNumber = text(body.licenseNumber, "License number", 40, false);
  if (typeof licenseNumber !== "string") return licenseNumber;
  const licenseExpires = text(body.licenseExpires, "License expiration", 10, false);
  if (typeof licenseExpires !== "string") return licenseExpires;
  if (licenseExpires && !/^\d{4}-\d{2}-\d{2}$/.test(licenseExpires)) return fail(400, "License expiration must be a date.");
  const platformUserId = typeof body.platformUserId === "string" && body.platformUserId ? body.platformUserId : null;
  const values = {
    fullName,
    platformUserId,
    licenseType: licenseType || null,
    licenseNumber: licenseNumber || null,
    licenseExpires: licenseExpires || null,
    active: body.active !== false,
  };
  if (id) {
    const [saved] = await db.update(farmApplicators).set(values).where(eq(farmApplicators.id, id)).returning({ id: farmApplicators.id });
    if (!saved) return fail(404, "That applicator was not found.");
    return { ok: true, value: saved };
  }
  const [saved] = await db.insert(farmApplicators).values(values).returning({ id: farmApplicators.id });
  return { ok: true, value: saved };
}

export async function saveSprayer(id: string | null, body: Record<string, unknown>): Promise<Success<{ id: string }> | Failure> {
  const name = text(body.name, "Name", 120, true);
  if (typeof name !== "string") return name;
  const tank = Number(body.tankGallons);
  if (!(tank > 0)) return fail(400, "Tank size is required.");
  const calibrated = text(body.lastCalibratedOn, "Calibration date", 10, false);
  if (typeof calibrated !== "string") return calibrated;
  if (calibrated && !/^\d{4}-\d{2}-\d{2}$/.test(calibrated)) return fail(400, "Calibration date must be a date.");
  const values = {
    name,
    tankGallons: String(tank),
    defaultGpa: body.defaultGpa === "" || body.defaultGpa == null ? null : String(Number(body.defaultGpa)),
    lastCalibratedOn: calibrated || null,
    calibrationNotes: typeof body.calibrationNotes === "string" ? body.calibrationNotes.slice(0, 2000) : null,
    active: body.active !== false,
  };
  if (id) {
    const [saved] = await db.update(farmSprayers).set(values).where(eq(farmSprayers.id, id)).returning({ id: farmSprayers.id });
    if (!saved) return fail(404, "That sprayer was not found.");
    return { ok: true, value: saved };
  }
  const [saved] = await db.insert(farmSprayers).values(values).returning({ id: farmSprayers.id });
  return { ok: true, value: saved };
}
