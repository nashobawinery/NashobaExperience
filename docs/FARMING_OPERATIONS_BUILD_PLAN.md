# Farming Operations: build plan

A module inside Nashoba Experience for orchard and vineyard blocks, spray records, worker-safety posting, harvest and pick-your-own (PYO) status. Written against the `main` branch at commit `358122e7`.

**Goal for version 1:** by the first spray of 2027, every application is recorded on a phone, the app shows when each block can be entered and picked, and an inspector's report prints in one click.

## 1. What we build, and when

| Phase | What you get | Pomona equivalent |
|---|---|---|
| **1. Spray records** (Steps 1 to 6 below) | Block map, product library from labels, phone spray log, re-entry and harvest countdowns, season limits, posting sheet, state-ready records | Free and $300 to $400/year plans |
| **2. Daily farm work** | Spray planning split by rows, non-spray jobs, chemical shed inventory, resistance rotation warnings, offline entry | Pro ($1,000/year) and paid plans |
| **3. Harvest and guests** | Harvest by block and variety, lots handed to CellarTraks, live PYO "what's open" board | Harvest, PYO Maps |
| **4. Pest and disease models** | Scouting, traps, weather-based alerts | IPM models |

Phase 3 is where this beats buying Pomona. One spray record can control whether a block opens for PYO, and the fruit can be traced from block to bottle in CellarTraks.

**Leave until last:** scab, fire blight and grape disease models. NEWA (Cornell) already runs them. We found no published terms for feeding NEWA data into outside software, so ask NEWA before building on it. Link out to it until then.

## 2. Rules the records must satisfy

This is a software checklist, not legal advice. Confirm it with MDAR (the state agriculture department) or UMass Extension before relying on it.

**Massachusetts, [333 CMR 10.14](https://regulations.justia.com/states/massachusetts/333-cmr/title-333-cmr-10-00/section-10-14).** Applies to certified private and commercial applicators and licensed applicators. Keep for at least 3 years.

| Required | Where it lives |
|---|---|
| Place, date | spray blocks, start and end time |
| Product name, EPA registration number, amount | spray products (copied at the time of the spray) |
| Purpose, method | spray |
| Certified or licensed people who planned and applied it | planned by, applicator, license copied in |
| Pollution accidents or incidents | yes/no question on every spray |
| Insurance amount and insurer | settings, copied onto each spray |
| Illness or injury reported | yes/no question on every spray |

Significant incidents, injuries and illnesses must be reported to the state within 48 hours of learning of them. A "yes" shows that warning immediately. Licensed applicators also file an [annual use report](https://www.mass.gov/how-to/use-and-pesticide-dealer-sales-reporting), so the app totals each product by year.

**Federal Worker Protection Standard, [40 CFR 170.311](https://www.law.cornell.edu/cfr/text/40/170.311).**

- Post the safety data sheet, product, EPA number, active ingredients, crop, location, start and end times, and re-entry interval.
- Post within 24 hours after the application ends. The app asks for it before the sprayer starts, which is the safer habit.
- Keep it posted until 30 days after the re-entry interval ends, and keep the record 2 years after that interval ends.
- Confirm two more duties that the app will prompt for but cannot perform: warning workers or posting field signs, and keeping people out of the area around a working sprayer. Both matter here because guests are on the property.

## 3. Decisions built into the design

1. **Unknown never means safe.** If any product in the tank has no verified re-entry or harvest interval for that crop, the block shows "Unknown: keep closed."
2. **A person verifies every label.** [EPA's label service](https://www.epa.gov/node/152535) returns the product name, active ingredients, signal word, restricted-use flag and label PDF. Its published fields do not include re-entry or harvest intervals. Someone reads those off the label and signs off before the product can be used.
3. **Finished records lock.** Corrections create a linked amendment with a reason. Nothing is deleted.
4. **The app can stop a bad start, never a true record.** Limits are enforced before spraying. Afterward, whatever happened is recorded and flagged.
5. **Facts are copied onto the spray.** Changing a product, block or license later never rewrites history.
6. **Partial sprays reduce product, not safety.** Alternate-row spraying halves treated acres, but the whole block stays closed.
7. **Labels are stored in the database.** The bill upload in Accounting writes to the server's own folder, and `render.yaml` shows no permanent disk. Render wipes that folder on deploy unless a disk was added in its dashboard.
8. **Free state imagery for the map.** MassGIS publishes 15 cm aerial photos with no use restrictions. Leaflet, the map library, is already installed.
9. **Reuse what exists:** module permissions, `staff_reporting_staff` PINs, and Maintenance assets for sprayers and tractors.

## 4. Before starting

1. Put this file in the repo's `docs` folder and `016_farming_operations.sql` in `server/migrations`.
2. Check which database your local `.env` points to. The new tables are created when the app starts, so starting it against the live database creates them there. The script only adds tables, so the risk is low, but you should know which one it is.
3. Do one step at a time. Test it, then commit it before the next.

Name each commit "Farming step 1", "Farming step 2" and so on.

**To undo a step:** open a new Cursor chat and say: "Make a new commit that reverses the commit named Farming step 3. Change nothing else." Review it, then push. If later steps are already in, reverse those first. The `farm_` tables stay behind, empty or unused, and affect nothing else. No step changes an existing table.

## 5. Cursor prompts, Phase 1

Paste one at a time. Start each Cursor chat with this block:

```
Read docs/FARMING_OPERATIONS_BUILD_PLAN.md first. Do only the step I paste.
Do not change any existing table, module or route beyond the files the step names.
Do not run drizzle-kit push. Do not run git commands.
Do not register farm_ tables in server/syncRegistry.ts.
Every /api/farming route must check permission on the server.
When done, list every file changed and why, and how to test it.
```

### Step 1. Module shell and tables

```
Create the Farming Operations module shell.

1. server/migrations/016_farming_operations.sql already exists. Do not edit it.
2. Add server/ensure-farming.ts, copying the pattern in
   server/ensure-retail-taproom-inventory.ts. Call it in registerRoutes in
   server/routes.ts inside its own try/catch, next to the other ensure calls.
3. Add matching Drizzle tables to the end of shared/schema.ts with insert schemas
   and types. Column names, types and constraints must match the SQL exactly.
   Define a customType for the bytea column.
4. In server/rbac.ts seedPlatformModules add module key 'farming', name
   'Farming Operations', icon 'Sprout', color 'bg-green-700', routePrefix
   '/farming', status 'development', sortOrder 21. Add features: blocks, products,
   sprays, compliance, settings.
5. Add server/farming-routes.ts mounted at /api/farming after auth is set up.
   Do not use requireModuleAccess as is: it looks up the old users table, so a
   platform super_admin who is not in a group can be refused. Write two small
   gates in farming-routes.ts using req.user.globalRole and getUserPermissions:
   - read: super_admin, admin, manager, Global Admin group, or farming module access
   - write: super_admin, admin, Global Admin group, or 'edit' on the feature
   Return 401 when signed out, 403 when not allowed. Add GET and PUT /settings.
6. Add client/src/pages/farming/FarmingDashboard.tsx with tabs Today, Map, Sprays,
   Products, Compliance, Settings. Only Settings works in this step.
7. In client/src/App.tsx add lazy routes /farming and /farming/admin, guarded with
   hasModuleAccess('farming') from client/src/hooks/useAuth.ts (not use-rbac.ts).
8. Add Sprout to iconMap in client/src/pages/AdminHub.tsx.
```

**Check:** `/farming/admin` opens for you. A signed-out browser gets 401 from `/api/farming/settings`. The tile on the Admin Hub says "In Development" and does not open yet; that is how the hub treats modules in development.

### Step 2. Block map

```
Build the Map tab and block management.

- Use react-leaflet. Basemap: MassGIS aerial tiles
  https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services/orthos2023/MapServer/tile/{z}/{y}/{x}
  with maxNativeZoom 20, maxZoom 22, credit "MassGIS". Newer 2025 imagery exists;
  keep the URL in one constant so it can be swapped.
- Add @geoman-io/leaflet-geoman-free for drawing and @turf/area for acreage.
  Choose versions compatible with leaflet 1.9 and react-leaflet 4.
- Draw, edit and label block polygons. Save GeoJSON in boundary. Calculate
  mapped_acres on the server. acres defaults to mapped_acres but can be typed over.
- Block form: code, name, crop (apple, grape, peach, pear, plum, cherry, blueberry,
  other), spacing, year planted, open to PYO, notes.
- Rows: add by count ("rows 1 to 24") and draw lines only if wanted.
- Plantings: several varieties per block and per row, with counts. This farm has many
  antique apple varieties mixed within blocks.
- Validate that a polygon is closed, not self-crossing, and under 100 acres.
- Retire a block with active = false. Never delete one.
- The map must also have a plain list view that does everything except drawing.
```

**Check:** draw one block you know the acreage of. The result should be close to your own figure.

### Step 3. Product library

```
Build the Products tab.

- Add by EPA registration number. The server calls
  https://ordspub.epa.gov/ords/pesticides/cswu/ppls/{regno} with a 10 second
  timeout. Confirm the real response shape before coding against it. If the lookup
  fails, allow full manual entry.
- Accept only registration numbers matching ^\d+-\d+(-\d+)?$ so the address cannot
  be altered.
- Upload label and SDS PDFs (15 MB limit, check the actual file type) into
  farm_documents.content. Serve them through a permission-checked route. Never
  include the content column in list queries.
- For each crop, record: targets, rate range and unit, re-entry hours, any longer
  activity-specific re-entry, days to harvest, minimum days between sprays, season
  limits, label notes.
- "Verify label" requires an attached label, plus re-entry hours and days to harvest
  for every crop listed. It records who and when. Editing any of those values clears
  the verification.
- Only verified products can be added to a spray. Non-pesticides such as nutrients
  do not need an EPA number or verification.
- Do not prefill re-entry, harvest or rate values from AI or memory.
```

**Check:** add one product from the chemical shed and compare every number with the printed label on the container.

### Step 4. Spray log (phone first)

```
Build /farming/field and the Sprays tab.

Flow: choose blocks and coverage, choose products and rates, review the mix, start,
finish. Large touch targets, readable in sunlight. "Repeat a past spray" copies the
blocks and tank mix but never times, weather or answers.

Put all calculations in shared/farming-calc.ts as pure functions with tests in
shared/farming-calc.test.ts, run with tsx --test:
- treated acres: full 100%, alternate_row 50%, selected_rows by row share, spot typed
- product total = rate per acre x treated acres
- water = gallons per acre x treated acres; tanks and the last partial tank
- re-entry clears = end time + the LONGEST re-entry in the tank, whole block
- harvest clears = end date (America/New_York) + the LONGEST days to harvest
- if any pesticide has no value for that crop, the result is "unknown", never clear
- block status = the latest clearance across all completed sprays. A block with a
  spray in progress is closed.

Required tests:
- 2.4 acres, alternate row, 3 lb/acre, 100 gal/acre, 100 gal tank
  = 1.2 acres, 3.6 lb, 120 gal, one full tank (3.0 lb) and one 20 gal tank (0.6 lb)
- A (12 h, 7 days) with B (24 h, 14 days), ended May 1 10:00 AM Eastern
  = enter May 2 10:00 AM, harvest May 15
- a product with no harvest value = unknown

Server rules:
- Recalculate everything on the server. Never trust totals from the phone.
- client_ref is created once per draft so a double tap cannot save twice.
- Finishing writes the spray, its products, blocks, clearances and posting in one
  transaction, copying product, block, applicator license and insurance details.
- Completed sprays cannot be edited. "Correct this record" makes an amendment that
  needs a reason, and voids the original in the same transaction.
- Deleting is allowed only for drafts that were never started and not imported.
- Write create, complete, amend and void to platform_audit_log.

Block STARTING a spray when a rate is above the label maximum, a product is not
verified, a label season limit or minimum interval would be exceeded, or the
applicator's license has expired. Warn when the sprayer has no calibration on file.

Never block recording what actually happened. At finish, and in "Log a spray already
done", the same problems are saved in the exceptions column with a required
explanation and flagged for the manager. The record must always tell the truth.
```

**Check:** log a test spray from your phone, then try to edit it. It should offer only "Correct this record."

### Step 5. Today board and compliance

```
Build the Today and Compliance tabs.

Today: every block with a status in words as well as color: Open, Keep out until
[time], No harvest until [date], Unknown. Show postings due.

Compliance:
- Posting sheet, one page per spray, with every item listed in section 2 under the
  Worker Protection Standard, and the SDS for each product printed behind it.
- Mark posted and removed. post_by = end + 24 hours. display_until = re-entry
  end + 30 days. retain_until = the later of re-entry end + 2 years and
  application date + 3 years.
- Inspector report for a date range: print and Excel, every field in section 2,
  including amendments and voids.
- Yearly totals by product and EPA number for the state use report.
- A list of records with anything missing.
- A "yes" to incident or illness shows the 48-hour state reporting notice.
```

**Check:** print a posting sheet and compare it line by line with section 2.

### Step 6. Past records, then go live

```
Add an Excel import for past spray records: preview, match blocks and products,
show errors by row, then save. Mark them imported = true. Show blank fields as
"not recorded". Never guess a value.

completed status requires fields old records may lack, so import incomplete rows
as drafts with a "historical, incomplete" label.

Add farming to the feature search list in server/routes.ts and to the module docs.
Change the module status from 'development' to 'active' in server/rbac.ts.
```

**Check:** give the orchard manager access under Access Control and have them log one practice spray without help.

## 6. Later phases, in brief

- **Inventory:** receipts, amounts used from each completed spray, physical counts with a reason for any difference.
- **Offline:** save drafts on the phone and send them when signal returns. `client_ref` is already there to prevent duplicates.
- **Harvest to CellarTraks:** block, variety, date, weight and lot number. Refuse a harvest from a block that has not cleared. CellarTraks needs a receiving endpoint first; the existing taproom count already sends data that way.
- **PYO board:** a public page showing open blocks and varieties. It reads only "open" or "closed," never spray details, and closes a block automatically while any interval is running.

## 7. Questions for Nashoba

1. Who applies sprays, and what license does each person hold?
2. Do sprayers have Nashoba logins, or should they use their staff PIN? The plan assumes logins. PIN entry would need a server session and a limit on wrong guesses.
3. Where are today's spray records: paper, Excel, or another program?
4. Is there an existing block map or list with acres and varieties?
5. How good is phone signal in the far blocks? If it is poor, move offline entry into Phase 1.
