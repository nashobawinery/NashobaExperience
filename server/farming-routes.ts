import { Router, type Request, type Response } from "express";
import multer from "multer";
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { farmDocuments, farmLocations, farmSettings } from "@shared/schema";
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
  moveReportToOrchard,
  replaceReport,
  saveReportText,
  saveScout,
  setFindingStatus,
} from "./farming-scouting";
import {
  createOurProduct,
  getOurProduct,
  listOurProducts,
  readProductDocument,
  readProductLabel,
  retireOurProduct,
  saveOurProduct,
  saveProductPrice,
  uploadProductFile,
  verifyOurProduct,
} from "./farming-products";
import { listCrew, saveApplicator, saveSprayer } from "./farming-crew";
import { checkSource, listReferences, saveNote, saveSource, setNoteStatus } from "./farming-references";
import {
  correctSpray,
  createSpray,
  deleteDraft,
  finishSpray,
  getSpray,
  inspectorRows,
  listPostings,
  listSprays,
  markPosting,
  missingRecords,
  postingSheet,
  repeatSpray,
  saveSpray,
  startSpray,
  todayBoard,
  yearUse,
} from "./farming-sprays";
import { stationWeather } from "./farming-weather";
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
const productPdf = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
const archiveUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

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

function scoutResult(res: Response, saved: { ok: true } | { ok: false; status: number; message: string; updatedAt?: string | null }, created = false) {
  if (!saved.ok) return res.status(saved.status).json({ message: saved.message, updatedAt: saved.updatedAt ?? null });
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

router.post("/scouting/reports/:id/orchard", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "scouting"))) return;
    scoutResult(res, await moveReportToOrchard(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] scouting move failed");
    res.status(500).json({ message: "Could not move the report." });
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

async function mayWrite(req: Request, featureKey: string): Promise<boolean> {
  const role = (req as { user?: { globalRole?: string } }).user?.globalRole;
  if (role === "super_admin" || role === "admin") return true;
  const permissions = await getUserPermissions(req);
  return isGlobalAdmin(permissions) || hasFeaturePermission(permissions, "farming", featureKey, "edit");
}

router.get("/products", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "products"))) return;
    res.json(await listOurProducts(req.query as Record<string, unknown>, await mayWrite(req, "products")));
  } catch (error) {
    console.error("[Farming] product list failed");
    res.status(500).json({ message: "Could not load our products." });
  }
});

router.get("/products/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "products"))) return;
    const found = await getOurProduct(req.params.id, await mayWrite(req, "products"));
    if ("ok" in found && found.ok === false) return res.status(found.status).json({ message: found.message });
    res.json(found);
  } catch (error) {
    console.error("[Farming] product failed");
    res.status(500).json({ message: "Could not load that product." });
  }
});

router.post("/products", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await createOurProduct(req.body ?? {}, actor(req)), true);
  } catch (error) {
    console.error("[Farming] product create failed");
    res.status(500).json({ message: "Could not add the product." });
  }
});

router.put("/products/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await saveOurProduct(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] product save failed");
    res.status(500).json({ message: "Could not save the product." });
  }
});

router.put("/products/:id/price", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await saveProductPrice(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] product price failed");
    res.status(500).json({ message: "Could not save the price." });
  }
});

router.post("/products/:id/verify", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await verifyOurProduct(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] product verify failed");
    res.status(500).json({ message: "Could not verify the label." });
  }
});

router.post("/products/:id/read-label", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await readProductLabel(req.params.id, actor(req)));
  } catch (error) {
    console.error("[Farming] label reading failed");
    res.status(500).json({ message: "Could not read the label." });
  }
});

router.post("/products/:id/retire", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "products"))) return;
    scoutResult(res, await retireOurProduct(req.params.id, actor(req)));
  } catch (error) {
    console.error("[Farming] product retire failed");
    res.status(500).json({ message: "Could not retire the product." });
  }
});

router.post("/products/:id/file", async (req, res) => {
  if (!(await allow(req, res, "write", "products"))) return;
  productPdf.single("file")(req, res, async (error) => {
    try {
      if (error) return res.status(400).json({ message: uploadError(error, "The file must be 15 MB or smaller.") });
      const kind = req.body?.kind === "sds" ? "sds" : "label";
      if (!req.file) return res.status(400).json({ message: "Choose a PDF." });
      scoutResult(res, await uploadProductFile(req.params.id, kind, req.file, actor(req)));
    } catch (failure) {
      console.error("[Farming] product file failed");
      res.status(500).json({ message: "Could not store the file." });
    }
  });
});

router.get("/documents/:id", async (req, res) => {
  try {
    const [meta] = await db.select({ filename: farmDocuments.filename }).from(farmDocuments).where(eq(farmDocuments.id, req.params.id));
    const archive = Boolean(meta?.filename.includes(" spray records - "));
    if (!(await allow(req, res, "read", archive ? "compliance" : "products"))) return;
    const file = await readProductDocument(req.params.id);
    if (!file.ok) return res.status(file.status).json({ message: file.message });
    res.setHeader("Content-Type", file.value.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${file.value.filename.replace(/"/g, "")}"`);
    res.send(file.value.content);
  } catch (error) {
    console.error("[Farming] document failed");
    res.status(500).json({ message: "Could not open the file." });
  }
});

router.get("/settings/crew", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "settings"))) return;
    res.json(await listCrew(actor(req).userId));
  } catch (error) {
    console.error("[Farming] crew list failed");
    res.status(500).json({ message: "Could not load applicators." });
  }
});

router.post("/settings/applicators", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveApplicator(null, req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] applicator save failed");
    res.status(500).json({ message: "Could not save the applicator." });
  }
});

router.put("/settings/applicators/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveApplicator(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] applicator save failed");
    res.status(500).json({ message: "Could not save the applicator." });
  }
});

router.post("/settings/sprayers", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveSprayer(null, req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] sprayer save failed");
    res.status(500).json({ message: "Could not save the sprayer." });
  }
});

router.put("/settings/sprayers/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveSprayer(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] sprayer save failed");
    res.status(500).json({ message: "Could not save the sprayer." });
  }
});

router.get("/references", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "settings"))) return;
    res.json(await listReferences());
  } catch (error) {
    console.error("[Farming] reference list failed");
    res.status(500).json({ message: "Could not load the reference library." });
  }
});

router.post("/references", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveSource(null, req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] reference save failed");
    res.status(500).json({ message: "Could not save the source." });
  }
});

router.put("/references/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveSource(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] reference save failed");
    res.status(500).json({ message: "Could not save the source." });
  }
});

router.post("/references/:id/check", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await checkSource(req.params.id));
  } catch (error) {
    console.error("[Farming] reference check failed");
    res.status(500).json({ message: "Could not check the source." });
  }
});

router.post("/references/notes", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    scoutResult(res, await saveNote(req.body ?? {}), true);
  } catch (error) {
    console.error("[Farming] reference note failed");
    res.status(500).json({ message: "Could not save the note." });
  }
});

router.post("/references/notes/:id/status", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "settings"))) return;
    const status = req.body?.status === "retired" ? "retired" : req.body?.status === "approved" ? "approved" : "";
    if (!status) return res.status(400).json({ message: "Choose approve or retire." });
    scoutResult(res, await setNoteStatus(req.params.id, status));
  } catch (error) {
    console.error("[Farming] reference note failed");
    res.status(500).json({ message: "Could not update the note." });
  }
});

router.get("/sprays", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "sprays"))) return;
    res.json(await listSprays());
  } catch (error) {
    console.error("[Farming] spray list failed");
    res.status(500).json({ message: "Could not load the sprays." });
  }
});

router.get("/sprays/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "sprays"))) return;
    const found = await getSpray(req.params.id);
    if (!found.ok) return res.status(found.status).json({ message: found.message });
    res.json(found);
  } catch (error) {
    console.error("[Farming] spray failed");
    res.status(500).json({ message: "Could not load that spray." });
  }
});

router.post("/sprays", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await createSpray(req.body ?? {}, actor(req)), true);
  } catch (error) {
    console.error("[Farming] spray create failed");
    res.status(500).json({ message: "Could not start the spray record." });
  }
});

router.put("/sprays/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await saveSpray(req.params.id, req.body ?? {}));
  } catch (error) {
    console.error("[Farming] spray save failed");
    res.status(500).json({ message: "Could not save the spray." });
  }
});

router.post("/sprays/:id/start", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await startSpray(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] spray start failed");
    res.status(500).json({ message: "Could not start the spray." });
  }
});

router.post("/sprays/:id/finish", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await finishSpray(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] spray finish failed");
    res.status(500).json({ message: "Could not finish the spray." });
  }
});

router.post("/sprays/:id/repeat", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await repeatSpray(req.params.id, req.body ?? {}, actor(req)), true);
  } catch (error) {
    console.error("[Farming] spray repeat failed");
    res.status(500).json({ message: "Could not repeat the spray." });
  }
});

router.post("/sprays/:id/correct", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await correctSpray(req.params.id, req.body ?? {}, actor(req)));
  } catch (error) {
    console.error("[Farming] spray correction failed");
    res.status(500).json({ message: "Could not correct the spray." });
  }
});

router.delete("/sprays/:id", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "sprays"))) return;
    scoutResult(res, await deleteDraft(req.params.id));
  } catch (error) {
    console.error("[Farming] spray delete failed");
    res.status(500).json({ message: "Could not delete the draft." });
  }
});

router.get("/today", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "sprays"))) return;
    res.json(await todayBoard());
  } catch (error) {
    console.error("[Farming] today board failed");
    res.status(500).json({ message: "Could not load today's blocks." });
  }
});

router.get("/weather", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "sprays"))) return;
    res.json(await stationWeather());
  } catch (error) {
    console.error("[Farming] station weather failed");
    res.status(500).json({ message: "Could not load the Nicewicz Family Farm station." });
  }
});

router.get("/compliance/postings", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    res.json(await listPostings());
  } catch (error) {
    console.error("[Farming] postings failed");
    res.status(500).json({ message: "Could not load postings." });
  }
});

router.post("/compliance/postings/:id/:action", async (req, res) => {
  try {
    if (!(await allow(req, res, "write", "compliance"))) return;
    const action = req.params.action === "posted" ? "posted" : req.params.action === "removed" ? "removed" : "";
    if (!action) return res.status(400).json({ message: "Choose posted or removed." });
    scoutResult(res, await markPosting(req.params.id, action, actor(req)));
  } catch (error) {
    console.error("[Farming] posting update failed");
    res.status(500).json({ message: "Could not update the posting." });
  }
});

router.get("/compliance/postings/:id/sheet", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    const sheet = await postingSheet(req.params.id);
    if (!sheet.ok) return res.status(sheet.status).json({ message: sheet.message });
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(sheet.value.html);
  } catch (error) {
    console.error("[Farming] posting sheet failed");
    res.status(500).json({ message: "Could not open the posting sheet." });
  }
});

router.get("/compliance/missing", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    res.json(await missingRecords());
  } catch (error) {
    console.error("[Farming] missing records failed");
    res.status(500).json({ message: "Could not list missing records." });
  }
});

router.get("/compliance/inspector", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    const from = String(req.query.from ?? "");
    const to = String(req.query.to ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return res.status(400).json({ message: "Choose a start and end date." });
    const report = await inspectorRows(from, to);
    if (req.query.format === "xlsx") {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(report.rows), "Sprays");
      const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="spray-records-${from}-to-${to}.xlsx"`);
      res.send(buffer);
      return;
    }
    res.json(report);
  } catch (error) {
    console.error("[Farming] inspector report failed");
    res.status(500).json({ message: "Could not build the inspector report." });
  }
});

router.get("/compliance/year", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    const year = Number(req.query.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: "Choose a year." });
    res.json(await yearUse(year));
  } catch (error) {
    console.error("[Farming] year report failed");
    res.status(500).json({ message: "Could not total the year." });
  }
});

router.get("/compliance/archive", async (req, res) => {
  try {
    if (!(await allow(req, res, "read", "compliance"))) return;
    const rows = await db.select({
      id: farmDocuments.id,
      filename: farmDocuments.filename,
      mimeType: farmDocuments.mimeType,
      createdAt: farmDocuments.createdAt,
    }).from(farmDocuments);
    res.json(rows.filter((row) => row.filename.includes(" spray records - ")));
  } catch (error) {
    console.error("[Farming] archive list failed");
    res.status(500).json({ message: "Could not list the paper archive." });
  }
});

router.post("/compliance/archive", async (req, res) => {
  if (!(await allow(req, res, "write", "compliance"))) return;
  archiveUpload.single("file")(req, res, async (error) => {
    try {
      if (error) return res.status(400).json({ message: uploadError(error, "The scan must be 25 MB or smaller.") });
      if (!req.file) return res.status(400).json({ message: "Choose a scan." });
      const year = String(req.body?.year ?? "");
      const description = String(req.body?.description ?? "").trim().replace(/[/\\]/g, "").slice(0, 80);
      if (!/^\d{4}$/.test(year) || !description) return res.status(400).json({ message: "Enter a year and a description." });
      const header = req.file.buffer.subarray(0, 8);
      const pdf = req.file.buffer.subarray(0, 5).toString("latin1") === "%PDF-";
      const jpeg = header[0] === 0xff && header[1] === 0xd8;
      const png = header.toString("hex").startsWith("89504e470d0a1a0a");
      if (!pdf && !jpeg && !png) return res.status(400).json({ message: "Use a PDF, JPEG, or PNG." });
      const [saved] = await db.insert(farmDocuments).values({
        kind: "other",
        filename: `${year} spray records - ${description}`,
        mimeType: pdf ? "application/pdf" : jpeg ? "image/jpeg" : "image/png",
        fileSize: req.file.buffer.length,
        content: req.file.buffer,
        uploadedById: actor(req).userId,
      }).returning({ id: farmDocuments.id, filename: farmDocuments.filename });
      res.status(201).json(saved);
    } catch (failure) {
      console.error("[Farming] archive upload failed");
      res.status(500).json({ message: "Could not store the scan." });
    }
  });
});

export default router;
