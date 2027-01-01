import { getRestaurants, toastApiRequest } from "../server/reactivation/toast-api";

const START = "2026-11-23T00:00:00.000-0500";
const END = "2026-11-30T00:00:00.000-0500";

function keysOf(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as object).sort();
}

function present(value: unknown): "present" | "empty" | "absent" {
  if (value == null || value === "") return value === undefined ? "absent" : "empty";
  if (Array.isArray(value)) return value.length ? "present" : "empty";
  return "present";
}

function moneyFields(row: Record<string, unknown>, names: string[]) {
  const out: Record<string, string> = {};
  for (const name of names) {
    if (!(name in row)) out[name] = "absent";
    else if (row[name] == null || row[name] === "") out[name] = "empty";
    else out[name] = "present";
  }
  return out;
}

async function loginShape() {
  const response = await fetch("https://ws-api.toasttab.com/authentication/v1/authentication/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: process.env.TOAST_CLIENT_ID,
      clientSecret: process.env.TOAST_CLIENT_SECRET,
      userAccessType: "TOAST_MACHINE_CLIENT",
    }),
  });
  const data = await response.json().catch(() => ({}));
  const token = (data?.token || {}) as Record<string, unknown>;
  const safeKeys = Object.keys(token).filter((key) => !/token|secret|credential/i.test(key));
  console.log("AUTH", JSON.stringify({
    http: response.status,
    status: data?.status || null,
    tokenType: token.tokenType || null,
    expiresIn: token.expiresIn || null,
    nonSecretTokenKeys: safeKeys,
    scope: token.scope ?? token.scopes ?? null,
  }));
}

function stamp(value: unknown) {
  return value ? String(value) : null;
}

async function main() {
  await loginShape();
  const restaurants = await getRestaurants();
  for (const restaurant of restaurants) {
    const guid = String(restaurant.restaurantGuid || "");
    const name = String(restaurant.restaurantName || restaurant.locationName || "location");
    if (!guid) continue;
    const header = { location: name };
    try {
      const [shifts, entries, jobs, employees] = await Promise.all([
        toastApiRequest(`/labor/v1/shifts?startDate=${encodeURIComponent(START)}&endDate=${encodeURIComponent(END)}`, guid),
        toastApiRequest(`/labor/v1/timeEntries?startDate=${encodeURIComponent(START)}&endDate=${encodeURIComponent(END)}`, guid),
        toastApiRequest("/labor/v1/jobs", guid),
        toastApiRequest("/labor/v1/employees", guid),
      ]);
      const shiftList = Array.isArray(shifts) ? shifts : [];
      const entryList = Array.isArray(entries) ? entries : [];
      const jobList = Array.isArray(jobs) ? jobs : [];
      const employeeList = Array.isArray(employees) ? employees : [];
      const jobTitle = new Map(jobList.map((job: any) => [String(job.guid), String(job.title || "job")]));
      const employeeLabel = new Map(employeeList.map((employee: any, index: number) => [String(employee.guid), `Employee ${index + 1}`]));
      const jobWage = jobList.filter((job: any) => job && !job.deleted && job.defaultWage != null).length;
      const overrideRows = employeeList.filter((employee: any) => Array.isArray(employee.wageOverrides) && employee.wageOverrides.length);
      const hourly = entryList.filter((entry: any) => entry?.hourlyWage != null).length;
      const overtime = entryList.filter((entry: any) => Number(entry?.overtimeHours) > 0).length;
      const tips = entryList.filter((entry: any) => [entry?.declaredCashTips, entry?.nonCashTips, entry?.tipsWithheld, entry?.cashGratuityServiceCharges, entry?.nonCashGratuityServiceCharges].some((value) => Number(value) > 0)).length;
      console.log("LOCATION", JSON.stringify({
        ...header,
        shifts: shiftList.length,
        timeEntries: entryList.length,
        jobs: jobList.length,
        employees: employeeList.length,
        jobsWithDefaultWage: jobWage,
        employeesWithWageOverride: overrideRows.length,
        wageOverrideKeys: keysOf(overrideRows[0]?.wageOverrides?.[0]),
        timeEntriesWithOvertime: overtime,
        timeEntriesWithHourlyWage: hourly,
        timeEntriesWithTipAmount: tips,
        shiftKeys: keysOf(shiftList[0]),
        timeEntryKeys: keysOf(entryList[0]),
        jobWageFields: moneyFields((jobList[0] || {}) as Record<string, unknown>, ["defaultWage", "wageFrequency", "tipped"]),
        employeeWageFields: moneyFields((employeeList[0] || {}) as Record<string, unknown>, ["wageOverrides"]),
      }));
      shiftList.slice(0, 3).forEach((shift: any, index: number) => {
        console.log("SHIFT", JSON.stringify({
          sample: index + 1,
          employee: employeeLabel.get(String(shift?.employeeReference?.guid || "")) || "Employee",
          job: jobTitle.get(String(shift?.jobReference?.guid || "")) || "job",
          inDate: stamp(shift?.inDate),
          outDate: stamp(shift?.outDate),
          deleted: Boolean(shift?.deleted),
          wage: present(shift?.wage ?? shift?.hourlyWage),
        }));
      });
      entryList.slice(0, 3).forEach((entry: any, index: number) => {
        console.log("TIME", JSON.stringify({
          sample: index + 1,
          employee: employeeLabel.get(String(entry?.employeeReference?.guid || "")) || "Employee",
          job: jobTitle.get(String(entry?.jobReference?.guid || "")) || "job",
          businessDate: entry?.businessDate || null,
          inDate: stamp(entry?.inDate),
          outDate: stamp(entry?.outDate),
          regularHours: entry?.regularHours ?? null,
          overtimeHours: entry?.overtimeHours ?? null,
          hourlyWage: present(entry?.hourlyWage),
          declaredCashTips: present(entry?.declaredCashTips),
          nonCashTips: present(entry?.nonCashTips),
          tipsWithheld: present(entry?.tipsWithheld),
        }));
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "request failed";
      console.log("LOCATION_ERROR", JSON.stringify({ location: name, message: message.slice(0, 400) }));
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message.slice(0, 400) : "read failed");
  process.exit(1);
});
