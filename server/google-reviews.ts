import crypto from "crypto";
import axios from "axios";
import { Router, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { sendEmail } from "./email";
import { requirePlatformRole } from "./platformAuth";
import { storage } from "./storage";
import {
  socialChannels,
  socialReviewResponses,
  socialReviews,
  type SocialChannel,
  type SocialReview,
  type SocialReviewResponse,
} from "@shared/schema";
import {
  RESPONSE_BEGIN,
  RESPONSE_END,
  extractReviewReply,
  reviewIdFromSubject,
  reviewSubject,
} from "./google-review-mail";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ACCOUNT_API = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts";
const LOCATION_API = "https://mybusinessbusinessinformation.googleapis.com/v1";
const REVIEW_API = "https://mybusiness.googleapis.com/v4";
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const NOTICE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const TOKEN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const MAIL_KEYS = ["notifiedAt", "replyToken", "replyTokenExpiresAt", "aiDraft", "processedReplyMessageIds"] as const;

const pendingStates = new Map<string, number>();
const isAdmin = requirePlatformRole(["super_admin"]);
const router = Router();

type GoogleAccount = { name?: string; accountName?: string };
type GoogleLocation = { name?: string; title?: string; metadata?: { mapsUri?: string; placeId?: string } };
type GoogleReview = {
  name?: string;
  reviewer?: { displayName?: string; profilePhotoUrl?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
};
type MailState = {
  notifiedAt?: string;
  replyToken?: string;
  replyTokenExpiresAt?: string;
  aiDraft?: string;
  processedReplyMessageIds?: string[];
  googleAccountName?: string;
  googleLocationName?: string;
  locationTitle?: string;
  mapsUri?: string;
  placeId?: string;
};

export class ReviewReplyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function asRecord(value: unknown): MailState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as MailState;
}

function preservedMail(payload: unknown): MailState {
  const source = asRecord(payload);
  const kept: MailState = {};
  for (const key of MAIL_KEYS) {
    if (source[key] !== undefined) kept[key] = source[key] as never;
  }
  return kept;
}

function credentials() {
  const clientId = process.env.GOOGLE_BUSINESS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_BUSINESS_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function replyAddress(): string {
  return process.env.REVIEW_REPLY_EMAIL || "support@nashobawinery.com";
}

export function reviewRecipients(): string[] {
  const configured = (process.env.REVIEW_NOTIFY_EMAIL || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const recipients = ["jp@nashobawinery.com"];
  for (const email of configured) {
    if (!recipients.includes(email)) recipients.push(email);
  }
  return recipients;
}

function responderName(email: string): string {
  return email.trim().toLowerCase() === "jp@nashobawinery.com" ? "JP" : (email.split("@")[0] || "Staff");
}

function appBaseUrl(): string {
  if (process.env.NODE_ENV === "production") return "https://nashobawinery.org";
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  return "http://localhost:5000";
}

function getRedirectUri(req?: Request): string {
  if (process.env.GOOGLE_BUSINESS_REDIRECT_URI) return process.env.GOOGLE_BUSINESS_REDIRECT_URI;
  if (req) {
    const host = req.get("host");
    const protocol = req.get("x-forwarded-proto") || req.protocol || "https";
    if (host) return `${protocol}://${host}/api/admin/social/google/callback`;
  }
  if (process.env.NODE_ENV === "production") {
    return "https://nashobawinery.org/api/admin/social/google/callback";
  }
  return "http://localhost:5000/api/admin/social/google/callback";
}

function googleErrorMessage(error: any): string {
  const status = error?.response?.status;
  const apiMessage = error?.response?.data?.error?.message
    || error?.response?.data?.error_description
    || error?.message
    || "Google request failed";
  const message = status === 403
    ? `Google refused this request. Approve the Business Profile API for this Cloud project and use an owner or manager of the verified location. ${apiMessage}`
    : String(apiMessage);
  return message.slice(0, 500);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sentimentFor(rating: number | null): string | null {
  if (rating == null) return null;
  if (rating >= 4) return "positive";
  if (rating <= 2) return "negative";
  return "neutral";
}

function isRecent(value?: string | Date | null): boolean {
  if (!value) return false;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return !Number.isNaN(time) && Date.now() - time <= NOTICE_WINDOW_MS;
}

function fallbackDraft(): string {
  return "Thank you for taking the time to share your experience at Nashoba Valley Winery. We hope to see you again soon.\n\nThe Nashoba Team";
}

function presentChannel(channel: SocialChannel) {
  const settings = asRecord(channel.settings);
  return {
    id: channel.id,
    platform: channel.platform,
    accountName: channel.accountName,
    authStatus: channel.authStatus,
    isActive: channel.isActive,
    lastSyncAt: channel.lastSyncAt,
    syncError: channel.syncError,
    connected: Boolean(channel.refreshToken),
    locationTitle: settings.locationTitle || channel.accountName,
  };
}

function tokensMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function googleGet<T>(token: string, url: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const response = await axios.get<T>(url, {
    headers: { Authorization: `Bearer ${token}` },
    params,
    timeout: 20000,
  });
  return response.data;
}

async function listAccounts(token: string): Promise<GoogleAccount[]> {
  const accounts: GoogleAccount[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const data = await googleGet<{ accounts?: GoogleAccount[]; nextPageToken?: string }>(token, ACCOUNT_API, {
      pageSize: 20,
      pageToken,
    });
    accounts.push(...(data.accounts || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return accounts.filter((account) => account.name);
}

async function listLocations(token: string, accountName: string): Promise<GoogleLocation[]> {
  const locations: GoogleLocation[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const data = await googleGet<{ locations?: GoogleLocation[]; nextPageToken?: string }>(
      token,
      `${LOCATION_API}/${accountName}/locations`,
      { readMask: "name,title,metadata", pageSize: 100, pageToken },
    );
    locations.push(...(data.locations || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return locations.filter((location) => location.name);
}

async function listReviews(token: string, parent: string): Promise<GoogleReview[]> {
  const reviews: GoogleReview[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const data = await googleGet<{ reviews?: GoogleReview[]; nextPageToken?: string }>(
      token,
      `${REVIEW_API}/${parent}/reviews`,
      { pageSize: 50, pageToken },
    );
    reviews.push(...(data.reviews || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return reviews.filter((review) => review.name);
}

function locationParent(accountName: string, locationName: string): { account: string; location: string; parent: string } {
  const accountId = accountName.split("/").filter(Boolean).pop() || accountName;
  const locationId = locationName.split("/").filter(Boolean).pop() || locationName;
  const account = `accounts/${accountId}`;
  const location = `locations/${locationId}`;
  return { account, location, parent: `${account}/${location}` };
}

async function getAccessToken(channel: SocialChannel): Promise<string> {
  const creds = credentials();
  if (!creds) {
    throw new ReviewReplyError("Google reviews are not configured yet. Add the Business Profile client id and secret.", 503);
  }
  if (!channel.refreshToken) {
    throw new ReviewReplyError("Connect the Google Business Profile before posting a reply.", 409);
  }
  const expires = channel.tokenExpiresAt ? new Date(channel.tokenExpiresAt).getTime() : 0;
  if (channel.accessToken && expires - Date.now() > 60_000) return channel.accessToken;

  try {
    const response = await axios.post(TOKEN_URL, new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: channel.refreshToken,
      grant_type: "refresh_token",
    }), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 20000,
    });
    const accessToken = response.data.access_token as string;
    const tokenExpiresAt = new Date(Date.now() + (response.data.expires_in || 3600) * 1000);
    const refreshToken = (response.data.refresh_token as string | undefined) || channel.refreshToken;
    await db.update(socialChannels).set({
      accessToken,
      refreshToken,
      tokenExpiresAt,
      authStatus: "connected",
      updatedAt: new Date(),
    }).where(and(
      eq(socialChannels.platform, "google"),
      eq(socialChannels.externalAccountId, channel.externalAccountId || channel.id),
    ));
    if (!channel.externalAccountId) {
      await db.update(socialChannels).set({
        accessToken,
        refreshToken,
        tokenExpiresAt,
        authStatus: "connected",
        updatedAt: new Date(),
      }).where(eq(socialChannels.id, channel.id));
    }
    return accessToken;
  } catch (error) {
    const message = googleErrorMessage(error);
    await db.update(socialChannels).set({
      authStatus: "expired",
      syncError: message,
      updatedAt: new Date(),
    }).where(eq(socialChannels.id, channel.id));
    throw new ReviewReplyError("Google needs to be connected again from Social Reviews.", 409);
  }
}

async function upsertLocation(input: {
  accountName: string;
  accountTitle: string;
  location: GoogleLocation;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: Date;
}): Promise<SocialChannel> {
  const names = locationParent(input.accountName, input.location.name || "");
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  const existing = channels.find((channel) => {
    const settings = asRecord(channel.settings);
    return settings.googleAccountName === names.account && settings.googleLocationName === names.location;
  });
  const settings = {
    googleAccountName: names.account,
    googleLocationName: names.location,
    locationTitle: input.location.title || input.accountTitle,
    mapsUri: input.location.metadata?.mapsUri,
    placeId: input.location.metadata?.placeId,
  };
  const values = {
    platform: "google",
    accountName: input.location.title || input.accountTitle || "Google Business Profile",
    externalAccountId: names.account,
    authStatus: "connected",
    accessToken: input.accessToken,
    refreshToken: input.refreshToken,
    tokenExpiresAt: input.tokenExpiresAt,
    settings,
    syncError: null,
    isActive: true,
    updatedAt: new Date(),
  };
  if (existing) {
    const [updated] = await db.update(socialChannels).set(values).where(eq(socialChannels.id, existing.id)).returning();
    return updated;
  }
  const [created] = await db.insert(socialChannels).values(values).returning();
  return created;
}

async function rememberAccount(input: {
  account: GoogleAccount;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: Date;
  syncError: string;
}): Promise<void> {
  if (!input.account.name) return;
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  const existing = channels.find((channel) => channel.externalAccountId === input.account.name && !asRecord(channel.settings).googleLocationName);
  const values = {
    platform: "google",
    accountName: input.account.accountName || "Google Business Profile",
    externalAccountId: input.account.name,
    authStatus: "error",
    accessToken: input.accessToken,
    refreshToken: input.refreshToken,
    tokenExpiresAt: input.tokenExpiresAt,
    settings: { googleAccountName: input.account.name },
    syncError: input.syncError,
    isActive: true,
    updatedAt: new Date(),
  };
  if (existing) {
    await db.update(socialChannels).set(values).where(eq(socialChannels.id, existing.id));
  } else {
    await db.insert(socialChannels).values(values);
  }
}

export async function generateReviewDraft(review: Pick<SocialReview, "platform" | "rating" | "authorName" | "content">, guidance?: string): Promise<string> {
  const cannedResponses = await storage.getSupportCannedResponses();
  const webSources = await storage.getSupportWebSources();
  const articles = await storage.getSupportArticles({ status: "published" });
  const knowledgeContext = [
    ...cannedResponses.filter((item) => item.isActive).map((item) => `Q: ${item.questionPatterns?.join(" / ")}\nA: ${item.answer}`),
    ...webSources.filter((item) => item.isActive).map((item) => `Source: ${item.title}\n${item.content || item.summary || ""}`),
    ...articles.slice(0, 10).map((item) => `Article: ${item.title}\n${item.content}`),
  ].join("\n\n");
  const sentiment = sentimentFor(review.rating) || "neutral";
  const systemPrompt = `You are a friendly customer service representative for Nashoba Valley Winery.
Generate a professional, warm response to a ${sentiment} customer review.

Guidelines:
- Start with "Thank you for reaching out!" or a similar warm greeting
- Be genuine and personable
- Address specific points mentioned in the review
- For positive reviews: express gratitude and invite them back
- For negative reviews: apologize sincerely, offer to make it right, provide contact info
- Keep the response concise (2-4 sentences)
- Sign off as "The Nashoba Team"

Knowledge base for reference:
${knowledgeContext.slice(0, 4000)}`;
  const userMessage = `
Platform: ${review.platform}
Rating: ${review.rating ? `${review.rating}/5 stars` : "N/A"}
Reviewer: ${review.authorName || "Anonymous"}
Review: ${review.content || "No content"}
${guidance ? `\nAGENT GUIDANCE: ${guidance}\nPlease craft the response according to this guidance.\n` : ""}
Generate a professional response:`;
  const openai = (await import("openai")).default;
  const client = new openai();
  const completion = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    temperature: 0.7,
    max_tokens: 300,
  });
  const draft = completion.choices[0]?.message?.content?.trim();
  if (!draft) throw new Error("The draft came back empty");
  return draft.replaceAll(RESPONSE_BEGIN, "").replaceAll(RESPONSE_END, "").trim();
}

async function hasConnectedGoogle(): Promise<boolean> {
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  return channels.some((channel) => channel.isActive && channel.refreshToken && asRecord(channel.settings).googleLocationName);
}

function replyLink(reviewId: string, token: string): string {
  return `${appBaseUrl()}/reviews/reply/${reviewId}?token=${encodeURIComponent(token)}`;
}

async function sendReviewMail(to: string, subject: string, text: string, html: string): Promise<void> {
  await sendEmail(to, subject, html, text, { replyTo: replyAddress() });
}

export async function notifyNewReview(reviewId: string, options?: { force?: boolean }): Promise<boolean> {
  const [review] = await db.select().from(socialReviews).where(eq(socialReviews.id, reviewId));
  if (!review || review.platform !== "google") return false;
  const state = asRecord(review.rawPayload);
  if (!options?.force) {
    if (state.notifiedAt) return false;
    if (review.status === "responded" || review.status === "archived" || review.status === "flagged") return false;
    if (!isRecent(review.reviewCreatedAt || review.createdAt)) return false;
    if (review.source === "email" && await hasConnectedGoogle()) return false;
  }

  let draft = fallbackDraft();
  try {
    draft = await generateReviewDraft(review);
  } catch (error) {
    console.error("[Google Reviews] Draft failed, using a short thank-you:", error instanceof Error ? error.message : error);
  }
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + TOKEN_WINDOW_MS).toISOString();
  const link = replyLink(review.id, token);
  const [channel] = review.channelId
    ? await db.select().from(socialChannels).where(eq(socialChannels.id, review.channelId))
    : [];
  const location = channel?.accountName || "Nashoba Valley Winery";
  const author = review.authorName || "A guest";
  const postedAt = new Date(review.reviewCreatedAt || review.createdAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const subject = reviewSubject(author, review.rating, review.id);
  const text = [
    `A new Google review is ready for ${location}.`,
    "",
    `${author} · ${review.rating ? `${review.rating} of 5 stars` : "No star rating"} · ${postedAt}`,
    "",
    review.content || "(No written review)",
    "",
    "Reply to this email to post on Google and save the reply in the app.",
    "Edit only the text between the lines, then send. Text outside the lines is not posted.",
    "You can also edit and post in the browser:",
    link,
    "",
    RESPONSE_BEGIN,
    draft,
    RESPONSE_END,
    "",
    "Nashoba Valley Winery",
  ].join("\n");
  const html = `
    <div style="font-family: Georgia, serif; color: #1f2937; line-height: 1.5;">
      <p>A new Google review is ready for ${escapeHtml(location)}.</p>
      <p><strong>${escapeHtml(author)}</strong> · ${review.rating ? `${review.rating} of 5 stars` : "No star rating"} · ${escapeHtml(postedAt)}</p>
      <blockquote style="border-left: 3px solid #7f1d1d; margin: 16px 0; padding-left: 12px;">${escapeHtml(review.content || "(No written review)")}</blockquote>
      <p>Reply to this email to post on Google and save the reply in the app. Edit only the text between the lines, then send. Text outside the lines is not posted.</p>
      <p><a href="${link}">Edit and post in the browser</a></p>
      <pre style="white-space: pre-wrap; font-family: Georgia, serif;">${RESPONSE_BEGIN}
${escapeHtml(draft)}
${RESPONSE_END}</pre>
    </div>
  `;

  let sent = false;
  for (const recipient of reviewRecipients()) {
    try {
      await sendReviewMail(recipient, subject, text, html);
      sent = true;
      console.log(`[Google Reviews] Notification sent to ${recipient} for ${review.id}`);
    } catch (error) {
      console.error(`[Google Reviews] Could not email ${recipient}:`, error instanceof Error ? error.message : error);
    }
  }
  if (!sent) return false;

  await db.update(socialReviews).set({
    rawPayload: {
      ...asRecord(review.rawPayload),
      notifiedAt: new Date().toISOString(),
      replyToken: token,
      replyTokenExpiresAt: expires,
      aiDraft: draft,
    },
    updatedAt: new Date(),
  }).where(eq(socialReviews.id, review.id));
  return true;
}

async function saveResponse(input: {
  reviewId: string;
  content: string;
  status: "sent" | "pending" | "failed";
  responderName: string;
  responderUserId?: string;
  errorMessage?: string;
}): Promise<SocialReviewResponse> {
  const [saved] = await db.insert(socialReviewResponses).values({
    reviewId: input.reviewId,
    responderUserId: input.responderUserId,
    responderName: input.responderName,
    content: input.content,
    status: input.status,
    sentAt: input.status === "sent" ? new Date() : null,
    errorMessage: input.errorMessage,
    isAiGenerated: false,
  }).returning();
  return saved;
}

async function resolveGoogleTarget(review: SocialReview): Promise<SocialReview> {
  if (review.externalReviewId && review.channelId && review.source === "api") return review;
  const author = (review.authorName || "").trim().toLowerCase();
  if (!author || author === "anonymous" || author === "anonymous reviewer") return review;
  const rows = await db.select().from(socialReviews).where(and(
    eq(socialReviews.platform, "google"),
    eq(socialReviews.source, "api"),
  ));
  return rows.find((row) =>
    row.externalReviewId
    && row.channelId
    && row.rating === review.rating
    && (row.authorName || "").trim().toLowerCase() === author
  ) || review;
}

export async function postGoogleReviewReply(reviewId: string, content: string, responder: { name: string; userId?: string }): Promise<{
  posted: boolean;
  httpStatus: number;
  message: string;
  review: SocialReview;
  response: SocialReviewResponse;
}> {
  const reply = content.trim();
  if (!reply) throw new ReviewReplyError("Write a response before posting to Google.", 400);
  if (reply.length > 4000) throw new ReviewReplyError("Google replies must be 4,000 characters or fewer.", 400);

  const [review] = await db.select().from(socialReviews).where(eq(socialReviews.id, reviewId));
  if (!review) throw new ReviewReplyError("Review not found.", 404);
  if (review.platform !== "google") {
    throw new ReviewReplyError("Only Google reviews can be posted from here. Copy the reply for the other sites.", 400);
  }

  const target = await resolveGoogleTarget(review);
  const [channel] = target.channelId
    ? await db.select().from(socialChannels).where(eq(socialChannels.id, target.channelId))
    : [];

  const mark = async (responded: boolean) => {
    const patch = responded
      ? { status: "responded", requiresResponse: false, updatedAt: new Date() }
      : { updatedAt: new Date() };
    const [updated] = await db.update(socialReviews).set(patch).where(eq(socialReviews.id, review.id)).returning();
    if (target.id !== review.id) {
      await db.update(socialReviews).set(patch).where(eq(socialReviews.id, target.id));
    }
    return updated;
  };

  if (!target.externalReviewId || !channel?.refreshToken) {
    const response = await saveResponse({
      reviewId: review.id,
      content: reply,
      status: "pending",
      responderName: responder.name,
      responderUserId: responder.userId,
      errorMessage: "Google is not connected, so this reply was saved but not posted.",
    });
    const updated = await mark(false);
    return {
      posted: false,
      httpStatus: 409,
      message: "Saved in the app. Google is not connected yet, so this reply was not posted.",
      review: updated,
      response,
    };
  }

  try {
    const token = await getAccessToken(channel);
    await axios.put(
      `${REVIEW_API}/${target.externalReviewId}/reply`,
      { comment: reply },
      { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, timeout: 20000 },
    );
  } catch (error) {
    if (error instanceof ReviewReplyError) throw error;
    const message = googleErrorMessage(error);
    const response = await saveResponse({
      reviewId: review.id,
      content: reply,
      status: "failed",
      responderName: responder.name,
      responderUserId: responder.userId,
      errorMessage: message,
    });
    const updated = await mark(false);
    return {
      posted: false,
      httpStatus: 502,
      message: `Saved in the app, but Google did not accept it. ${message}`,
      review: updated,
      response,
    };
  }

  const response = await saveResponse({
    reviewId: review.id,
    content: reply,
    status: "sent",
    responderName: responder.name,
    responderUserId: responder.userId,
  });
  if (target.id !== review.id) {
    await saveResponse({
      reviewId: target.id,
      content: reply,
      status: "sent",
      responderName: responder.name,
      responderUserId: responder.userId,
    });
  }
  const updated = await mark(true);
  return {
    posted: true,
    httpStatus: 200,
    message: "Posted on Google and saved in the app.",
    review: updated,
    response,
  };
}

async function rememberReplyMessage(review: SocialReview, messageId?: string): Promise<void> {
  if (!messageId) return;
  const state = asRecord(review.rawPayload);
  const prior = Array.isArray(state.processedReplyMessageIds) ? state.processedReplyMessageIds : [];
  await db.update(socialReviews).set({
    rawPayload: { ...asRecord(review.rawPayload), processedReplyMessageIds: [...prior, messageId].slice(-20) },
    updatedAt: new Date(),
  }).where(eq(socialReviews.id, review.id));
}

export async function handleInboundReviewReply(input: {
  fromEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  messageId?: string;
}): Promise<{ handled: boolean; message: string; reviewId?: string }> {
  const reviewId = reviewIdFromSubject(input.subject);
  if (!reviewId) return { handled: false, message: "" };

  const [review] = await db.select().from(socialReviews).where(eq(socialReviews.id, reviewId));
  if (!review) return { handled: true, message: "Review reply ignored because the review was not found.", reviewId };

  const sender = input.fromEmail.trim().toLowerCase();
  if (!reviewRecipients().includes(sender)) {
    console.log(`[Google Reviews] Ignored reply from ${sender}`);
    return { handled: true, message: "Review reply ignored because the sender is not allowed to post.", reviewId };
  }

  const state = asRecord(review.rawPayload);
  const seen = Array.isArray(state.processedReplyMessageIds) ? state.processedReplyMessageIds : [];
  if (input.messageId && seen.includes(input.messageId)) {
    return { handled: true, message: "Duplicate review reply skipped.", reviewId };
  }

  const reply = extractReviewReply(input.textBody || "", input.htmlBody || "");
  if (!reply) {
    await sendReviewMail(
      sender,
      reviewSubject(review.authorName || "a guest", review.rating, review.id),
      `No reply text was found. Edit the text between the lines and send again.\n\n${RESPONSE_BEGIN}\n${state.aiDraft || fallbackDraft()}\n${RESPONSE_END}`,
      `<p>No reply text was found. Edit the text between the lines and send again.</p><pre>${RESPONSE_BEGIN}\n${escapeHtml(state.aiDraft || fallbackDraft())}\n${RESPONSE_END}</pre>`,
    );
    return { handled: true, message: "Review reply had no response text.", reviewId };
  }

  let result;
  try {
    result = await postGoogleReviewReply(review.id, reply, { name: responderName(sender) });
  } catch (error) {
    if (!(error instanceof ReviewReplyError) || error.status >= 500) throw error;
    await rememberReplyMessage(review, input.messageId);
    return { handled: true, message: error.message, reviewId: review.id };
  }

  await rememberReplyMessage(review, input.messageId);
  const author = review.authorName || "the guest";
  if (result.posted) {
    await sendEmail(
      sender,
      `Posted on Google: ${author}`,
      `<p>The reply was posted on Google and saved in the app.</p><blockquote>${escapeHtml(reply)}</blockquote><p>You don't need to reply to this email.</p>`,
      `The reply was posted on Google and saved in the app.\n\n${reply}\n\nYou don't need to reply to this email.`,
    ).catch((error) => console.error("[Google Reviews] Confirmation email failed:", error instanceof Error ? error.message : error));
  } else {
    const link = state.replyToken ? replyLink(review.id, state.replyToken) : `${appBaseUrl()}/admin/support/social-reviews`;
    await sendReviewMail(
      sender,
      `Not posted on Google: ${author} [review:${review.id}]`,
      `${result.message}\n\nEdit the text between the lines and reply again, or use ${link}\n\n${RESPONSE_BEGIN}\n${reply}\n${RESPONSE_END}`,
      `<p>${escapeHtml(result.message)}</p><p><a href="${link}">Edit and post in the browser</a></p><pre>${RESPONSE_BEGIN}\n${escapeHtml(reply)}\n${RESPONSE_END}</pre>`,
    ).catch((error) => console.error("[Google Reviews] Failure email failed:", error instanceof Error ? error.message : error));
  }
  return { handled: true, message: result.message, reviewId: review.id };
}

async function upsertGoogleReview(channelId: string, review: GoogleReview): Promise<{ id: string; notify: boolean; created: boolean }> {
  const rating = review.starRating ? STARS[review.starRating] ?? null : null;
  const hasReply = Boolean(review.reviewReply?.comment);
  const [existing] = await db.select().from(socialReviews).where(and(
    eq(socialReviews.platform, "google"),
    eq(socialReviews.externalReviewId, review.name || ""),
  ));
  const keepStatus = existing?.status === "flagged" || existing?.status === "archived";
  const fields = {
    channelId,
    platform: "google",
    source: "api" as const,
    externalReviewId: review.name,
    authorName: review.reviewer?.isAnonymous ? "Anonymous" : (review.reviewer?.displayName || "Google reviewer"),
    authorAvatarUrl: review.reviewer?.profilePhotoUrl || null,
    rating,
    content: review.comment || "",
    reviewCreatedAt: review.createTime ? new Date(review.createTime) : new Date(),
    sentiment: sentimentFor(rating),
    rawPayload: { ...review, ...preservedMail(existing?.rawPayload) },
    updatedAt: new Date(),
  };
  let saved: SocialReview;
  if (existing) {
    const [updated] = await db.update(socialReviews).set({
      ...fields,
      status: keepStatus ? existing.status : hasReply ? "responded" : existing.status,
      requiresResponse: keepStatus ? existing.requiresResponse : hasReply ? false : existing.requiresResponse,
    }).where(eq(socialReviews.id, existing.id)).returning();
    saved = updated;
  } else {
    const [created] = await db.insert(socialReviews).values({
      ...fields,
      status: hasReply ? "responded" : "new",
      requiresResponse: !hasReply,
    }).returning();
    saved = created;
  }

  if (hasReply && review.reviewReply?.comment) {
    const responses = await db.select().from(socialReviewResponses).where(eq(socialReviewResponses.reviewId, saved.id));
    const already = responses.some((item) => item.status === "sent" && item.content === review.reviewReply?.comment);
    if (!already) {
      await saveResponse({
        reviewId: saved.id,
        content: review.reviewReply.comment,
        status: "sent",
        responderName: "Google Business Profile",
      });
    }
  }

  const mail = asRecord(saved.rawPayload);
  const notify = !hasReply
    && !mail.notifiedAt
    && !keepStatus
    && saved.status !== "responded"
    && isRecent(review.createTime);
  return { id: saved.id, notify, created: !existing };
}

async function syncChannel(channel: SocialChannel): Promise<{ imported: number; updated: number; notified: number }> {
  const settings = asRecord(channel.settings);
  if (!settings.googleAccountName || !settings.googleLocationName) {
    throw new ReviewReplyError("This Google connection has no location yet. Reconnect Google, or approve API access and sync again.", 409);
  }
  const token = await getAccessToken(channel);
  const parent = locationParent(settings.googleAccountName, settings.googleLocationName).parent;
  const reviews = await listReviews(token, parent);
  const notifyIds: string[] = [];
  let imported = 0;
  let updated = 0;
  for (const review of reviews) {
    const result = await upsertGoogleReview(channel.id, review);
    if (result.created) imported += 1;
    else updated += 1;
    if (result.notify) notifyIds.push(result.id);
  }
  await db.update(socialChannels).set({
    lastSyncAt: new Date(),
    syncError: null,
    authStatus: "connected",
    updatedAt: new Date(),
  }).where(eq(socialChannels.id, channel.id));

  let notified = 0;
  for (const reviewId of notifyIds.slice(0, 25)) {
    try {
      if (await notifyNewReview(reviewId)) notified += 1;
    } catch (error) {
      console.error("[Google Reviews] Notification failed:", error instanceof Error ? error.message : error);
    }
  }
  return { imported, updated, notified };
}

export async function syncConnectedGoogleReviews(): Promise<void> {
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  for (const channel of channels) {
    if (!channel.refreshToken || !channel.isActive || !asRecord(channel.settings).googleLocationName) continue;
    try {
      await syncChannel(channel);
    } catch (error) {
      console.error("[Google Reviews] Sync failed:", error instanceof Error ? error.message : error);
    }
  }
}

function finishOAuth(res: Response, result: "connected" | "error", reason?: string) {
  const reasonQuery = reason ? `&reason=${encodeURIComponent(reason.slice(0, 180))}` : "";
  res.redirect(`/admin/support/social-reviews?google=${result}${reasonQuery}`);
}

router.get("/api/admin/social/google/status", isAdmin, async (req, res) => {
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  res.json({
    configured: Boolean(credentials()),
    redirectUri: getRedirectUri(req),
    notifyEmail: reviewRecipients(),
    connected: channels.some((channel) => channel.isActive && channel.refreshToken && asRecord(channel.settings).googleLocationName),
    channels: channels.map(presentChannel),
  });
});

router.get("/api/admin/social/google/connect", isAdmin, (req, res) => {
  const creds = credentials();
  if (!creds) {
    return res.status(503).json({
      message: "Google reviews are not configured yet. Add GOOGLE_BUSINESS_CLIENT_ID and GOOGLE_BUSINESS_CLIENT_SECRET.",
    });
  }
  const state = crypto.randomBytes(16).toString("hex");
  pendingStates.set(state, Date.now() + 15 * 60 * 1000);
  const redirectUri = getRedirectUri(req);
  const authUrl = new URL(AUTH_URL);
  authUrl.searchParams.set("client_id", creds.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", SCOPE);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);
  res.json({ authUrl: authUrl.toString(), redirectUri });
});

router.get("/api/admin/social/google/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const expires = pendingStates.get(state);
  pendingStates.delete(state);
  if (!code || !expires || expires < Date.now()) {
    return finishOAuth(res, "error", "The Google connection expired. Start it again from Social Reviews.");
  }
  const creds = credentials();
  if (!creds) return finishOAuth(res, "error", "Google client id and secret are missing.");

  try {
    const redirectUri = getRedirectUri(req);
    const tokenResponse = await axios.post(TOKEN_URL, new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 20000,
    });
    const accessToken = tokenResponse.data.access_token as string;
    const refreshToken = tokenResponse.data.refresh_token as string | undefined;
    if (!refreshToken) {
      return finishOAuth(res, "error", "Google did not return a refresh token. Remove Nashoba's access in the Google account and connect again.");
    }
    const tokenExpiresAt = new Date(Date.now() + (tokenResponse.data.expires_in || 3600) * 1000);
    const accounts = await listAccounts(accessToken);
    let saved = 0;
    let lastError = "";
    for (const account of accounts) {
      if (!account.name) continue;
      try {
        const locations = await listLocations(accessToken, account.name);
        if (locations.length === 0) {
          lastError = `No locations were returned for ${account.accountName || account.name}.`;
          await rememberAccount({ account, accessToken, refreshToken, tokenExpiresAt, syncError: lastError });
          continue;
        }
        for (const location of locations) {
          await upsertLocation({
            accountName: account.name,
            accountTitle: account.accountName || "Google Business Profile",
            location,
            accessToken,
            refreshToken,
            tokenExpiresAt,
          });
          saved += 1;
        }
      } catch (error) {
        lastError = googleErrorMessage(error);
        await rememberAccount({ account, accessToken, refreshToken, tokenExpiresAt, syncError: lastError });
      }
    }
    if (saved === 0) {
      return finishOAuth(res, "error", lastError || "Google did not return a Business Profile location.");
    }
    finishOAuth(res, "connected");
  } catch (error) {
    console.error("[Google Reviews] OAuth callback failed:", googleErrorMessage(error));
    finishOAuth(res, "error", googleErrorMessage(error));
  }
});

router.post("/api/admin/social/google/sync", isAdmin, async (req, res) => {
  try {
    const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
    const requested = typeof req.body?.channelId === "string" ? req.body.channelId : "";
    const targets = channels.filter((channel) => channel.refreshToken && channel.isActive && (!requested || channel.id === requested));
    if (targets.length === 0) {
      return res.status(400).json({ message: "Connect a Google Business Profile before syncing." });
    }
    const results = [];
    for (const channel of targets) {
      try {
        results.push({ channelId: channel.id, accountName: channel.accountName, ...(await syncChannel(channel)) });
      } catch (error) {
        const message = error instanceof ReviewReplyError ? error.message : googleErrorMessage(error);
        await db.update(socialChannels).set({
          syncError: message,
          authStatus: /connect again|expired|invalid_grant/i.test(message) ? "expired" : "error",
          updatedAt: new Date(),
        }).where(eq(socialChannels.id, channel.id));
        results.push({ channelId: channel.id, accountName: channel.accountName, error: message });
      }
    }
    const failed = results.filter((result) => "error" in result && result.error);
    if (failed.length === results.length) {
      return res.status(502).json({ message: failed[0].error, results });
    }
    res.json({ results });
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : "Google sync failed" });
  }
});

router.post("/api/admin/social/google/disconnect", isAdmin, async (_req, res) => {
  const channels = await db.select().from(socialChannels).where(eq(socialChannels.platform, "google"));
  const revoked = new Set<string>();
  for (const channel of channels) {
    if (!channel.refreshToken || revoked.has(channel.refreshToken)) continue;
    revoked.add(channel.refreshToken);
    try {
      await axios.post("https://oauth2.googleapis.com/revoke", new URLSearchParams({ token: channel.refreshToken }), {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 20000,
      });
    } catch (error) {
      console.warn("[Google Reviews] Token revoke failed:", googleErrorMessage(error));
    }
  }
  if (channels.length > 0) {
    await db.update(socialChannels).set({
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
      authStatus: "pending",
      isActive: false,
      updatedAt: new Date(),
    }).where(eq(socialChannels.platform, "google"));
  }
  res.json({ disconnected: true });
});

router.post("/api/admin/social/google/reviews/:id/reply", isAdmin, async (req, res) => {
  try {
    const auth = (req.session as { platformAuth?: { firstName?: string; lastName?: string; platformUserId?: string } }).platformAuth;
    const name = [auth?.firstName, auth?.lastName].filter(Boolean).join(" ").trim() || "Admin";
    const result = await postGoogleReviewReply(req.params.id, String(req.body?.content || ""), {
      name,
      userId: auth?.platformUserId,
    });
    res.json(result);
  } catch (error) {
    const status = error instanceof ReviewReplyError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Could not post the reply";
    res.status(status).json({ message });
  }
});

router.post("/api/admin/social/google/reviews/:id/notify", isAdmin, async (req, res) => {
  try {
    const sent = await notifyNewReview(req.params.id, { force: true });
    if (!sent) {
      return res.status(400).json({ message: "That review could not be emailed. Check that it is a Google review and SendGrid is configured." });
    }
    res.json({ sent: true, to: reviewRecipients() });
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : "Could not send the review email" });
  }
});

router.get("/api/public/google-reviews/:id", async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const [review] = await db.select().from(socialReviews).where(eq(socialReviews.id, req.params.id));
  if (!review) return res.status(404).json({ message: "This review link is no longer valid." });
  const state = asRecord(review.rawPayload);
  if (!token || !state.replyToken || !tokensMatch(token, state.replyToken)) {
    return res.status(403).json({ message: "This review link is not valid. Use the link from the review email." });
  }
  if (state.replyTokenExpiresAt && new Date(state.replyTokenExpiresAt).getTime() < Date.now()) {
    return res.status(403).json({ message: "This review link has expired. Reply to the review email instead." });
  }
  const [channel] = review.channelId
    ? await db.select().from(socialChannels).where(eq(socialChannels.id, review.channelId))
    : [];
  res.json({
    id: review.id,
    authorName: review.authorName,
    rating: review.rating,
    content: review.content,
    reviewCreatedAt: review.reviewCreatedAt,
    locationName: channel?.accountName || "Nashoba Valley Winery",
    draft: state.aiDraft || "",
    status: review.status,
  });
});

router.post("/api/public/google-reviews/:id/reply", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const [review] = await db.select().from(socialReviews).where(eq(socialReviews.id, req.params.id));
  if (!review) return res.status(404).json({ message: "This review link is no longer valid." });
  const state = asRecord(review.rawPayload);
  if (!token || !state.replyToken || !tokensMatch(token, state.replyToken)) {
    return res.status(403).json({ message: "This review link is not valid." });
  }
  if (state.replyTokenExpiresAt && new Date(state.replyTokenExpiresAt).getTime() < Date.now()) {
    return res.status(403).json({ message: "This review link has expired. Reply to the review email instead." });
  }
  try {
    const result = await postGoogleReviewReply(review.id, String(req.body?.content || ""), { name: "JP" });
    res.json(result);
  } catch (error) {
    const status = error instanceof ReviewReplyError ? error.status : 500;
    res.status(status).json({ message: error instanceof Error ? error.message : "Could not post the reply" });
  }
});

export default router;
