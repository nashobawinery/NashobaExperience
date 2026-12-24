import { Router, Request, Response } from "express";
import { db } from "./db";
import { eq, and, desc, asc, gte, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import {
  mediaFoodTrucks,
  mediaFoodTruckEvents,
  mediaFoodTruckDayBanners,
  mediaFoodTruckSubmissions,
  mediaFoodTruckReviews,
  insertFoodTruckSchema,
  insertFoodTruckEventSchema,
  insertFoodTruckDayBannerSchema,
  insertFoodTruckSubmissionSchema,
  insertFoodTruckReviewSchema,
} from "@shared/schema";
import { ObjectStorageService } from "./objectStorage";
import { requireModuleAccess } from "./rbac";
import { mediaEventVisibilityCutoffYmd } from "./special-calendar";
import {
  FoodTruckBookingError,
  approveFoodTruckDateRequest,
  createFoodTruckInvitation,
  declineFoodTruckDateRequest,
  getFoodTruckBookingOverview,
  getPublicFoodTruckDatePick,
  reopenFoodTruckDateRequestForEvent,
  submitPublicFoodTruckDatePick,
  unapproveFoodTruckDateRequest,
  unapproveFoodTruckEvent,
} from "./food-truck-booking";

const router = Router();
const requireFoodTruckAccess = requireModuleAccess("media_center");

const foodTruckReviewPayloadSchema = z.object({
  foodTruckId: z.coerce.number().int().positive(),
  rating: z.coerce.number().int().min(1).max(5),
  foodQuality: z.string().optional().nullable(),
  serviceQuality: z.string().optional().nullable(),
  cleanliness: z.string().optional().nullable(),
  professionalism: z.string().optional().nullable(),
  overallNotes: z.string().optional().nullable(),
  wouldRecommend: z.boolean().optional(),
  reviewedBy: z.string().trim().min(1).max(255),
  reviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

// ==================== Food Trucks CRUD ====================

router.get("/api/media/food-trucks", requireFoodTruckAccess, async (_req: Request, res: Response) => {
  try {
    const trucks = await db.select().from(mediaFoodTrucks).orderBy(asc(mediaFoodTrucks.name));
    res.json(trucks);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/food-trucks", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const data = insertFoodTruckSchema.parse(req.body);
    console.log('Food Truck Creation Data:', {
      ...data,
      permitImageUrl: data.permitImageUrl
    });
    const [truck] = await db.insert(mediaFoodTrucks).values(data).returning();
    res.json(truck);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/food-trucks/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = insertFoodTruckSchema.partial().parse(req.body);
    console.log('Food Truck Update Data:', {
      id,
      ...data,
      permitImageUrl: data.permitImageUrl
    });
    const [truck] = await db.update(mediaFoodTrucks).set(data).where(eq(mediaFoodTrucks.id, id)).returning();
    if (!truck) return res.status(404).json({ error: "Food truck not found" });
    res.json(truck);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/food-trucks/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    
    // First delete all related events
    await db.delete(mediaFoodTruckEvents).where(eq(mediaFoodTruckEvents.foodTruckId, id));
    
    // Then delete the food truck
    await db.delete(mediaFoodTrucks).where(eq(mediaFoodTrucks.id, id));
    
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Food Truck Events CRUD ====================

router.get("/api/media/food-truck-events", requireFoodTruckAccess, async (_req: Request, res: Response) => {
  try {
    const events = await db.select().from(mediaFoodTruckEvents).orderBy(desc(mediaFoodTruckEvents.eventDate));
    res.json(events);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/food-truck-events", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const data = insertFoodTruckEventSchema.parse(req.body);
    const [event] = await db.insert(mediaFoodTruckEvents).values(data).returning();
    res.json(event);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/food-truck-events/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = insertFoodTruckEventSchema.partial().parse(req.body);
    const [event] = await db.update(mediaFoodTruckEvents).set(data).where(eq(mediaFoodTruckEvents.id, id)).returning();
    if (!event) return res.status(404).json({ error: "Event not found" });
    res.json(event);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/food-truck-events/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    await reopenFoodTruckDateRequestForEvent(id);
    await db.delete(mediaFoodTruckEvents).where(eq(mediaFoodTruckEvents.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function sendFoodTruckBookingError(res: Response, error: unknown) {
  if (error instanceof FoodTruckBookingError) {
    return res.status(error.status).json({ error: error.message });
  }
  const message = error instanceof Error ? error.message : "Request failed";
  return res.status(500).json({ error: message });
}

router.get("/api/media/food-truck-booking", requireFoodTruckAccess, async (_req: Request, res: Response) => {
  try {
    res.json(await getFoodTruckBookingOverview());
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/media/food-truck-booking/invitations", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    res.json(await createFoodTruckInvitation(req.body));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/media/food-truck-booking/requests/:id/approve", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    res.json(await approveFoodTruckDateRequest(id, String(req.body?.selectedDate || "")));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/media/food-truck-booking/requests/:id/decline", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    await declineFoodTruckDateRequest(id);
    res.json({ success: true });
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/media/food-truck-booking/requests/:id/unapprove", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    res.json(await unapproveFoodTruckDateRequest(id, String(req.body?.selectedDate || "")));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/media/food-truck-booking/events/:id/unapprove", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    res.json(await unapproveFoodTruckEvent(id));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.get("/api/public/food-truck-date-pick/:token", async (req: Request, res: Response) => {
  try {
    res.json(await getPublicFoodTruckDatePick(req.params.token));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

router.post("/api/public/food-truck-date-pick/:token", async (req: Request, res: Response) => {
  try {
    const dates = Array.isArray(req.body?.dates) ? req.body.dates.map(String) : [];
    res.json(await submitPublicFoodTruckDatePick(req.params.token, dates, req.body?.permitAcknowledged === true));
  } catch (error) {
    sendFoodTruckBookingError(res, error);
  }
});

// ==================== Food truck day banners (public calendar labels only) ====================

router.get("/api/media/food-truck-day-banners", requireFoodTruckAccess, async (_req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(mediaFoodTruckDayBanners)
      .orderBy(desc(mediaFoodTruckDayBanners.bannerDate));
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/food-truck-day-banners", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const data = insertFoodTruckDayBannerSchema.parse(req.body);
    const [row] = await db.insert(mediaFoodTruckDayBanners).values(data).returning();
    res.json(row);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/food-truck-day-banners/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = insertFoodTruckDayBannerSchema.partial().parse(req.body);
    const [row] = await db
      .update(mediaFoodTruckDayBanners)
      .set(data)
      .where(eq(mediaFoodTruckDayBanners.id, id))
      .returning();
    if (!row) return res.status(404).json({ error: "Day banner not found" });
    res.json(row);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/food-truck-day-banners/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(mediaFoodTruckDayBanners).where(eq(mediaFoodTruckDayBanners.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Food Truck Submissions ====================

router.get("/api/media/food-truck-submissions", requireFoodTruckAccess, async (_req: Request, res: Response) => {
  try {
    const submissions = await db.select().from(mediaFoodTruckSubmissions).orderBy(desc(mediaFoodTruckSubmissions.createdAt));
    res.json(submissions);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/api/media/food-truck-submissions/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const { status, reviewNotes } = req.body;

    if (!["approved", "declined"].includes(status)) {
      return res.status(400).json({ error: "Status must be 'approved' or 'declined'" });
    }

    const [existing] = await db.select().from(mediaFoodTruckSubmissions).where(eq(mediaFoodTruckSubmissions.id, id));
    if (!existing) return res.status(404).json({ error: "Submission not found" });

    const [submission] = await db
      .update(mediaFoodTruckSubmissions)
      .set({ status, reviewNotes, reviewedAt: new Date() })
      .where(eq(mediaFoodTruckSubmissions.id, id))
      .returning();

    if (status === "approved") {
      await db.insert(mediaFoodTrucks).values({
        name: existing.truckName,
        cuisineType: existing.cuisineType,
        description: existing.description,
        websiteUrl: existing.websiteUrl,
        contactEmail: existing.contactEmail,
        contactPhone: existing.contactPhone,
        isApproved: true,
        isActive: true,
      });
    }

    res.json(submission);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

// ==================== Food Truck Reviews CRUD ====================

router.get("/api/media/food-truck-reviews/:foodTruckId", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const foodTruckId = parseInt(req.params.foodTruckId);
    const reviews = await db
      .select()
      .from(mediaFoodTruckReviews)
      .where(eq(mediaFoodTruckReviews.foodTruckId, foodTruckId))
      .orderBy(desc(mediaFoodTruckReviews.reviewDate));
    res.json(reviews);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/api/media/food-truck-reviews", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const payload = {
      ...req.body,
      reviewDate: typeof req.body?.reviewDate === "string" ? req.body.reviewDate.slice(0, 10) : req.body?.reviewDate,
      reviewedBy: typeof req.body?.reviewedBy === "string" ? req.body.reviewedBy.trim() : req.body?.reviewedBy,
    };
    const normalized = foodTruckReviewPayloadSchema.parse(payload);
    const data = insertFoodTruckReviewSchema.parse(normalized);
    const [review] = await db.insert(mediaFoodTruckReviews).values(data).returning();
    res.json(review);
  } catch (error: any) {
    console.error("[Food Truck Reviews] Failed to create review:", error);
    res.status(400).json({ error: error.message });
  }
});

router.put("/api/media/food-truck-reviews/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const payload = {
      ...req.body,
      reviewDate: typeof req.body?.reviewDate === "string" ? req.body.reviewDate.slice(0, 10) : req.body?.reviewDate,
      reviewedBy: typeof req.body?.reviewedBy === "string" ? req.body.reviewedBy.trim() : req.body?.reviewedBy,
    };
    const normalized = foodTruckReviewPayloadSchema.partial().parse(payload);
    const data = insertFoodTruckReviewSchema.partial().parse(normalized);
    const [review] = await db
      .update(mediaFoodTruckReviews)
      .set(data)
      .where(eq(mediaFoodTruckReviews.id, id))
      .returning();
    if (!review) return res.status(404).json({ error: "Review not found" });
    res.json(review);
  } catch (error: any) {
    console.error("[Food Truck Reviews] Failed to update review:", error);
    res.status(400).json({ error: error.message });
  }
});

router.delete("/api/media/food-truck-reviews/:id", requireFoodTruckAccess, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(mediaFoodTruckReviews).where(eq(mediaFoodTruckReviews.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Public Endpoints ====================

router.post("/api/public/food-truck-submit", async (req: Request, res: Response) => {
  try {
    const data = insertFoodTruckSubmissionSchema.parse(req.body);

    if (!data.healthLicenseAcknowledged) {
      return res.status(400).json({ error: "You must acknowledge the Board of Health licensing requirement" });
    }
    if (!data.menuDescription || data.menuDescription.trim().length === 0) {
      return res.status(400).json({ error: "Menu description is required" });
    }

    const [submission] = await db.insert(mediaFoodTruckSubmissions).values({
      ...data,
      status: "pending",
    }).returning();

    res.json(submission);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

router.get("/api/public/food-truck-calendar", async (_req: Request, res: Response) => {
  try {
    const today = mediaEventVisibilityCutoffYmd();
    const events = await db
      .select({
        id: mediaFoodTruckEvents.id,
        title: mediaFoodTruckEvents.title,
        eventDate: mediaFoodTruckEvents.eventDate,
        startTime: mediaFoodTruckEvents.startTime,
        endTime: mediaFoodTruckEvents.endTime,
        location: mediaFoodTruckEvents.location,
        description: mediaFoodTruckEvents.description,
        imageUrl: mediaFoodTruckEvents.imageUrl,
        isFeatured: mediaFoodTruckEvents.isFeatured,
        foodTruckId: mediaFoodTruckEvents.foodTruckId,
        truckName: mediaFoodTrucks.name,
        cuisineType: mediaFoodTrucks.cuisineType,
        truckDescription: mediaFoodTrucks.description,
        truckImageUrl: mediaFoodTrucks.imageUrl,
        truckWebsiteUrl: mediaFoodTrucks.websiteUrl,
        permitExpiry: mediaFoodTrucks.permitExpiry,
      })
      .from(mediaFoodTruckEvents)
      .leftJoin(mediaFoodTrucks, eq(mediaFoodTruckEvents.foodTruckId, mediaFoodTrucks.id))
      .where(
        and(
          eq(mediaFoodTruckEvents.isActive, true),
          gte(mediaFoodTruckEvents.eventDate, today),
          isNotNull(mediaFoodTruckEvents.foodTruckId),
          isNotNull(mediaFoodTrucks.id),
          // Additional filter to ensure only food truck events with valid truck data
          ne(mediaFoodTruckEvents.title, "Opening Day"),
          ne(mediaFoodTruckEvents.title, "Opening Day Event")
        )
      )
      .orderBy(asc(mediaFoodTruckEvents.eventDate), asc(mediaFoodTruckEvents.startTime));

    // Debug: Log all events with detailed information to identify problematic ones
    console.log('All Calendar Events:', events.map(e => ({
      id: e.id,
      eventDate: e.eventDate,
      title: e.title,
      truckName: e.truckName,
      description: e.description ? e.description.substring(0, 100) + (e.description.length > 100 ? '...' : '') : '',
      hasDescription: !!e.description,
      foodTruckId: e.foodTruckId,
      truckId: e.truckName ? 'VALID' : 'NULL'
    })));

    res.json(events);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/api/public/food-truck-day-banners", async (_req: Request, res: Response) => {
  try {
    const today = mediaEventVisibilityCutoffYmd();
    const rows = await db
      .select({
        bannerDate: mediaFoodTruckDayBanners.bannerDate,
        label: mediaFoodTruckDayBanners.label,
      })
      .from(mediaFoodTruckDayBanners)
      .where(and(eq(mediaFoodTruckDayBanners.isActive, true), gte(mediaFoodTruckDayBanners.bannerDate, today)))
      .orderBy(asc(mediaFoodTruckDayBanners.bannerDate));
    res.json(rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Food Truck Permit File Upload ====================

// Test endpoint - simplified without Google Cloud Storage
router.post("/api/media/food-trucks/permit-upload-test", requireFoodTruckAccess, async (req: Request, res: Response) => {
  console.log('=== PERMIT UPLOAD TEST START ===');
  
  try {
    const multer = (await import("multer")).default;
    
    const upload = multer({ 
      storage: multer.memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
      fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf') {
          cb(null, true);
        } else {
          cb(new Error('Only PDF files are allowed'));
        }
      }
    });
    
    upload.single('file')(req, res, async (err) => {
      if (err) {
        console.error('Test upload error:', err);
        return res.status(400).json({ message: err.message || 'File upload error' });
      }

      if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
      }

      console.log('Test upload successful - file received:', {
        originalname: req.file.originalname,
        mimetype: req.file.mimetype,
        size: req.file.size,
        bufferLength: req.file.buffer?.length || 0
      });

      // Save the actual uploaded file to local storage
      const fs = await import('fs');
      const path = await import('path');
      
      // Create uploads directory if it doesn't exist
      const uploadsDir = path.join(process.cwd(), 'uploads', 'food-truck-permits');
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }
      
      // Save file with original name
      const filePath = path.join(uploadsDir, req.file.originalname);
      fs.writeFileSync(filePath, req.file.buffer);
      
      console.log('File saved to:', filePath);
      
      // Return URL for the saved file
      const fileUrl = `/api/media/food-trucks/permit-file/test-${req.file.originalname}`;
      
      res.json({ 
        url: fileUrl,
        filename: req.file.originalname,
        size: req.file.size,
        test: true
      });
    });
  } catch (error: any) {
    console.error('Test upload setup error:', error);
    res.status(500).json({ message: error.message || 'Test upload service unavailable' });
  }
});

router.post("/api/media/food-trucks/permit-upload", requireFoodTruckAccess, async (req: Request, res: Response) => {
  console.log('=== PERMIT UPLOAD START ===');
  console.log('Request headers:', Object.keys(req.headers));
  console.log('Content-Type:', req.headers['content-type']);
  
  try {
    const multer = (await import("multer")).default;
    console.log('Multer imported successfully');
    
    const upload = multer({ 
      storage: multer.memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
      fileFilter: (req, file, cb) => {
        console.log('File filter called:', file.mimetype, file.originalname);
        // Only accept PDF files
        if (file.mimetype === 'application/pdf') {
          cb(null, true);
        } else {
          cb(new Error('Only PDF files are allowed'));
        }
      }
    });

    console.log('Multer config created, starting upload...');
    
    upload.single('file')(req, res, async (err) => {
      console.log('Upload callback reached, err:', err);
      
      if (err) {
        console.error('Permit upload error:', err);
        return res.status(400).json({ message: err.message || 'File upload error' });
      }

      console.log('req.file:', req.file ? 'EXISTS' : 'NULL');
      
      if (!req.file) {
        console.error('No file in request');
        return res.status(400).json({ message: 'No file uploaded' });
      }

      console.log('File details:', {
        originalname: req.file.originalname,
        mimetype: req.file.mimetype,
        size: req.file.size,
        bufferLength: req.file.buffer?.length || 0
      });

      try {
        console.log('Starting Google Cloud Storage upload...');
        const { Storage } = await import("@google-cloud/storage");
        console.log('Google Cloud Storage imported');
        
        const storage = new Storage();
        console.log('Storage client created');
        
        const timestamp = Date.now();
        const filename = `food-truck-permits/${timestamp}-${req.file.originalname}`;
        console.log('Generated filename:', filename);
        
        // Get bucket from environment or use default
        const bucketName = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID || "nashoba-winery-storage";
        console.log('Using bucket:', bucketName);
        console.log('Environment DEFAULT_OBJECT_STORAGE_BUCKET_ID:', process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID);
        
        const bucket = storage.bucket(bucketName);
        console.log('Bucket object created');
        
        // Upload file to Google Cloud Storage
        const file = bucket.file(filename);
        console.log('File object created, starting save...');
        
        await file.save(req.file.buffer, {
          metadata: {
            contentType: req.file.mimetype,
          },
        });
        console.log('File saved to Google Cloud Storage');

        // Make file publicly readable
        await file.makePublic();
        console.log('File made public');

        // Return the public URL for the uploaded file
        const publicUrl = `/api/media/food-trucks/permit-file/${timestamp}-${req.file.originalname}`;
        console.log('Upload successful, returning URL:', publicUrl);
        
        res.json({ 
          url: publicUrl,
          filename: req.file.originalname,
          size: req.file.size
        });
      } catch (uploadError: any) {
        console.error('Object storage upload error:', uploadError);
        console.error('Error stack:', uploadError.stack);
        res.status(500).json({ message: 'Failed to upload file to storage: ' + uploadError.message });
      }
    });
  } catch (error: any) {
    console.error('Permit upload setup error:', error);
  }
});

// Test file serving endpoint - for test uploads (saves files to local storage)
router.get("/api/media/food-trucks/permit-file/test-:filename", async (req: Request, res: Response) => {
  try {
    const { filename } = req.params;
    console.log('=== TEST FILE SERVE START ===');
    console.log('Requested test filename:', filename);
    
    // For test uploads, try to serve the actual uploaded file from local storage
    const fs = await import('fs');
    const path = await import('path');
    
    // Create uploads directory if it doesn't exist
    const uploadsDir = path.join(process.cwd(), 'uploads', 'food-truck-permits');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    
    const filePath = path.join(uploadsDir, filename);
    
    if (fs.existsSync(filePath)) {
      // Serve the actual uploaded file
      const fileBuffer = fs.readFileSync(filePath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.send(fileBuffer);
      console.log('Actual uploaded file served successfully');
    } else {
      // Fallback to test PDF if file not found
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      
      const testPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<\n/Type /Catalog\n/Pages 2 0 R\n>>\nendobj\n2 0 obj\n<<\n/Type /Pages\n/Kids [3 0 R]\n/Count 1\n>>\nendobj\n3 0 obj\n<<\n/Type /Page\n/Parent 2 0 R\n/MediaBox [0 0 612 792]\n/Contents 4 0 R\n>>\nendobj\n4 0 obj\n<<\n/Length 44\n>>\nstream\nBT\n/F1 12 Tf\n72 720 Td\n(Test Permit PDF) Tj\nET\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f\n0000000009 00000 n\n0000000054 00000 n\n0000000110 00000 n\n0000000203 00000 n\ntrailer\n<<\n/Size 5\n/Root 1 0 R\n>>\nstartxref\n299\n%%EOF');
      
      res.send(testPdf);
      console.log('Test PDF served (file not found)');
    }
  } catch (error: any) {
    console.error('Error serving test permit file:', error);
    res.status(500).json({ message: 'Failed to serve test permit file' });
  }
});

// Serve uploaded permit files
router.get("/api/media/food-trucks/permit-file/:filename", async (req: Request, res: Response) => {
  try {
    const { filename } = req.params;
    console.log('=== FILE SERVE START ===');
    console.log('Requested filename:', filename);
    
    const { Storage } = await import("@google-cloud/storage");
    const storage = new Storage();
    
    // Get bucket from environment or use default
    const bucketName = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID || "nashoba-winery-storage";
    console.log('Using bucket:', bucketName);
    
    const bucket = storage.bucket(bucketName);
    
    // Construct the full filename with path
    const fullFilename = `food-truck-permits/${filename}`;
    console.log('Looking for file:', fullFilename);
    
    const file = bucket.file(fullFilename);
    
    // Check if file exists
    const [exists] = await file.exists();
    console.log('File exists:', exists);
    
    if (!exists) {
      console.log('File not found, returning 404');
      return res.status(404).json({ message: 'Permit file not found' });
    }
    
    // Get file metadata
    const [metadata] = await file.getMetadata();
    console.log('File metadata:', metadata.contentType, metadata.size);
    
    // Set appropriate headers
    res.setHeader('Content-Type', metadata.contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${metadata.name || filename}"`);
    
    // Stream the file to response
    console.log('Starting file stream...');
    await file.createReadStream().pipe(res);
    console.log('File stream completed');
  } catch (error: any) {
    console.error('Error serving permit file:', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({ message: 'Failed to serve permit file' });
  }
});

export default router;
