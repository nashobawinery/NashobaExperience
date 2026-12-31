# Event Book for NashobaExperience

Adds an **Event Book** tab under Media Center > Special Events, and two public pages made from the same content:

- https://nashobawinery.org/private-events is a scrolling web page, with buttons that open the flip book
- https://nashobawinery.org/celebrate is the page-turning flip book with music

One change and one Publish updates both.

Staff type a change in plain words. AI edits a draft, the screen shows exactly what changed next to a live preview, and guests see nothing until someone presses **Publish**.

## Prompt to paste into Cursor

> Install the Event Book feature from the unzipped `event-book-feature` folder. Follow INSTALL-EVENT-BOOK.md exactly.
> 1. Copy everything inside `files` into the repository root, keeping the folder structure. These are all new files. Stop and tell me if any of them already exists.
> 2. Apply `support-changes.patch` with `git apply`. It changes six existing support files. If it does not apply cleanly, make exactly the changes it shows by hand.
> 3. Make only the edits listed under "Edits to three existing files".
> 4. Do not run `drizzle-kit push`, and do not change any dependency, environment variable or other file.
> 5. If a folder named `public/celebrate` exists, stop and tell me, because it would take over the /celebrate address.
> 6. Run the type check and tell me about errors in the new or edited files only. Then start the app and show me the full list of changed files before committing.

## New files

| File | What it does |
| --- | --- |
| `shared/event-book.ts` | The rules for what a book page can contain |
| `server/event-book-seed.ts` | The starting 34 pages |
| `server/event-book-edit.ts` | What the AI is told, and the checks on its replies |
| `server/event-book-routes.ts` | Tables, undo, publish and the two public pages |
| `client/src/components/EventBookManager.tsx` | The staff screen |
| `public/event-book/` | The web page, the flip book, 26 photos and the jazz track |
| `shared/support-sources.ts` | The list of pages tickets can come from |
| `server/support-intake.ts` | Checks and limits on public messages, and who gets event inquiries |
| `client/src/components/support/` | The page label on tickets, and the "Send them to" setting |

No new packages are needed.

## Edits to three existing files

### 1. `server/routes.ts` (three additions)

Below `import mediaEventsRouter from "./media-events-routes";` add:

```ts
import eventBookRouter, { ensureEventBook } from "./event-book-routes";
```

In `registerRoutes`, directly above `const isAdmin = requirePlatformRole(['super_admin']);` (the one just before the `// Health check endpoint` comment) add:

```ts
  try {
    await ensureEventBook();
  } catch (err) {
    console.error("[DB] ensureEventBook failed:", err);
  }

```

Below `app.use(mediaEventsRouter);` add:

```ts
  app.use(eventBookRouter);
```

### 2. `client/src/components/SpecialEventsManager.tsx` (five small edits)

- In the `lucide-react` import, add `BookOpen,` after `Eye,`.
- Below `import EventFlyerPrinter from "./EventFlyerPrinter";` add `import EventBookManager from "./EventBookManager";`
- Change `<TabsList>` to `<TabsList className="h-auto flex-wrap justify-start">` so four tabs fit on a phone.
- After the Flyer Printer `</TabsTrigger>` add:

```tsx
            <TabsTrigger value="book" className="flex items-center gap-2" data-testid="tab-event-book">
              <BookOpen className="h-4 w-4" /> Event Book
            </TabsTrigger>
```

- After the flyer `</TabsContent>` add:

```tsx
        <TabsContent value="book" className="mt-6">
          <EventBookManager />
        </TabsContent>
```

### 3. `shared/schema.ts` (one import, two tables)

Below `import { z } from "zod";` add:

```ts
import type { EventBookContent } from "./event-book";
```

At the very end of the file add:

```ts
// ─── Event Book (Media Center > Special Events) ─────────────────────────────

export const mediaEventBooks = pgTable("media_event_books", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  draftContent: jsonb("draft_content").$type<EventBookContent>().notNull(),
  draftVersion: integer("draft_version").notNull().default(1),
  publishedContent: jsonb("published_content").$type<EventBookContent>(),
  publishedVersion: integer("published_version"),
  publishedAt: timestamp("published_at"),
  publishedBy: varchar("published_by", { length: 255 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const mediaEventBookVersions = pgTable("media_event_book_versions", {
  id: serial("id").primaryKey(),
  bookId: integer("book_id").notNull(),
  version: integer("version").notNull(),
  sourceVersion: integer("source_version").notNull(),
  action: varchar("action", { length: 20 }).notNull(),
  content: jsonb("content").$type<EventBookContent>().notNull(),
  summary: text("summary").notNull(),
  instruction: text("instruction"),
  createdBy: varchar("created_by", { length: 255 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("idx_event_book_versions_book").on(table.bookId),
]);
```

The server creates both tables by itself the first time it starts. They must also be in `schema.ts`; otherwise a later `npm run db:push` could offer to delete them.

## Try it

1. Start the app and open Media Center > Special Events > Event Book.
2. Type: `On the Pavilion weekdays page, change the evening price for 81–120 guests to $2,400`
3. Check the list of changes and the preview, then press **Undo**.
4. When the book is right, press **Publish** and open /private-events in a private browser window. Click **View the flip book** there.

## Who can use it

It uses your existing **Media Center > Special Events** permission. **View** can look. **Edit** can make changes and publish. Give Annie and Justin **Edit** in Access Control.

## Contact form and where inquiries go

The web page ends with a contact form. **Send** creates a ticket in Customer Support, which then sorts it, drafts a reply, emails the agent and sends the guest a receipt, as it does now.

**Choose who gets them.** Open Support > Agents. The new **Private event inquiries** box at the top has one choice: **Send them to**. Pick Cindy Pelletier. If she isn't listed, press **Add Agent** first, and leave her **Active** and **Email Notifications** switches on. Change the name there any time.

- Until someone is chosen, inquiries follow your usual routing (category, then default agent). The same happens if the chosen person is made inactive or removed.
- The chosen person gets the first email and the daily reminders. Escalations for overdue tickets still go to every active agent.
- The ticket list, the ticket and the agent's email all show **Private Events page** as the source, with a link to it.
- Only the form is routed this way. Someone who emails support directly follows the usual routing.
- The form in the staff preview and the draft shows the ticket text but sends nothing.
- To link straight to the form, use https://nashobawinery.org/private-events#visit
- To add another event page later, add one line to `shared/support-sources.ts`.

After the first Publish, send one test from the live page. Check that the ticket shows the page, is assigned to Cindy, and that her email and the guest receipt arrive.

## Support fixes in the patch

These apply to every public support message, including the chat widget:

- Anything a guest types now shows as plain text in emails, so nobody can use your emails to send links or images.
- One visitor can send 8 new messages in 15 minutes, and 30 follow-ups.
- One address gets at most 3 receipts an hour, and all addresses together 60 an hour. Tickets are still created after that.
- Messages over 6,000 characters and badly formed email addresses are refused with a clear message.

The counts are kept in memory and reset when the server restarts. No database change is needed: the ticket's existing `source` and `customer_phone` columns are used.

## Settings

It uses the `OPENAI_API_KEY` the app already has. The default model is `gpt-4o-mini`, the same one the rest of the app uses. To try a stronger model for this feature only, set `EVENT_BOOK_AI_MODEL` in Render.

## Safeguards

- AI changes the page content only. It cannot touch your code, and it cannot publish.
- A reply that breaks the page rules is sent back once for correction, then refused. Nothing changes.
- If AI writes a number that was neither in the request nor already in the book, the screen asks you to check it.
- If two people edit at once, the second is asked to try again, so neither overwrites the other.
- Every version is kept with who changed it and what they typed. Any of the last 50 can be restored from History.

## WordPress

In Elementor, go to the Private Events menu and pages, and add a button or menu item that links to https://nashobawinery.org/private-events. Guests reach the flip book from there.

## How to undo the install

Revert the one commit in Cursor and push. The two new tables stay in the database, unused, and do no harm.
