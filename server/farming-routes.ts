import { Router, type Request, type Response } from "express";
import multer from "multer";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { farmLocations, farmSettings } from "@shared/schema";
import { createBlock, listBlocks, restoreBlock, retireBlock, updateBlock } from "./farming-blocks";
import {
  addressPointForLocation,
  createLocation,
  listLocations,
  makeBaseLocation,
  refuseLocationDelete,
  replaceSampleFarm,
  retireLocation,
  updateLocation,
  type LocationActor,
} from "./farming-locations";
import { importFailure, importOutlines, previewOutlines } from "./farming-import";
import { catalogMeta, readCatalogSearch, searchCatalog, startCatalogImport } from "./farming-catalog";
import {
  addFinding,
  saveFinding,
  confirmGeneralList,
  confirmReport,
  createOrchardReport,
  draftFindings,
  getReport,
  importScoutingEmails,
  listProblems,
  listReports,
  listScouts,
  previewScoutingImport,
  readHandwriting,
  readScoutDocument,
  reorderPages,
  replaceReport,
  saveReportText,
  saveScout,
  setFindingStatus,
} from "./farming-scouting";
import {
  getUserPermissions,
  hasFeaturePermission,
  hasModuleAccess,
  isGlobalAdmin,
} from "./rbac";

const router = Router();
const outlineUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const scoutPages = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 20 } });
const scoutImport = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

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

function actor(req: Request): LocationActor {
  const user = (req as { user?: { platformUserId?: unknown } }).user;
  const userId = typeof user?.platformUserId === "string" ? user.platformUserId : null;
  return {
    userId,
    ipAddress: req.ip || null,
    userAgent: req.get("user-agent") || null,
  };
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
    const insurerName = textField(body.insurerName, "Insurer", false);
    if (!insurerName.ok) return res.status(400).json({ message: insurerName.message });
    const insuranceAmount = numberField(body.insuranceAmount, "Insurance amount", 0, 999999999999.99, 2);
    if (!insuranceAmount.ok) return res.status(400).json({ message: insuranceAmount.message });

    await loadSettings();
    const [saved] = await db.update(farmSettings).set({
      establishmentName: establishmentName.value!,
      insurerName: insurerName.value,
      insuranceAmount: insuranceAmount.value,
      updatedAt: new Date(),
    }).where(eq(farmSettings.id, "default")).returning();

    res.json(saved);
  } catch (error) {
    console.error("[Farming] settings save failed:", error);
    res.status(500).json({ message: "Could not save farming settings." });
  }
});

function sendLocation(res: Response, saved: Awaited<ReturnType<typeof createLocation>>, created = false) {
  if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
  res.status(created ? 201 : 200).json({ location: saved.location, ...saved.list });
}

router.get("/locations", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "blocks"))) return;
    const listed = await listLocations();
    if (!listed.ok) return res.status(listed.status).json({ message: listed.message });
    res.json(listed.list);
  } catch (error) {
    console.error("[Farming] location list failed:", error);
    res.status(500).json({ message: "Could not load locations." });
  }
});

router.get("/locations/:id/address-point", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "blocks"))) return;
    const point = await addressPointForLocation(req.params.id);
    if (!point.ok) return res.status(point.status).json({ message: point.message });
    res.json(point);
  } catch (error) {
    console.error("[Farming] address lookup failed");
    res.status(500).json({ message: "This address could not be placed." });
  }
});

router.post("/locations", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    sendLocation(res, await createLocation(req.body), true);
  } catch (error) {
    console.error("[Farming] location create failed:", error);
    res.status(500).json({ message: "Could not save the location." });
  }
});

router.put("/locations/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    sendLocation(res, await updateLocation(req.params.id, req.body));
  } catch (error) {
    console.error("[Farming] location update failed:", error);
    res.status(500).json({ message: "Could not save the location." });
  }
});

router.post("/locations/:id/retire", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    sendLocation(res, await retireLocation(req.params.id, req.body));
  } catch (error) {
    console.error("[Farming] location retire failed:", error);
    res.status(500).json({ message: "Could not retire the location." });
  }
});

router.delete("/locations/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    const [row] = await db.select({ id: farmLocations.id, isBase: farmLocations.isBase }).from(farmLocations)
      .where(eq(farmLocations.id, req.params.id));
    const refused = refuseLocationDelete(req.params.id, row ? [row] : []);
    res.status(refused.status).json({ message: refused.message });
  } catch (error) {
    console.error("[Farming] location delete refused:", error);
    res.status(400).json({ message: "Locations are retired, not deleted." });
  }
});

router.post("/locations/:id/make-base", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    sendLocation(res, await makeBaseLocation(req.params.id, req.body));
  } catch (error) {
    console.error("[Farming] main farm change failed:", error);
    res.status(500).json({ message: "Could not change the main farm." });
  }
});

router.post("/locations/:id/replace", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    sendLocation(res, await replaceSampleFarm(req.params.id, req.body, actor(req)));
  } catch (error) {
    console.error("[Farming] sample farm replace failed:", error);
    res.status(500).json({ message: "Could not replace the sample farm. It was left as it was." });
  }
});

router.post("/outlines/preview", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "blocks"))) return;
  } catch (failure) {
    console.error("[Farming] outline preview failed:", failure);
    res.status(500).json({ message: "Could not read the outlines." });
    return;
  }
  outlineUpload.single("file")(req, res, async (error) => {
    try {
      if (error) {
        const tooBig = typeof error === "object" && error !== null && "code" in error && error.code === "LIMIT_FILE_SIZE";
        return res.status(400).json({ message: tooBig ? "The file must be 5 MB or smaller." : "The file could not be read." });
      }
      const file = req.file;
      if (!file) return res.status(400).json({ message: "Choose a .kml or .kmz file." });
      const preview = await previewOutlines(file.originalname || "outlines.kml", file.buffer);
      res.json(preview);
    } catch (failure) {
      const known = importFailure(failure);
      if (known) return res.status(known.status).json({ message: known.message });
      console.error("[Farming] outline preview failed:", failure);
      res.status(500).json({ message: "Could not read the outlines." });
    }
  });
});

router.get("/catalog/meta", async (req, res) => {
  if (!(await allow(req, res, "read", "products"))) return;
  const search = readCatalogSearch(req.query as Record<string, unknown>);
  if (!search.ok) return res.status(400).json({ message: search.message });
  try {
    res.json(await catalogMeta(search.value));
  } catch (error) {
    console.error("[Farming] catalog filters failed:", error);
    res.status(500).json({ message: "Could not load the catalog filters." });
  }
});

router.get("/catalog", async (req, res) => {
  if (!(await allow(req, res, "read", "products"))) return;
  const search = readCatalogSearch(req.query as Record<string, unknown>);
  if (!search.ok) return res.status(400).json({ message: search.message });
  try {
    res.json(await searchCatalog(search.value));
  } catch (error) {
    console.error("[Farming] catalog search failed:", error);
    res.status(500).json({ message: "Could not search the catalog." });
  }
});

router.post("/catalog/import", async (req, res) => {
  if (!(await allow(req, res, "write", "products"))) return;
  const started = startCatalogImport(actor(req).userId);
  if (!started.ok) return res.status(409).json({ message: started.message });
  res.status(202).json({ message: "The catalog import has started." });
});

router.post("/outlines/import", async (req, res) => {
  try {
    const shapes = Array.isArray(req.body?.shapes) ? req.body.shapes as { kind?: string }[] : [];
    const needsSettings = shapes.some((shape) => shape?.kind === "location");
    const needsBlocks = shapes.some((shape) => shape?.kind === "block") || !needsSettings;
    if (needsBlocks && !(await allow(req, res, "write", "blocks"))) return;
    if (needsSettings && !(await allow(req, res, "write", "settings"))) return;
    const saved = await importOutlines(req.body);
    if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
    res.json({ warnings: saved.warnings });
  } catch (error) {
    console.error("[Farming] outline import failed:", error);
    res.status(500).json({ message: "Could not import the outlines. Nothing was saved." });
  }
});

function scoutResult(res: Response, saved: { ok: true } | { ok: false; status: number; message: string }, created = false) {
  if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
  res.status(created ? 201 : 200).json(saved);
}

function uploadError(error: unknown, limit: string) {
  const tooBig = typeof error === "object" && error !== null && "code" in error && error.code === "LIMIT_FILE_SIZE";
  const tooMany = typeof error === "object" && error !== null && "code" in error && error.code === "LIMIT_FILE_COUNT";
  if (tooBig || tooMany) return limit;
  return "The file could not be read.";
}

router.get("/scouting/scouts", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "scouting"))) return;
    res.json(await listScouts());
  } catch (error) {
    console.error("[Farming] scout list failed");
    res.status(500).json({ message: "Could not load scouts." });
  }
});

router.post("/scouting/scouts", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await saveScout(null, req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] scout save failed");
    res.status(500).json({ message: "Could not save the scout." });
  }
});

router.put("/scouting/scouts/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await saveScout(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scout save failed");
    res.status(500).json({ message: "Could not save the scout." });
  }
});

router.get("/scouting/problems", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "scouting"))) return;
    res.json(listProblems());
  } catch (error) {
    console.error("[Farming] scouting problems failed");
    res.status(500).json({ message: "Could not load problems." });
  }
});

router.get("/scouting/reports", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "scouting"))) return;
    const listed = await listReports(req.query as Record<string, unknown>);
    if (!listed.ok) return res.status(listed.status).json({ message: listed.message });
    res.json(listed);
  } catch (error) {
    console.error("[Farming] scouting list failed");
    res.status(500).json({ message: "Could not load scouting reports." });
  }
});

router.get("/scouting/reports/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "scouting"))) return;
    const report = await getReport(req.params.id);
    if (!report.ok) return res.status(report.status).json({ message: report.message });
    res.json(report);
  } catch (error) {
    console.error("[Farming] scouting report failed");
    res.status(500).json({ message: "Could not open that report." });
  }
});

router.get("/scouting/documents/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "scouting"))) return;
    const page = await readScoutDocument(req.params.id);
    if (!page.ok) return res.status(page.status).json({ message: page.message });
    const filename = page.filename.replace(/[\r\n"]/g, "");
    res.setHeader("Content-Type", page.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(page.content);
  } catch (error) {
    console.error("[Farming] scouting page failed");
    res.status(500).json({ message: "Could not open that page." });
  }
});

router.post("/scouting/reports", async (req, res) => {
  if (!(await allow(req, res, "write", "scouting"))) return;
  scoutPages.array("pages", 20)(req, res, async (error) => {
    try {
      if (error) return res.status(400).json({ message: uploadError(error, "Each page must be 15 MB or smaller, and a report can have at most 20 pages.") });
      const saved = await createOrchardReport(req.body ?? {}, req.files as { originalname: string; buffer: Buffer }[] ?? [], actor(req));
      if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
      res.status(201).json(saved);
    } catch (failure) {
      console.error("[Farming] scouting report save failed");
      res.status(500).json({ message: "Could not save the report." });
    }
  });
});

router.put("/scouting/reports/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await saveReportText(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scouting text save failed");
    res.status(500).json({ message: "Could not save the report." });
  }
});

router.post("/scouting/reports/:id/pages", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await reorderPages(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scouting page order failed");
    res.status(500).json({ message: "Could not reorder the pages." });
  }
});

router.post("/scouting/reports/:id/read", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await readHandwriting(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scouting reading failed");
    res.status(500).json({ message: "Could not read the pages." });
  }
});

router.post("/scouting/reports/:id/findings/add", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await addFinding(req.params.id, req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] scouting finding add failed");
    res.status(500).json({ message: "Could not add the finding." });
  }
});

router.post("/scouting/reports/:id/findings", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await draftFindings(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scouting findings failed");
    res.status(500).json({ message: "Could not draft findings." });
  }
});

router.post("/scouting/reports/:id/confirm", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await confirmReport(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] scouting confirm failed");
    res.status(500).json({ message: "Could not confirm the report." });
  }
});

router.post("/scouting/reports/:id/replace", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await replaceReport(req.params.id, req.body ?? {}, actor(req)), true);
  } catch (error) {
    console.error("[Farming] scouting replace failed");
    res.status(500).json({ message: "Could not correct the report." });
  }
});

router.post("/scouting/findings/:id/confirm", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await setFindingStatus(req.params.id, req.body ?? {}, actor(req), "confirmed"));
  } catch (error) {
    console.error("[Farming] scouting finding confirm failed");
    res.status(500).json({ message: "Could not confirm the finding." });
  }
});

router.post("/scouting/findings/:id/dismiss", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await setFindingStatus(req.params.id, req.body ?? {}, actor(req), "dismissed"));
  } catch (error) {
    console.error("[Farming] scouting finding dismiss failed");
    res.status(500).json({ message: "Could not dismiss the finding." });
  }
});

router.put("/scouting/findings/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await saveFinding(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] scouting block match failed");
    res.status(500).json({ message: "Could not match the block." });
  }
});

router.post("/scouting/import/preview", async (req, res) => {
  if (!(await allow(req, res, "write", "scouting"))) return;
  scoutImport.single("file")(req, res, async (error) => {
    try {
      if (error) return res.status(400).json({ message: uploadError(error, "The file must be 5 MB or smaller.") });
      if (!req.file) return res.status(400).json({ message: "Choose the JSON file." });
      const preview = await previewScoutingImport(req.file.buffer);
      if (!preview.ok) return res.status(preview.status).json({ message: preview.message });
      res.json(preview);
    } catch (failure) {
      console.error("[Farming] scouting import preview failed");
      res.status(500).json({ message: "Could not read that file." });
    }
  });
});

router.post("/scouting/import", async (req, res) => {
  if (!(await allow(req, res, "write", "scouting"))) return;
  scoutImport.single("file")(req, res, async (error) => {
    try {
      if (error) return res.status(400).json({ message: uploadError(error, "The file must be 5 MB or smaller.") });
      if (!req.file) return res.status(400).json({ message: "Choose the JSON file." });
      const saved = await importScoutingEmails(req.file.buffer, actor(req));
      if (!saved.ok) return res.status(saved.status).json({ message: saved.message });
      res.json(saved);
    } catch (failure) {
      console.error("[Farming] scouting import failed");
      res.status(500).json({ message: "Could not import the emails. Nothing was saved." });
    }
  });
});

router.post("/scouting/confirm-all", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await confirmGeneralList(req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] scouting confirm all failed");
    res.status(500).json({ message: "Could not confirm the emails." });
  }
});

export default router;
