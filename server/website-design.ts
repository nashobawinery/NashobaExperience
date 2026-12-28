import dns from "dns";
import https from "https";
import net from "net";
import zlib from "zlib";

/**
 * Reads the style of another website, such as its colors, fonts and menu shape, so the AI can suggest a template in that spirit.
 * Only the style is used. Its words, pictures and logo are never copied.
 */
export class DesignError extends Error {}

const blocked = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(a, p, "ipv4");
/** Public internet addresses only. IPv6 is limited to ordinary global addresses, which leaves out private and tunnelled ones. */
export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return !blocked.check(ip, "ipv4");
  if (!net.isIPv6(ip)) return false;
  const v = ip.toLowerCase();
  return /^[23]/.test(v) && v.split(":")[0].length === 4 && !/^(2002:|2001:0{0,4}:|2001:db8:|2001:0db8:)/.test(v);
}
/** The check happens at the moment of connecting, so an address can't change between the check and the visit. */
const safeLookup: any = (host: string, options: any, cb: any) =>
  dns.lookup(host, { all: true, family: options?.family || 0 }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) return cb(new DesignError("That address isn't a public website."));
    options?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });

export function readAddress(raw: string): URL {
  let u: URL;
  try { u = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw.trim()) && !/^[\w.-]+:\d+/.test(raw.trim()) ? raw.trim() : "https://" + raw.trim()); } catch { throw new DesignError("That doesn't look like a web address. Try one like https://example.com"); }
  if (u.protocol === "http:") u.protocol = "https:";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || net.isIP(host) || !host.includes(".") || /\.(local|internal|localhost|lan|home|corp)$/i.test(host)) throw new DesignError("Please use a public website address, like https://example.com");
  u.hash = "";
  return u;
}

function get(address: URL, accept: string, max: number, hops = 4): Promise<{ url: URL; body: string }> {
  const u = readAddress(address.href);
  return new Promise((resolve, reject) => {
    const req = https.get(u, { lookup: safeLookup, timeout: 9000, headers: { accept, "accept-encoding": "gzip, br, deflate", "accept-language": "en-US", "user-agent": "Mozilla/5.0 (compatible; NashobaTemplateHelper/1.0; +https://nashobawinery.org)" } }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (!hops) return reject(new DesignError("That website kept sending us elsewhere."));
        try { get(new URL(res.headers.location, u), accept, max, hops - 1).then(resolve, reject); } catch (e) { reject(e); }
        return;
      }
      if (code !== 200) { res.resume(); return reject(new DesignError("That website wouldn't let us look at it.")); }
      const enc = res.headers["content-encoding"], stream = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : enc === "deflate" ? res.pipe(zlib.createInflate()) : res;
      const parts: Buffer[] = [];
      let size = 0;
      const done = () => { clearTimeout(limit); resolve({ url: u, body: Buffer.concat(parts).toString("utf8") }); };
      stream.on("data", (b: Buffer) => { size += b.length; parts.push(b); if (size > max) { stream.removeAllListeners("data"); req.destroy(); done(); } });
      stream.on("end", done);
      stream.on("error", (e: Error) => { clearTimeout(limit); reject(e); });
    });
    const limit = setTimeout(() => req.destroy(new DesignError("That website took too long to answer.")), 15000);
    req.on("timeout", () => req.destroy(new DesignError("That website took too long to answer.")));
    req.on("error", (e) => { clearTimeout(limit); reject(e); });
  });
}

const count = (list: string[], n: number) => { const m = new Map<string, number>(); list.forEach((x) => m.set(x, (m.get(x) ?? 0) + 1)); return Array.from(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} (${v})`); };
const toHex = (c: string) => {
  const s = c.toLowerCase();
  if (s[0] === "#") return s.length === 4 ? "#" + s.slice(1).replace(/./g, "$&$&") : s.slice(0, 7);
  const n = s.match(/[\d.]+/g)!.map(Number);
  return n.length > 3 && n[3] < 0.5 ? "" : "#" + n.slice(0, 3).map((x) => Math.min(255, Math.round(x)).toString(16).padStart(2, "0")).join("");
};
/** A short description of a page's style, made from its HTML and style sheets. */
export function describeStyle(html: string, css: string): string {
  const all = css + "\n" + Array.from(html.matchAll(/style="([^"]{1,600})"/g)).map((m) => m[1]).join(";");
  const colors = (prop: string) => count(Array.from(all.matchAll(new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*[^;}]*?(#[0-9a-f]{6}\\b|#[0-9a-f]{3}\\b|rgba?\\([\\d.,\\s]+\\))`, "gi"))).map((m) => toHex(m[1])).filter(Boolean), 12);
  const vars = Array.from(all.matchAll(/(--[\w-]*(?:color|primary|accent|background|brand|bg)[\w-]*)\s*:\s*(#[0-9a-f]{3,6})\b/gi)).slice(0, 30).map((m) => `${m[1]} ${m[2]}`);
  const heads = Array.from(all.matchAll(/(?:^|[},\s])(h[1-3]|\.[\w-]*(?:title|heading)[\w-]*)[^{}]{0,120}\{([^}]{0,500})\}/gi)).slice(0, 14).map((m) => `${m[1]} { ${m[2].replace(/\s+/g, " ").trim().slice(0, 200)} }`);
  const has = (re: RegExp) => re.test(html) || re.test(all);
  return [
    `Theme color: ${/<meta[^>]+name="theme-color"[^>]+content="([^"]{1,20})"/i.exec(html)?.[1] ?? "none"}`,
    `Background colors by use: ${colors("background(?:-color)?").join(", ") || "none found"}`, `Text colors by use: ${colors("color").join(", ") || "none found"}`, `Named colors: ${vars.join(", ") || "none"}`,
    `Fonts by use: ${count(Array.from(all.matchAll(/font-family\s*:\s*([^;}]{2,80})/gi)).map((m) => m[1].replace(/["']/g, "").split(",")[0].trim()), 8).join(", ") || "none found"}`,
    `Heading styles: ${heads.join(" ") || "none found"}`, `Rounded corners used: ${count(Array.from(all.matchAll(/border-radius\s*:\s*([\d.]+(?:px|rem|%))/gi)).map((m) => m[1]), 6).join(", ") || "none"}`,
    `Background video: ${has(/<video/i) ? "yes" : "no"}. Transparent or absolute header: ${has(/header[^{}]{0,60}\{[^}]*(position\s*:\s*(absolute|fixed)|background[^;}]*transparent)/i) ? "yes" : "not clear"}. Capital headings: ${/h[1-3][^{}]{0,80}\{[^}]*uppercase/i.test(all) ? "yes" : "no"}. Italic headings: ${/h[1-3][^{}]{0,80}\{[^}]*italic/i.test(all) ? "yes" : "no"}.`,
  ].join("\n").replace(/[<>]/g, "").slice(0, 6500);
}

export async function lookAtSite(raw: string): Promise<{ host: string; notes: string }> {
  const page = await get(readAddress(raw), "text/html", 1_500_000);
  const sheets = Array.from(page.body.matchAll(/<link\b[^>]*>/gi)).map((m) => m[0]).filter((l) => /stylesheet/i.test(l)).map((l) => /href=["']?([^"' >]+)/i.exec(l)?.[1]).filter(Boolean).slice(0, 6) as string[];
  const css = await Promise.all(sheets.map(async (s) => { try { return (await get(new URL(s.replace(/&amp;/g, "&"), page.url), "text/css", 500_000, 2)).body; } catch { return ""; } }));
  const inline = Array.from(page.body.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)).map((m) => m[1]);
  return { host: page.url.hostname.replace(/^www\./, ""), notes: describeStyle(page.body, [...inline, ...css].join("\n")) };
}
