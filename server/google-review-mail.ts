export const RESPONSE_BEGIN = "----- BEGIN RESPONSE -----";
export const RESPONSE_END = "----- END RESPONSE -----";

const REVIEW_ID = /\[review:([0-9a-f-]{36})\]/i;

export function reviewSubject(author: string, rating: number | null, reviewId: string): string {
  const who = author.trim() || "a guest";
  const stars = rating ? `${rating} stars` : "no stars";
  return `Google review from ${who} (${stars}) [review:${reviewId}]`;
}

export function reviewIdFromSubject(subject: string): string | null {
  const match = subject.match(REVIEW_ID);
  return match ? match[1].toLowerCase() : null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"");
}

function stripTrailingSignature(value: string): string {
  return value
    .replace(/\n_{5,}[\s\S]*$/, "")
    .replace(/\n--\s*\n[\s\S]*$/, "")
    .replace(/\nSent from my iPhone\s*$/i, "")
    .replace(/\nSent from my Android\s*$/i, "")
    .replace(/\nGet Outlook for (iOS|Android)\s*$/i, "")
    .trim();
}

function textAboveQuote(value: string): string {
  let text = value;
  text = text.split(/\n\s*On .* wrote:\s*\n/i)[0] || text;
  text = text.split(/\n\s*-----Original Message-----/i)[0] || text;
  text = text.split(/\n\s*From:.*\n.*(?:Sent|Date):/i)[0] || text;
  return stripTrailingSignature(text).trim();
}

function betweenMarkers(value: string): string | null {
  const begin = value.indexOf(RESPONSE_BEGIN);
  if (begin < 0) return null;
  const end = value.indexOf(RESPONSE_END, begin + RESPONSE_BEGIN.length);
  if (end < 0) return null;
  const reply = stripTrailingSignature(value.slice(begin + RESPONSE_BEGIN.length, end));
  return reply || null;
}

function pickReply(value: string): string | null {
  if (!value.trim()) return null;
  if (value.includes(RESPONSE_BEGIN)) return betweenMarkers(value);
  const above = textAboveQuote(value);
  return above || null;
}

export function extractReviewReply(textBody: string, htmlBody = ""): string | null {
  return pickReply(textBody) || pickReply(htmlToText(htmlBody));
}
