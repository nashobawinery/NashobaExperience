import { Router, Request, Response } from "express";
import { db } from "./db";
import { eq, and, desc, asc, gte } from "drizzle-orm";
import {
  mediaMusicians,
  mediaMusicEvents,
  mediaMusicianSubmissions,
  mediaMusicDayBanners,
  insertMusicianSchema,
  insertMusicEventSchema,
  insertMusicianSubmissionSchema,
  insertMusicDayBannerSchema,
} from "@shared/schema";
import { mediaEventVisibilityCutoffYmd } from "./special-calendar";
import {
  approveDateRequest,
  declineDateRequest,
  ensureMusicianPickLink,
  createInvitation,
  getBookingOverview,
  getPublicDatePick,
  inviteMusicians,
  reopenDateRequestForEvent,
  unapproveDateRequest,
  unapproveMusicEvent,
  MusicBookingError,
  submitPublicDatePick,
  updateBookingSeason,
} from "./music-booking";

const router = Router();

function requireAuth(req: Request, res: Response, next: Function) {
  const sess = req.session as any;
  if (!sess.platformAuth?.platformUserId) {
    return res.status(401).json({ error: "Not authenticated" });
  }
  next();
}

// ==================== Musicians CRUD ====================

router.get("/api/media/musicians", requireAuth, async (_req: Request, res: Response) => {
  try {
    const musicians = await db.select().from(mediaMusicians).orderBy(asc(mediaMusicians.name));
    res.json(musicians);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/musicians", requireAuth, async (req: Request, res: Response) => {
  try {
    const data = insertMusicianSchema.parse(req.body);
    const [musician] = await db.insert(mediaMusicians).values(data).returning();
    res.json(musician);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/musicians/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = insertMusicianSchema.partial().parse(req.body);
    const [musician] = await db.update(mediaMusicians).set(data).where(eq(mediaMusicians.id, id)).returning();
    if (!musician) return res.status(404).json({ error: "Musician not found" });
    res.json(musician);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/musicians/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(mediaMusicians).where(eq(mediaMusicians.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Music Events CRUD ====================

router.get("/api/media/music-events", requireAuth, async (_req: Request, res: Response) => {
  try {
    const events = await db.select().from(mediaMusicEvents).orderBy(desc(mediaMusicEvents.eventDate));
    res.json(events);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/music-events", requireAuth, async (req: Request, res: Response) => {
  try {
    const data = insertMusicEventSchema.parse(req.body);
    const [event] = await db.insert(mediaMusicEvents).values(data).returning();
    res.json(event);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/music-events/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = insertMusicEventSchema.partial().parse(req.body);
    const [event] = await db.update(mediaMusicEvents).set(data).where(eq(mediaMusicEvents.id, id)).returning();
    if (!event) return res.status(404).json({ error: "Event not found" });
    res.json(event);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/music-events/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    await reopenDateRequestForEvent(id);
    await db.delete(mediaMusicEvents).where(eq(mediaMusicEvents.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Musician Submissions ====================

router.get("/api/media/musician-submissions", requireAuth, async (_req: Request, res: Response) => {
  try {
    const submissions = await db.select().from(mediaMusicianSubmissions).orderBy(desc(mediaMusicianSubmissions.createdAt));
    res.json(submissions);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/api/media/musician-submissions/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const { status, reviewNotes } = req.body;

    if (!["approved", "declined"].includes(status)) {
      return res.status(400).json({ error: "Status must be 'approved' or 'declined'" });
    }

    const [existing] = await db.select().from(mediaMusicianSubmissions).where(eq(mediaMusicianSubmissions.id, id));
    if (!existing) return res.status(404).json({ error: "Submission not found" });

    const [submission] = await db
      .update(mediaMusicianSubmissions)
      .set({ status, reviewNotes, reviewedAt: new Date() })
      .where(eq(mediaMusicianSubmissions.id, id))
      .returning();

    if (status === "approved") {
      await db.insert(mediaMusicians).values({
        name: existing.musicianName,
        genre: existing.genre,
        bio: existing.bio,
        websiteUrl: existing.websiteUrl,
        contactEmail: existing.contactEmail,
        contactPhone: existing.contactPhone,
        isApproved: true,
        isActive: true,
      });
    }

    res.json(submission);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Public Endpoints ====================

router.post("/api/public/musician-submit", async (req: Request, res: Response) => {
  try {
    const data = insertMusicianSubmissionSchema.parse(req.body);

    if (!data.proAcknowledged) {
      return res.status(400).json({ error: "You must acknowledge the PRO licensing policy" });
    }
    if (!data.songList || data.songList.trim().length === 0) {
      return res.status(400).json({ error: "Song list is required" });
    }

    const [submission] = await db.insert(mediaMusicianSubmissions).values({
      ...data,
      status: "pending",
    }).returning();

    res.json(submission);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.get("/api/public/music-calendar", async (_req: Request, res: Response) => {
  try {
    const today = mediaEventVisibilityCutoffYmd();
    const events = await db
      .select({
        id: mediaMusicEvents.id,
        title: mediaMusicEvents.title,
        eventDate: mediaMusicEvents.eventDate,
        startTime: mediaMusicEvents.startTime,
        endTime: mediaMusicEvents.endTime,
        location: mediaMusicEvents.location,
        description: mediaMusicEvents.description,
        imageUrl: mediaMusicEvents.imageUrl,
        isFeatured: mediaMusicEvents.isFeatured,
        musicianId: mediaMusicEvents.musicianId,
        musicianName: mediaMusicians.name,
        musicianGenre: mediaMusicians.genre,
        musicianBio: mediaMusicians.bio,
        musicianImageUrl: mediaMusicians.imageUrl,
        musicianWebsiteUrl: mediaMusicians.websiteUrl,
      })
      .from(mediaMusicEvents)
      .leftJoin(mediaMusicians, eq(mediaMusicEvents.musicianId, mediaMusicians.id))
      .where(
        and(
          eq(mediaMusicEvents.isActive, true),
          gte(mediaMusicEvents.eventDate, today)
        )
      )
      .orderBy(asc(mediaMusicEvents.eventDate), asc(mediaMusicEvents.startTime));

    res.json(events);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Live Music day banners (public calendar) ====================

router.get("/api/media/music-day-banners", requireAuth, async (_req: Request, res: Response) => {
  try {
    const rows = await db.select().from(mediaMusicDayBanners).orderBy(desc(mediaMusicDayBanners.bannerDate));
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/music-day-banners", requireAuth, async (req: Request, res: Response) => {
  try {
    const data = insertMusicDayBannerSchema.parse(req.body);
    const [row] = await db.insert(mediaMusicDayBanners).values(data).returning();
    res.json(row);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/music-day-banners/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const data = insertMusicDayBannerSchema.partial().parse(req.body);
    const [row] = await db.update(mediaMusicDayBanners).set(data).where(eq(mediaMusicDayBanners.id, id)).returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/music-day-banners/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    await db.delete(mediaMusicDayBanners).where(eq(mediaMusicDayBanners.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/api/public/music-day-banners", async (_req: Request, res: Response) => {
  try {
    const today = mediaEventVisibilityCutoffYmd();
    const rows = await db
      .select({
        bannerDate: mediaMusicDayBanners.bannerDate,
        label: mediaMusicDayBanners.label,
      })
      .from(mediaMusicDayBanners)
      .where(and(eq(mediaMusicDayBanners.isActive, true), gte(mediaMusicDayBanners.bannerDate, today)))
      .orderBy(asc(mediaMusicDayBanners.bannerDate));
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function sendBookingError(res: Response, error: unknown) {
  if (error instanceof MusicBookingError) {
    return res.status(error.status).json({ error: error.message });
  }
  const message = error instanceof Error ? error.message : "Request failed";
  return res.status(500).json({ error: message });
}

router.get("/api/media/music-booking", requireAuth, async (_req: Request, res: Response) => {
  try {
    res.json(await getBookingOverview());
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.put("/api/media/music-booking/season", requireAuth, async (req: Request, res: Response) => {
  try {
    res.json(await updateBookingSeason(req.body));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/invitations", requireAuth, async (req: Request, res: Response) => {
  try {
    res.json(await createInvitation(req.body));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/invites", requireAuth, async (req: Request, res: Response) => {
  try {
    const musicianIds = Array.isArray(req.body?.musicianIds) ? req.body.musicianIds.map(Number) : [];
    res.json(await inviteMusicians(musicianIds));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/link", requireAuth, async (req: Request, res: Response) => {
  try {
    const musicianId = Number(req.body?.musicianId);
    const pickUrl = await ensureMusicianPickLink(musicianId);
    res.json({ pickUrl });
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/requests/:id/approve", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await approveDateRequest(id, String(req.body?.selectedDate || ""));
    res.json(result);
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/requests/:id/decline", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    await declineDateRequest(id, typeof req.body?.reviewNotes === "string" ? req.body.reviewNotes : undefined);
    res.json({ success: true });
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/requests/:id/unapprove", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    res.json(await unapproveDateRequest(id, String(req.body?.selectedDate || "")));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/media/music-booking/events/:id/unapprove", requireAuth, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    res.json(await unapproveMusicEvent(id));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.get("/api/public/music-date-pick/:token", async (req: Request, res: Response) => {
  try {
    res.json(await getPublicDatePick(req.params.token));
  } catch (error) {
    sendBookingError(res, error);
  }
});

router.post("/api/public/music-date-pick/:token", async (req: Request, res: Response) => {
  try {
    const dates = Array.isArray(req.body?.dates) ? req.body.dates.map(String) : [];
    res.json(await submitPublicDatePick(req.params.token, dates, req.body?.licensingAcknowledged === true));
  } catch (error) {
    sendBookingError(res, error);
  }
});

export default router;
