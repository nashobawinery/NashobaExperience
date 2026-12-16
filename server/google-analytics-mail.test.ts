import assert from "node:assert/strict";
import { test } from "node:test";
import { changeFromPrevious, parseGoogleAnalyticsReport } from "./google-analytics-mail";

const reportBody = `
Your Google Analytics performance report for November 18th - December 15th
Active users
New users
Avg engagement time
Event count
7.3K
[https://www.gstatic.com/gumdrop/files/analytics-arrow-down.png]     -27.98%
7.0K
[https://www.gstatic.com/gumdrop/files/analytics-arrow-down.png]     -25.82%
39s
[https://www.gstatic.com/gumdrop/files/analytics-arrow-down.png]     -36.36%
44.7K
[https://www.gstatic.com/gumdrop/files/analytics-arrow-down.png]     -43.51%
Active users
7.3K
-27.98%
Performance insights
Page/Screen Name
Views
Active Users
Bounce Rate
Home - Nashoba Valley Winery, Distillery, Brewery and Restaurant
7,152
4,954
34.7%
Welcome to Nashoba - Winter - Nashoba Valley Winery, Distillery, Brewery and Restaurant
1,085
782
18.59%
trafficheap.com
499
499
0.4%
Page not found - Nashoba Valley Winery, Distillery, Brewery and Restaurant
456
423
85.98%
Page/Screen Name
Home - Nashoba Valley Winery, Distillery, Brewery and Restaurant
Views
7,152
Active Users
4,954
Bounce Rate
34.7%
View more
Happy measuring,
The Google Analytics team
`;

test("a forwarded analytics email becomes a website report", () => {
  const report = parseGoogleAnalyticsReport(
    "Fw: Your Google Analytics performance report is in for November 18th - December 15th",
    reportBody,
    new Date(2026, 11, 16),
  );
  assert.ok(report);
  assert.equal(report.periodStart, "2026-11-18");
  assert.equal(report.periodEnd, "2026-12-15");
  assert.equal(report.activeUsers, 7300);
  assert.equal(report.activeUsersChange, -27.98);
  assert.equal(report.newUsers, 7000);
  assert.equal(report.newUsersChange, -25.82);
  assert.equal(report.avgEngagementSeconds, 39);
  assert.equal(report.avgEngagementChange, -36.36);
  assert.equal(report.eventCount, 44700);
  assert.equal(report.eventCountChange, -43.51);
  assert.equal(report.pages.length, 4);
  assert.equal(report.pages[0].name, "Home - Nashoba Valley Winery, Distillery, Brewery and Restaurant");
  assert.equal(report.pages[0].views, 7152);
  assert.equal(report.pages[0].activeUsers, 4954);
  assert.equal(report.pages[0].bounceRate, 34.7);
  assert.equal(report.pages[2].suspect, true);
  assert.equal(report.pages[3].broken, true);
});

test("a collapsed html body still parses", () => {
  const collapsed = reportBody.replace(/\s+/g, " ");
  const report = parseGoogleAnalyticsReport(
    "Your Google Analytics performance report is in for November 18th - December 15th",
    collapsed,
    new Date(2026, 11, 16),
  );
  assert.equal(report?.pages.length, 4);
  assert.equal(report?.activeUsers, 7300);
});

test("a january report keeps december in the prior year", () => {
  const report = parseGoogleAnalyticsReport(
    "Your Google Analytics performance report is in for December 18th - January 15th",
    "Active users 1.2K -4% New users 1.0K -3% Avg engagement time 20s -1% Event count 3.0K -2% Page/Screen Name Home 100 80 10% Happy measuring",
    new Date(2027, 0, 16),
  );
  assert.equal(report?.periodStart, "2026-12-18");
  assert.equal(report?.periodEnd, "2027-01-15");
});

test("trend compares a filed report with the one before it", () => {
  assert.equal(changeFromPrevious(7300, 8000), 9.6);
  assert.equal(changeFromPrevious(100, 50), -50);
  assert.equal(changeFromPrevious(0, 50), null);
  assert.equal(changeFromPrevious(null, 50), null);
});

test("ordinary support mail is ignored", () => {
  const report = parseGoogleAnalyticsReport(
    "Question about a tasting",
    "Can we book a table on Saturday?",
    new Date(2026, 11, 16),
  );
  assert.equal(report, null);
});
