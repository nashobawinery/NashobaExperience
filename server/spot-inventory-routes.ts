import { Router, Request, Response } from "express";
import { db } from "./db";
import { eq, and, desc, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import QRCode from "qrcode";
import {
  spotInventoryLocations,
  spotInventoryAreas,
  spotInventorySessions,
  spotInventoryCounts,
  products,
  staffReportingStaff,
  insertSpotInventoryLocationSchema,
  insertSpotInventoryAreaSchema,
  insertSpotInventorySessionSchema,
  insertSpotInventoryCountSchema,
  type SpotInventoryLocation,
  type SpotInventoryArea,
  type SpotInventorySession,
  type SpotInventoryCount,
} from "@shared/schema";
import { ensureRetailTaproomInventory } from "./ensure-retail-taproom-inventory";
import {
  resolveCountScan,
  searchCountProducts,
} from "./spot-inventory-ledger";

const router = Router();

// Update schemas for PATCH endpoints (partial, with only allowed fields)
const updateLocationSchema = insertSpotInventoryLocationSchema.partial().pick({
  name: true,
  description: true,
  address: true,
  accessCode: true,
  isActive: true,
});

const updateAreaSchema = insertSpotInventoryAreaSchema.partial().pick({
  name: true,
  description: true,
  photoUrl: true,
  sortOrder: true,
  isActive: true,
});

const updateSessionSchema = z.object({
  status: z.enum(["in_progress", "completed", "cancelled"]).optional(),
  completedAt: z.coerce.date().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const updateCountSchema = z.object({
  quantity: z.number().int().min(0).optional(),
  notes: z.string().optional().nullable(),
});

// ============================================
// LOCATIONS
// ============================================

router.get("/locations", async (req: Request, res: Response) => {
  try {
    await ensureRetailTaproomInventory();
    const locations = await db
      .select()
      .from(spotInventoryLocations)
      .orderBy(spotInventoryLocations.name);
    res.json(locations);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching locations:", error);
    res.status(500).json({ error: error.message });
  }
});

router.get("/locations/:id", async (req: Request, res: Response) => {
  try {
    const [location] = await db
      .select()
      .from(spotInventoryLocations)
      .where(eq(spotInventoryLocations.id, req.params.id));
    
    if (!location) {
      return res.status(404).json({ error: "Location not found" });
    }
    res.json(location);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching location:", error);
    res.status(500).json({ error: error.message });
  }
});

router.post("/locations", async (req: Request, res: Response) => {
  try {
    const parsed = insertSpotInventoryLocationSchema.parse(req.body);
    const [location] = await db
      .insert(spotInventoryLocations)
      .values(parsed)
      .returning();
    res.status(201).json(location);
  } catch (error: any) {
    console.error("[Spot Inventory] Error creating location:", error);
    res.status(400).json({ error: error.message });
  }
});

router.patch("/locations/:id", async (req: Request, res: Response) => {
  try {
    const parsed = updateLocationSchema.parse(req.body);
    
    const [location] = await db
      .update(spotInventoryLocations)
      .set({ ...parsed, updatedAt: new Date() })
      .where(eq(spotInventoryLocations.id, req.params.id))
      .returning();
    
    if (!location) {
      return res.status(404).json({ error: "Location not found" });
    }
    res.json(location);
  } catch (error: any) {
    console.error("[Spot Inventory] Error updating location:", error);
    res.status(400).json({ error: error.message });
  }
});

router.delete("/locations/:id", async (req: Request, res: Response) => {
  try {
    await db
      .delete(spotInventoryLocations)
      .where(eq(spotInventoryLocations.id, req.params.id));
    res.status(204).send();
  } catch (error: any) {
    console.error("[Spot Inventory] Error deleting location:", error);
    res.status(500).json({ error: error.message });
  }
});

// Location code verification for staff access
router.post("/locations/verify-code", async (req: Request, res: Response) => {
  try {
    const { code } = req.body;
    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: "Access code is required" });
    }

    // Find location with matching access code
    const [location] = await db
      .select()
      .from(spotInventoryLocations)
      .where(and(
        eq(spotInventoryLocations.accessCode, code),
        eq(spotInventoryLocations.isActive, true)
      ));

    if (!location) {
      return res.status(401).json({ error: "Invalid access code" });
    }

    // Get all active areas for this location
    const areas = await db
      .select()
      .from(spotInventoryAreas)
      .where(and(
        eq(spotInventoryAreas.locationId, location.id),
        eq(spotInventoryAreas.isActive, true)
      ))
      .orderBy(spotInventoryAreas.sortOrder, spotInventoryAreas.name);

    // Return location with areas (could be empty if no active areas exist)
    res.json({ 
      location, 
      areas,
      hasAreas: areas.length > 0 
    });
  } catch (error: any) {
    console.error("[Spot Inventory] Error verifying location code:", error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// AREAS
// ============================================

router.get("/areas", async (req: Request, res: Response) => {
  try {
    const { locationId } = req.query;
    
    let areas;
    if (locationId) {
      areas = await db.select().from(spotInventoryAreas)
        .where(eq(spotInventoryAreas.locationId, locationId as string))
        .orderBy(spotInventoryAreas.sortOrder, spotInventoryAreas.name);
    } else {
      areas = await db.select().from(spotInventoryAreas)
        .orderBy(spotInventoryAreas.sortOrder, spotInventoryAreas.name);
    }
    
    res.json(areas);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching areas:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get areas by location ID (for admin dashboard)
router.get("/areas/by-location/:locationId", async (req: Request, res: Response) => {
  try {
    const areas = await db
      .select()
      .from(spotInventoryAreas)
      .where(eq(spotInventoryAreas.locationId, req.params.locationId))
      .orderBy(spotInventoryAreas.sortOrder, spotInventoryAreas.name);
    
    res.json(areas);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching areas by location:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get QR code for an area
router.get("/areas/:id/qr-code", async (req: Request, res: Response) => {
  try {
    const [area] = await db
      .select()
      .from(spotInventoryAreas)
      .where(eq(spotInventoryAreas.id, req.params.id));
    
    if (!area) {
      return res.status(404).json({ error: "Area not found" });
    }

    // Generate QR code URL that links to the staff app with this area pre-selected
    const baseUrl = process.env.APP_URL
      || (process.env.REPLIT_DOMAINS?.split(",")[0] ? `https://${process.env.REPLIT_DOMAINS.split(",")[0]}` : null)
      || 'https://nashobawinery.org';
    const qrUrl = `${baseUrl}/spot-inventory/staff?areaId=${area.id}`;
    
    // Generate QR code as data URL
    const qrCodeDataUrl = await QRCode.toDataURL(qrUrl, {
      width: 300,
      margin: 2,
      color: {
        dark: "#000000",
        light: "#FFFFFF"
      }
    });
    
    res.json({ 
      qrCode: qrCodeDataUrl, 
      url: qrUrl,
      areaId: area.id,
      areaName: area.name
    });
  } catch (error: any) {
    console.error("[Spot Inventory] Error generating QR code:", error);
    res.status(500).json({ error: error.message });
  }
});

router.get("/areas/:id", async (req: Request, res: Response) => {
  try {
    const [area] = await db
      .select()
      .from(spotInventoryAreas)
      .where(eq(spotInventoryAreas.id, req.params.id));
    
    if (!area) {
      return res.status(404).json({ error: "Area not found" });
    }
    res.json(area);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching area:", error);
    res.status(500).json({ error: error.message });
  }
});

router.post("/areas", async (req: Request, res: Response) => {
  try {
    const parsed = insertSpotInventoryAreaSchema.parse(req.body);
    const [area] = await db
      .insert(spotInventoryAreas)
      .values(parsed)
      .returning();
    res.status(201).json(area);
  } catch (error: any) {
    console.error("[Spot Inventory] Error creating area:", error);
    res.status(400).json({ error: error.message });
  }
});

router.patch("/areas/:id", async (req: Request, res: Response) => {
  try {
    const parsed = updateAreaSchema.parse(req.body);
    
    const [area] = await db
      .update(spotInventoryAreas)
      .set({ ...parsed, updatedAt: new Date() })
      .where(eq(spotInventoryAreas.id, req.params.id))
      .returning();
    
    if (!area) {
      return res.status(404).json({ error: "Area not found" });
    }
    res.json(area);
  } catch (error: any) {
    console.error("[Spot Inventory] Error updating area:", error);
    res.status(400).json({ error: error.message });
  }
});

router.delete("/areas/:id", async (req: Request, res: Response) => {
  try {
    await db
      .delete(spotInventoryAreas)
      .where(eq(spotInventoryAreas.id, req.params.id));
    res.status(204).send();
  } catch (error: any) {
    console.error("[Spot Inventory] Error deleting area:", error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// SESSIONS
// ============================================

router.get("/sessions", async (req: Request, res: Response) => {
  try {
    const { areaId, status, date } = req.query;
    
    const sessions = await db.select({
      session: spotInventorySessions,
      area: spotInventoryAreas,
    })
    .from(spotInventorySessions)
    .leftJoin(spotInventoryAreas, eq(spotInventorySessions.areaId, spotInventoryAreas.id))
    .orderBy(desc(spotInventorySessions.startedAt));
    
    let result = sessions.map(s => ({
      ...s.session,
      area: s.area
    }));
    
    if (areaId) {
      result = result.filter(s => s.areaId === areaId);
    }
    if (status) {
      result = result.filter(s => s.status === status);
    }
    if (date) {
      const dateStr = date as string;
      const startOfDay = new Date(dateStr);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(dateStr);
      endOfDay.setHours(23, 59, 59, 999);
      result = result.filter(s => {
        const completed = s.completedAt ? new Date(s.completedAt) : null;
        return completed && completed >= startOfDay && completed <= endOfDay;
      });
    }
    
    res.json(result);
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching sessions:", error);
    res.status(500).json({ error: error.message });
  }
});

router.get("/sessions/:id", async (req: Request, res: Response) => {
  try {
    const [session] = await db
      .select()
      .from(spotInventorySessions)
      .where(eq(spotInventorySessions.id, req.params.id));
    
    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    const counts = await db
      .select()
      .from(spotInventoryCounts)
      .where(eq(spotInventoryCounts.sessionId, req.params.id))
      .orderBy(spotInventoryCounts.scannedAt);
    
    res.json({ ...session, counts });
  } catch (error: any) {
    console.error("[Spot Inventory] Error fetching session:", error);
    res.status(500).json({ error: error.message });
  }
});

router.post("/sessions", async (req: Request, res: Response) => {
  try {
    const parsed = insertSpotInventorySessionSchema.parse(req.body);
    
    // Additional validation: ensure staffName is not empty/whitespace
    if (!parsed.staffName || parsed.staffName.trim().length === 0) {
      return res.status(400).json({ error: "Staff name is required" });
    }
    
    const [session] = await db
      .insert(spotInventorySessions)
      .values({
        ...parsed,
        staffName: parsed.staffName.trim(), // Normalize staffName
      })
      .returning();
    res.status(201).json(session);
  } catch (error: any) {
    console.error("[Spot Inventory] Error creating session:", error);
    res.status(400).json({ error: error.message });
  }
});

router.patch("/sessions/:id", async (req: Request, res: Response) => {
  try {
    const parsed = updateSessionSchema.parse(req.body);
    const updateData: typeof parsed & { updatedAt: Date; completedAt?: Date } = {
      ...parsed,
      updatedAt: new Date(),
    };
    
    if (parsed.status === "completed" && !parsed.completedAt) {
      updateData.completedAt = new Date();
    }
    
    const [session] = await db
      .update(spotInventorySessions)
      .set(updateData)
      .where(eq(spotInventorySessions.id, req.params.id))
      .returning();
    
    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }
    res.json(session);
  } catch (error: any) {
    console.error("[Spot Inventory] Error updating session:", error);
    res.status(400).json({ error: error.message });
  }
});

// ============================================
// COUNTS
// ============================================

router.post("/counts", async (req: Request, res: Response) => {
  try {
    await ensureRetailTaproomInventory();
    const parsed = insertSpotInventoryCountSchema.parse(req.body);
    if (!parsed.productId && !parsed.toastItemGuid) {
      return res.status(400).json({
        error:
          "Missing: scan a UPC that matches a Toast item or a catalog SKU. Do not invent a product.",
      });
    }
    const ledger =
      parsed.ledger === "retail" || parsed.ledger === "cellartraks"
        ? parsed.ledger
        : "cellartraks";
    const [count] = await db
      .insert(spotInventoryCounts)
      .values({ ...parsed, ledger })
      .returning();
    res.status(201).json(count);
  } catch (error: any) {
    console.error("[Spot Inventory] Error creating count:", error);
    res.status(400).json({ error: error.message });
  }
});

router.patch("/counts/:id", async (req: Request, res: Response) => {
  try {
    const parsed = updateCountSchema.parse(req.body);
    
    const [count] = await db
      .update(spotInventoryCounts)
      .set({ ...parsed, updatedAt: new Date() })
      .where(eq(spotInventoryCounts.id, req.params.id))
      .returning();
    
    if (!count) {
      return res.status(404).json({ error: "Count not found" });
    }
    res.json(count);
  } catch (error: any) {
    console.error("[Spot Inventory] Error updating count:", error);
    res.status(400).json({ error: error.message });
  }
});

router.delete("/counts/:id", async (req: Request, res: Response) => {
  try {
    await db
      .delete(spotInventoryCounts)
      .where(eq(spotInventoryCounts.id, req.params.id));
    res.status(204).send();
  } catch (error: any) {
    console.error("[Spot Inventory] Error deleting count:", error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// PRODUCT LOOKUP (for barcode scanning)
// ============================================

router.get("/products/lookup", async (req: Request, res: Response) => {
  try {
    const sku = String(req.query.sku || "").trim();
    const search = String(req.query.search || "").trim();

    if (sku) {
      const hit = await resolveCountScan(sku);
      if (!hit) {
        return res.status(404).json({
          error: `Missing: barcode ${sku} is not in Toast or the alcohol catalog. Count it only after it is mapped, or search by name.`,
        });
      }
      return res.json({
        id: hit.productId || hit.toastItemGuid || sku,
        name: hit.name,
        sku: hit.sku,
        upc: hit.upc,
        category: hit.category,
        ledger: hit.ledger,
        toastItemGuid: hit.toastItemGuid,
        productId: hit.productId,
        reason: hit.reason,
      });
    }

    if (search) {
      const results = await searchCountProducts(search);
      return res.json(
        results.map((hit) => ({
          id: hit.productId || hit.toastItemGuid || hit.name,
          name: hit.name,
          sku: hit.sku,
          upc: hit.upc,
          category: hit.category,
          ledger: hit.ledger,
          toastItemGuid: hit.toastItemGuid,
          productId: hit.productId,
          reason: hit.reason,
        }))
      );
    }

    res.status(400).json({ error: "Must provide sku or search parameter" });
  } catch (error: any) {
    console.error("[Spot Inventory] Error looking up product:", error);
    res.status(500).json({ error: error.message });
  }
});

router.get("/staff", async (_req: Request, res: Response) => {
  try {
    const rows = await db
      .select({
        id: staffReportingStaff.id,
        name: staffReportingStaff.displayName,
      })
      .from(staffReportingStaff)
      .where(eq(staffReportingStaff.isActive, true))
      .orderBy(staffReportingStaff.displayName);
    res.json({ staff: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/staff/verify", async (req: Request, res: Response) => {
  try {
    const staffId = String(req.body?.staffId || "").trim();
    const pin = String(req.body?.pin || "").trim();
    if (!staffId) {
      return res.status(400).json({ error: "Missing: choose your name." });
    }
    if (!pin) {
      return res.status(400).json({ error: "Missing: six-digit PIN / staff access code." });
    }
    const [row] = await db
      .select()
      .from(staffReportingStaff)
      .where(
        and(eq(staffReportingStaff.id, staffId), eq(staffReportingStaff.isActive, true))
      );
    if (!row || row.accessCode !== pin) {
      return res.status(401).json({ error: "I didn't recognize that PIN. Try again." });
    }
    await db
      .update(staffReportingStaff)
      .set({ lastUsedAt: new Date(), updatedAt: new Date() })
      .where(eq(staffReportingStaff.id, row.id));
    res.json({ id: row.id, name: row.displayName });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/post-to-cellartraks", async (req: Request, res: Response) => {
  try {
    const date = String(req.body?.date || "").trim();
    if (!date) {
      return res.status(400).json({ error: "Missing: count date (YYYY-MM-DD)." });
    }
    const ctUrl = (process.env.CELLARTRAKS_APP_URL || "").replace(/\/$/, "");
    const ctKey =
      process.env.CELLARTRAKS_INBOUND_KEY || process.env.CELLARTRAKS_ADMIN_KEY || "";
    if (!ctUrl || !ctKey) {
      return res.status(400).json({
        error:
          "Missing: CELLARTRAKS_APP_URL and CELLARTRAKS_INBOUND_KEY. Alcoholic counts stay in Nashoba Experience until CellarTraks can receive them.",
      });
    }

    const startOfDay = new Date(`${date}T00:00:00`);
    const endOfDay = new Date(`${date}T23:59:59.999`);
    const sessions = await db
      .select({
        session: spotInventorySessions,
        area: spotInventoryAreas,
      })
      .from(spotInventorySessions)
      .leftJoin(spotInventoryAreas, eq(spotInventorySessions.areaId, spotInventoryAreas.id))
      .where(
        and(
          eq(spotInventorySessions.status, "completed"),
          gte(spotInventorySessions.completedAt, startOfDay),
          lte(spotInventorySessions.completedAt, endOfDay)
        )
      );
    if (sessions.length === 0) {
      return res.status(400).json({
        error: `Missing: no completed area counts on ${date}. Finish every taproom area first.`,
      });
    }

    const sessionIds = sessions.map((s) => s.session.id);
    const allCounts = await db
      .select()
      .from(spotInventoryCounts)
      .where(sql`${spotInventoryCounts.sessionId} IN (${sql.join(sessionIds.map((id) => sql`${id}`), sql`, `)})`);

    const alcohol = allCounts.filter((c) => c.ledger !== "retail");
    const retailKept = allCounts.length - alcohol.length;
    if (alcohol.length === 0) {
      return res.status(400).json({
        error:
          "No alcoholic / CellarTraks lines on this count. Cheese, merch, and other retail stay in Nashoba Experience.",
      });
    }

    const areaBySession = new Map(
      sessions.map((s) => [s.session.id, s.area?.name || ""])
    );
    const payload = {
      countedAt: date,
      source: "nashoba_experience",
      lines: alcohol.map((c) => ({
        nashobaProductId: c.productId,
        toastItemGuid: c.toastItemGuid,
        sku: c.sku,
        upc: c.upc || c.sku,
        name: c.productName,
        quantity: c.quantity,
        areaName: areaBySession.get(c.sessionId) || "",
        countedBy: sessions.find((s) => s.session.id === c.sessionId)?.session.staffName || "",
      })),
    };

    const resCt = await fetch(`${ctUrl}/api/physical-counts/import`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": ctKey,
      },
      body: JSON.stringify(payload),
    });
    const body = await resCt.json().catch(() => ({}));
    if (!resCt.ok) {
      return res.status(resCt.status).json({
        error: body.error || "CellarTraks rejected the alcoholic count.",
      });
    }
    res.json({
      ok: true,
      posted: alcohol.length,
      retailKeptInNe: retailKept,
      cellartraks: body,
    });
  } catch (error: any) {
    console.error("[Spot Inventory] post-to-cellartraks", error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// INVENTORY REPORT
// ============================================

router.get("/report", async (req: Request, res: Response) => {
  try {
    const { date, locationId } = req.query;
    
    if (!date) {
      return res.status(400).json({ error: "Date parameter is required" });
    }
    
    const reportDate = new Date(date as string);
    const startOfDay = new Date(reportDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(reportDate);
    endOfDay.setHours(23, 59, 59, 999);
    
    // Get all completed sessions for the date
    let sessionsQuery = db.select({
      session: spotInventorySessions,
      area: spotInventoryAreas,
      location: spotInventoryLocations,
    })
    .from(spotInventorySessions)
    .leftJoin(spotInventoryAreas, eq(spotInventorySessions.areaId, spotInventoryAreas.id))
    .leftJoin(spotInventoryLocations, eq(spotInventoryAreas.locationId, spotInventoryLocations.id))
    .where(
      and(
        eq(spotInventorySessions.status, "completed"),
        gte(spotInventorySessions.completedAt, startOfDay),
        lte(spotInventorySessions.completedAt, endOfDay)
      )
    );
    
    const sessions = await sessionsQuery;
    
    // Filter by location if specified
    let filteredSessions = sessions;
    if (locationId) {
      filteredSessions = sessions.filter(s => s.location?.id === locationId);
    }
    
    if (filteredSessions.length === 0) {
      return res.json({
        location_name: locationId ? "Selected Location" : "All Locations",
        report_date: date,
        areas: [],
        products: []
      });
    }
    
    // Get unique areas
    const areasMap = new Map();
    filteredSessions.forEach(s => {
      if (s.area && !areasMap.has(s.area.id)) {
        areasMap.set(s.area.id, { id: s.area.id, name: s.area.name });
      }
    });
    const areas = Array.from(areasMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    
    // Get all counts for these sessions
    const sessionIds = filteredSessions.map(s => s.session.id);
    const allCounts = await db
      .select()
      .from(spotInventoryCounts)
      .where(sql`${spotInventoryCounts.sessionId} IN (${sql.join(sessionIds.map(id => sql`${id}`), sql`, `)})`);
    
    // Also need to get session -> area mapping
    const sessionToArea = new Map<string, string>();
    filteredSessions.forEach(s => {
      if (s.area) {
        sessionToArea.set(s.session.id, s.area.id);
      }
    });
    
    // Build product totals
    const productMap = new Map<string, {
      product_id: string;
      name: string;
      total: number;
      ledger: string;
      by_area: Record<string, number>;
    }>();
    
    allCounts.forEach(count => {
      const areaId = sessionToArea.get(count.sessionId);
      if (!areaId) return;
      
      const key = count.productId || count.toastItemGuid || count.productName;
      if (!productMap.has(key)) {
        productMap.set(key, {
          product_id: key,
          name: count.productName,
          total: 0,
          ledger: count.ledger || "cellartraks",
          by_area: {}
        });
      }
      
      const productEntry = productMap.get(key)!;
      productEntry.total += count.quantity;
      productEntry.by_area[areaId] = (productEntry.by_area[areaId] || 0) + count.quantity;
    });
    
    const productsResult = Array.from(productMap.values())
      .sort((a, b) => a.name.localeCompare(b.name));
    
    // Fill in zeros for areas with no counts
    productsResult.forEach(p => {
      areas.forEach(area => {
        if (!(area.id in p.by_area)) {
          p.by_area[area.id] = 0;
        }
      });
    });
    
    const locationName = locationId && filteredSessions[0]?.location 
      ? filteredSessions[0].location.name 
      : "All Locations";
    
    res.json({
      location_name: locationName,
      report_date: date,
      areas,
      products: productsResult
    });
  } catch (error: any) {
    console.error("[Spot Inventory] Error generating report:", error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
