const FIRST_CORRESPONDENCE_YEAR = 2026;

function newYorkParts(now: Date): { year: number; month: number; day: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now).map((part) => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

export function correspondenceTabYears(now = new Date(), savedYears: number[] = []): number[] {
  const today = newYorkParts(now);
  const openedThrough = today.month === 12 && today.day >= 1 ? today.year + 1 : today.year;
  const last = Math.max(openedThrough, FIRST_CORRESPONDENCE_YEAR, ...savedYears.filter((year) => Number.isInteger(year)));
  const years: number[] = [];
  for (let year = FIRST_CORRESPONDENCE_YEAR; year <= last; year += 1) years.push(year);
  return years;
}

export function defaultCorrespondenceYear(now = new Date(), savedYears: number[] = []): number {
  const years = correspondenceTabYears(now, savedYears);
  const current = newYorkParts(now).year;
  return years.includes(current) ? current : years[years.length - 1];
}
