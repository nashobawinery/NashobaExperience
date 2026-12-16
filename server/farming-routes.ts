import { Router, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { farmSettings } from "@shared/schema";
import { createBlock, listBlocks, restoreBlock, retireBlock, updateBlock } from "./farming-blocks";
import {
  getUserPermissions,
  hasFeaturePermission,
  hasModuleAccess,
  isGlobalAdmin,
} from "./rbac";

const router = Router();

// requireModuleAccess looks up the old users table, so a platform super_admin
// who is not in a group can be refused. These gates use the platform role first.
function signedIn(req: Request): boolean {
  const user = (req as any).user;
  return Boolean(user?.platformUserId || user?.claims?.sub);
}

async function allow(req: Request, res: Response, mode: "read" | "write", featureKey: string): Promise<boolean> {
  if (!signedIn(req)) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }

  const role = (req as any).user?.globalRole as string | undefined;
  if (role === "super_admin" || role === "admin") return true;
  if (mode === "read" && role === "manager") return true;

  const permissions = await getUserPermissions(req);
  if (isGlobalAdmin(permissions)) return true;
  if (mode === "read" && hasModuleAccess(permissions, "farming")) return true;
  if (mode === "write" && hasFeaturePermission(permissions, "farming", featureKey, "edit")) return true;

  res.status(403).json({ message: "Access denied." });
  return false;
}

function textField(value: unknown, label: string, required: boolean): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") {
    if (required) return { ok: false, message: `${label} is required.` };
    return { ok: true, value: null };
  }
  if (typeof value !== "string") return { ok: false, message: `${label} must be text.` };
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) return { ok: false, message: `${label} is required.` };
    return { ok: true, value: null };
  }
  if (trimmed.length > 500) return { ok: false, message: `${label} is too long.` };
  return { ok: true, value: trimmed };
}

function numberField(
  value: unknown,
  label: string,
  min: number,
  max: number,
  scale: number,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[$,]/g, "")) : NaN;
  if (!Number.isFinite(raw) || raw < min || raw > max) {
    return { ok: false, message: `${label} must be between ${min} and ${max}.` };
  }
  return { ok: true, value: raw.toFixed(scale) };
}

async function loadSettings() {
  const [existing] = await db.select().from(farmSettings).where(eq(farmSettings.id, "default"));
  if (existing) return existing;
  const [created] = await db.insert(farmSettings).values({ id: "default" }).returning();
  return created;
}

router.get("/blocks", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "blocks"))) return;
    res.json(await listBlocks());
  } catch (error) {
    console.error("[Farming] block list failed:", error);
    res.status(500).json({ message: "Could not load blocks." });
  }
});

router.post("/blocks", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "blocks"))) return;
    const saved = await createBlock(req.body);
    if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
    res.status(201).json(saved.block);
  } catch (error) {
    console.error("[Farming] block create failed:", error);
    res.status(500).json({ message: "Could not save the block." });
  }
});

router.put("/blocks/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "blocks"))) return;
    const saved = await updateBlock(req.params.id, req.body);
    if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
    res.json(saved.block);
  } catch (error) {
    console.error("[Farming] block update failed:", error);
    res.status(500).json({ message: "Could not save the block." });
  }
});

router.post("/blocks/:id/retire", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "blocks"))) return;
    const saved = await retireBlock(req.params.id, req.body);
    if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
    res.json(saved.block);
  } catch (error) {
    console.error("[Farming] block retire failed:", error);
    res.status(500).json({ message: "Could not retire the block." });
  }
});

router.post("/blocks/:id/restore", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "blocks"))) return;
    const saved = await restoreBlock(req.params.id, req.body);
    if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
    res.json(saved.block);
  } catch (error) {
    console.error("[Farming] block restore failed:", error);
    res.status(500).json({ message: "Could not restore the block." });
  }
});

router.get("/settings", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "settings"))) return;
    const row = await loadSettings();
    res.json(row);
  } catch (error) {
    console.error("[Farming] settings read failed:", error);
    res.status(500).json({ message: "Could not load farming settings." });
  }
});

router.put("/settings", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;

    const body = req.body ?? {};
    const establishmentName = textField(body.establishmentName, "Establishment name", true);
    if (!establishmentName.ok) return res.status(400).json({ message: establishmentName.message });
    const postingLocation = textField(body.postingLocation, "Posting location", false);
    if (!postingLocation.ok) return res.status(400).json({ message: postingLocation.message });
    const insurerName = textField(body.insurerName, "Insurer", false);
    if (!insurerName.ok) return res.status(400).json({ message: insurerName.message });
    const insuranceAmount = numberField(body.insuranceAmount, "Insurance amount", 0, 999999999999.99, 2);
    if (!insuranceAmount.ok) return res.status(400).json({ message: insuranceAmount.message });
    const mapCenterLat = numberField(body.mapCenterLat, "Map latitude", -90, 90, 6);
    if (!mapCenterLat.ok) return res.status(400).json({ message: mapCenterLat.message });
    const mapCenterLng = numberField(body.mapCenterLng, "Map longitude", -180, 180, 6);
    if (!mapCenterLng.ok) return res.status(400).json({ message: mapCenterLng.message });

    await loadSettings();
    const [saved] = await db.update(farmSettings).set({
      establishmentName: establishmentName.value!,
      postingLocation: postingLocation.value,
      insurerName: insurerName.value,
      insuranceAmount: insuranceAmount.value,
      mapCenterLat: mapCenterLat.value,
      mapCenterLng: mapCenterLng.value,
      updatedAt: new Date(),
    }).where(eq(farmSettings.id, "default")).returning();

    res.json(saved);
  } catch (error) {
    console.error("[Farming] settings save failed:", error);
    res.status(500).json({ message: "Could not save farming settings." });
  }
});

export default router;
