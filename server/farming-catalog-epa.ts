import { createReadStream } from "fs";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import readline from "readline";
import { unzipSync } from "fflate";
import { BLOCK_CROPS } from "@shared/farm-block-geometry";

// Type is not in the files named in the plan. PRODTYPE.TXT and TYPENAME.TXT
// are on the same EPA page. Codes below were read from the downloaded TYPENAME.TXT.
// 05 is ACARICIDE, which this catalog files under miticide.
// 63 is FUNGICIDE/FUNGISTAT and 67 is FUNGICIDE AND NEMATICIDE.
// 60 is BACTERIOCIDE/BACTERIOSTAT. 39 and 40 are terrestrial and aquatic herbicides.
// 06 is ANTIBIOTIC, filed as bactericide. 32 is INSECT GROWTH REGULATOR, filed as insecticide.
const TYPE_BY_CODE: Record<string, string> = {
  "05": "miticide",
  "06": "bactericide",
  "27": "fungicide",
  "31": "bactericide",
  "32": "insecticide",
  "34": "herbicide",
  "39": "herbicide",
  "40": "herbicide",
  "43": "insecticide",
  "44": "miticide",
  "49": "growth regulator",
  "60": "bactericide",
  "63": "fungicide",
  "67": "fungicide",
};

export const CATALOG_TYPES = ["fungicide", "bactericide", "insecticide", "miticide", "herbicide", "growth regulator"] as const;

// farm_catalog_products.product_type is varchar(30). A product can carry several of
// these types, and the full words do not fit. One letter each is stored, in this order.
const TYPE_LETTER: Record<(typeof CATALOG_TYPES)[number], string> = {
  fungicide: "F",
  bactericide: "B",
  insecticide: "I",
  miticide: "M",
  herbicide: "H",
  "growth regulator": "G",
};

const LETTER_TYPE: Record<string, (typeof CATALOG_TYPES)[number]> = {
  F: "fungicide",
  B: "bactericide",
  I: "insecticide",
  M: "miticide",
  H: "herbicide",
  G: "growth regulator",
};

export function packTypes(types: readonly string[]): string {
  return CATALOG_TYPES.filter((type) => types.includes(type)).map((type) => TYPE_LETTER[type]).join(",");
}

export function unpackTypes(packed: string): string[] {
  return packed.split(",").map((letter) => LETTER_TYPE[letter]).filter((type): type is (typeof CATALOG_TYPES)[number] => Boolean(type));
}

export const INCOMPLETE_GROUP = "Group incomplete: see label";

const EPA_FILES = ["product", "formula", "alt_prod_nm", "prodpest", "prodsite", "chemname", "sitename", "pestname", "prodtype", "typename"] as const;

const FILE_FLOOR: Record<(typeof EPA_FILES)[number], number> = {
  product: 1_000_000,
  formula: 100_000,
  alt_prod_nm: 100_000,
  prodpest: 1_000_000,
  prodsite: 1_000_000,
  chemname: 100_000,
  sitename: 50_000,
  pestname: 10_000,
  prodtype: 10_000,
  typename: 200,
};

// Exact EPA site base names (text before the first parenthesis), reviewed against the
// downloaded SITENAME.TXT. Group names the plan names are included. Caneberries and
// brambles are raspberry and blackberry. Boysenberry and dewberry are blackberries.
// Loganberry, youngberry, and olallieberry are caneberry hybrids, so both crops.
const SITE_CROPS: Record<string, readonly string[]> = {
  APPLE: ["apple"],
  APPLES: ["apple"],
  PEAR: ["pear"],
  PEARS: ["pear"],
  "CHINESE PEAR": ["pear"],
  "ORIENTAL PEAR": ["pear"],
  "USSURIAN PEAR": ["pear"],
  PEACH: ["peach"],
  PEACHES: ["peach"],
  NECTARINE: ["nectarine"],
  NECTARINES: ["nectarine"],
  PLUM: ["plum"],
  PLUMS: ["plum"],
  "JAPANESE PLUM": ["plum"],
  "JAPANESE PLUMS": ["plum"],
  CHERRY: ["cherry"],
  CHERRIES: ["cherry"],
  "MAZZARD CHERRY": ["cherry"],
  APRICOT: ["apricot"],
  APRICOTS: ["apricot"],
  GRAPE: ["grape"],
  GRAPES: ["grape"],
  "GRAPES, LABRUSCA": ["grape"],
  "GRAPES, MUSCADINE": ["grape"],
  "GRAPES, VINIFERA": ["grape"],
  GRAPEVINES: ["grape"],
  VINEYARDS: ["grape"],
  "WILD GRAPES": ["grape"],
  "GRAPE LEAVES": ["grape"],
  STRAWBERRY: ["strawberry"],
  STRAWBERRIES: ["strawberry"],
  RASPBERRY: ["raspberry"],
  RASPBERRIES: ["raspberry"],
  "AMERICAN RED RASPBERRY": ["raspberry"],
  "BLACK RASPBERRY": ["raspberry"],
  "BLACK RASPBERRIES": ["raspberry"],
  "RED RASPBERRY": ["raspberry"],
  "RED RASPBERRIES": ["raspberry"],
  BLACKBERRY: ["blackberry"],
  BLACKBERRIES: ["blackberry"],
  "CHEROKEE BLACKBERRY": ["blackberry"],
  "CHEROKEE BLACK BERRY": ["blackberry"],
  "SHAWNEE BLACKBERRY": ["blackberry"],
  BOYSENBERRIES: ["blackberry"],
  DEWBERRY: ["blackberry"],
  DEWBERRIES: ["blackberry"],
  LOGANBERRIES: ["raspberry", "blackberry"],
  YOUNGBERRIES: ["raspberry", "blackberry"],
  OLALLIEBERRIES: ["raspberry", "blackberry"],
  OLALIEBERRIES: ["raspberry", "blackberry"],
  BLUEBERRY: ["blueberry"],
  BLUEBERRIES: ["blueberry"],
  "HIGHBUSH BLUEBERRY": ["blueberry"],
  "RABBITEYE BLUEBERRY": ["blueberry"],
  "TIFBLUE BLUEBERRY": ["blueberry"],
  CURRANT: ["currant"],
  CURRANTS: ["currant"],
  "GOLDEN CURRANT": ["currant"],
  "REDLAKE CURRANT": ["currant"],
  "WILDER CURRANT": ["currant"],
  GOOSEBERRY: ["gooseberry"],
  GOOSEBERRIES: ["gooseberry"],
  ELDERBERRY: ["elderberry"],
  ELDERBERRIES: ["elderberry"],
  QUINCE: ["quince"],
  QUINCES: ["quince"],
  "POME FRUIT": ["apple", "pear", "quince"],
  "POME FRUITS": ["apple", "pear", "quince"],
  "STONE FRUIT": ["peach", "nectarine", "plum", "cherry", "apricot"],
  "STONE FRUITS": ["peach", "nectarine", "plum", "cherry", "apricot"],
  "STONE FRUIT TREES": ["peach", "nectarine", "plum", "cherry", "apricot"],
  CANEBERRY: ["raspberry", "blackberry"],
  CANEBERRIES: ["raspberry", "blackberry"],
  BRAMBLE: ["raspberry", "blackberry"],
  BRAMBLES: ["raspberry", "blackberry"],
};

// Sites that name fruit without naming a crop. A product on only these sites is counted
// and left out of the catalog. Storage sites are not in this list and are not crops.
const GENERAL_SITES = new Set([
  "BERRY FARMS",
  "BERRY FIELDS",
  "BERRY PLANTINGS",
  "BUSH FRUITS",
  "BUSHBERRIES",
  "DECIDUOUS FRUIT TREES",
  "FRUIT",
  "FRUIT TREE ORCHARDS",
  "FRUIT TREES",
  "FRUITS",
  "ORCHARD",
  "ORCHARDS",
  "SMALL FRUITS",
  "TREE FRUITS",
  "VINE FRUITS",
]);

const FRUIT_LOOKS = /\b(APPLES?|PEARS?|PEACH(ES)?|PLUMS?|CHERR(Y|IES)|GRAPES?|GRAPEFRUIT|GRAPEVINES|QUINCES?|APRICOTS?|NECTARINES?|CURRANTS?|ORCHARDS?|POME|BRAMBLES?|CANEBERR(Y|IES)|BUSHBERR(Y|IES)|VINEYARDS?|GOOSEBERR(Y|IES)|ELDERBERR(Y|IES)|BLUEBERR(Y|IES)|RASPBERR(Y|IES)|BLACKBERR(Y|IES)|STRAWBERR(Y|IES)|FRUITS?|BERR(Y|IES)|CRANBERR(Y|IES)|MULBERR(Y|IES)|CITRUS|DEWBERR(Y|IES)|BOYSENBERRIES|LOGANBERRIES|YOUNGBERRIES|OLALLIEBERRIES|OLALIEBERRIES|HUCKLEBERR(Y|IES)|JUNEBERR(Y|IES)|SERVICEBERRY|CHOKEBERRY|BARBERRY|BAYBERRY|CHOKECHERRY)\b/;

const SALT_WORDS = new Set([
  "sulfate", "sulphate", "hydrochloride", "chloride", "salt", "salts",
  "pentahydrate", "monohydrate", "dihydrate", "trihydrate", "tetrahydrate", "hexahydrate", "hydrate", "anhydrous",
  "ammonium", "sodium", "potassium", "calcium", "isopropylamine", "dimethylamine", "isopropylammonium",
  "monoammonium", "diammonium", "sesquisodium", "trimesium", "acetate", "acid", "technical",
]);

const NAME_RANK = ["ANSI", "ISO", "BSI", "Other Common", "IUPAC", "WSSA", "WASSA"];

const SIGNAL: Record<string, string> = { "1": "Danger", "2": "Warning", "3": "Caution", "0": "None" };

export type CatalogIngredient = { name: string; percent: number | null };

export type CatalogRow = {
  epaRegNo: string;
  name: string;
  otherNames: string[];
  productType: string;
  types: string[];
  activeIngredients: CatalogIngredient[];
  signalWord: string | null;
  restrictedUse: boolean | null;
  epaStatus: "active";
  crops: string[];
  problems: string[];
  epaPests: string[];
  resistanceGroups: string[];
  commonInGuides: string[];
};

export type PestSample = { pest: string; problem: string; via: string };

export type CatalogBuild = {
  products: CatalogRow[];
  unmappedFruitSites: string[];
  filesRead: string[];
  samples: PestSample[];
  generalSiteOnly: number;
};

export type PestMatch = { key: string; problem: string; via: string };

const OTHER_CROP_WORDS = new Set([
  "cucurbit", "cucurbits", "bean", "beans", "grain", "grains", "citrus", "turf", "rose", "roses", "vegetable", "vegetables",
]);

export type CatalogProblem = {
  key: string;
  problem: string;
  kind: string;
  crops: string[];
  nameWords: string[];
  otherPhrases: string[][];
};

type GroupRow = { words: string[]; squash: string; label: string };

const catalogCrops = new Set<string>(BLOCK_CROPS.filter((crop) => crop !== "other"));

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

export function wordsOf(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replaceAll("sulph", "sulf").replaceAll("aluminium", "aluminum"));
}

function stemWord(word: string): string {
  if (word === "citrus" || word.endsWith("ss")) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("s") && word.length > 3) return word.slice(0, -1);
  return word;
}

function sameStemmedPhrase(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (stemWord(left[index]) !== stemWord(right[index])) return false;
  }
  return true;
}

function containsStemmedPhrase(haystack: string[], phrase: string[]): boolean {
  if (phrase.length === 0 || phrase.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - phrase.length; start++) {
    if (sameStemmedPhrase(haystack.slice(start, start + phrase.length), phrase)) return true;
  }
  return false;
}

function outsideParentheses(name: string): string {
  return name.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

function namesAnotherCrop(pestName: string, problemWords: string[]): boolean {
  const allowed = new Set(problemWords.map((word) => stemWord(word)));
  for (const word of wordsOf(pestName)) {
    const stem = stemWord(word);
    if (!OTHER_CROP_WORDS.has(word) && !OTHER_CROP_WORDS.has(stem)) continue;
    if (!allowed.has(word) && !allowed.has(stem)) return true;
  }
  return false;
}

export function matchPest(pestName: string, problems: CatalogProblem[]): PestMatch[] {
  const allWords = wordsOf(pestName);
  const outside = wordsOf(outsideParentheses(pestName));
  const matches: PestMatch[] = [];
  for (const problem of problems) {
    if (namesAnotherCrop(pestName, problem.nameWords)) continue;
    if (containsStemmedPhrase(allWords, problem.nameWords)) {
      matches.push({ key: problem.key, problem: problem.problem, via: "problem name" });
      continue;
    }
    for (const phrase of problem.otherPhrases) {
      if (sameStemmedPhrase(outside, phrase)) {
        matches.push({ key: problem.key, problem: problem.problem, via: phrase.join(" ") });
        break;
      }
    }
  }
  return matches;
}

export function pestsListedForProblem(pestNames: readonly string[], problemKey: string, problems: CatalogProblem[]): string[] {
  const seen = new Map<string, PestMatch[]>();
  const listed: string[] = [];
  for (const pest of pestNames) {
    let matches = seen.get(pest);
    if (!matches) {
      matches = matchPest(pest, problems);
      seen.set(pest, matches);
    }
    if (matches.some((match) => match.key === problemKey)) listed.push(pest);
  }
  return listed;
}

export function epaNumberQuery(value: string): string | null {
  const text = value.trim();
  if (!/^[\d-]+$/.test(text)) return null;
  const digits = text.replaceAll("-", "");
  return digits.length >= 2 ? digits : null;
}

function containsPhrase(haystack: string[], phrase: string[]): boolean {
  if (phrase.length === 0 || phrase.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - phrase.length; start++) {
    let same = true;
    for (let offset = 0; offset < phrase.length; offset++) {
      if (haystack[start + offset] !== phrase[offset]) {
        same = false;
        break;
      }
    }
    if (same) return true;
  }
  return false;
}

export function loadProblems(csv: string): CatalogProblem[] {
  const rows = parseCsv(csv);
  const problems: CatalogProblem[] = [];
  for (const row of rows.slice(1)) {
    const [key, problem, kind, crops, other] = row;
    if (!key || !problem || !kind) continue;
    const cropList = (crops || "")
      .split(";")
      .map((crop) => crop.trim().toLowerCase())
      .filter(Boolean);
    const otherPhrases = (other || "")
      .split(";")
      .map((phrase) => wordsOf(phrase))
      .filter((phrase) => phrase.length > 0);
    problems.push({
      key: key.trim(),
      problem: problem.trim(),
      kind: kind.trim(),
      crops: cropList,
      nameWords: wordsOf(problem),
      otherPhrases,
    });
  }
  return problems;
}

function loadGroups(csv: string): GroupRow[] {
  const groups: GroupRow[] = [];
  for (const row of parseCsv(csv).slice(1)) {
    const [ingredient, group, system] = row;
    if (!ingredient || !group || !system) continue;
    const words = wordsOf(ingredient);
    if (words.length === 0) continue;
    groups.push({ words, squash: words.join(""), label: `${system.trim()} ${group.trim()}` });
  }
  groups.sort((a, b) => b.words.length - a.words.length || b.squash.length - a.squash.length);
  return groups;
}

function loadCommonNames(csv: string): string[][] {
  const names: string[][] = [];
  for (const row of parseCsv(csv).slice(1)) {
    const phrase = wordsOf(row[0] || "");
    if (phrase.length > 0) names.push(phrase);
  }
  names.sort((a, b) => b.length - a.length);
  return names;
}

function matchGroup(ingredient: string, groups: GroupRow[]): string | null {
  const words = wordsOf(ingredient);
  if (words.length === 0) return null;
  const squash = words.join("");
  let bestLength = -1;
  let labels = new Set<string>();
  for (const group of groups) {
    const exact = words.length === group.words.length && containsPhrase(words, group.words);
    const spelled = squash === group.squash;
    const salt = words.length > group.words.length && containsPhrase(words.slice(0, group.words.length), group.words)
      && words.slice(group.words.length).every((word) => SALT_WORDS.has(word));
    if (!exact && !spelled && !salt) continue;
    const size = group.words.length;
    if (size > bestLength) {
      bestLength = size;
      labels = new Set([group.label]);
    } else if (size === bestLength) {
      labels.add(group.label);
    }
  }
  if (labels.size !== 1) return null;
  return Array.from(labels)[0];
}

function formatReg(raw: string): string | null {
  if (!/^\d{11}$/.test(raw)) return null;
  const company = String(Number(raw.slice(0, 6)));
  const product = String(Number(raw.slice(6)));
  if (!/^\d+$/.test(company) || !/^\d+$/.test(product)) return null;
  return `${company}-${product}`;
}

function siteBase(description: string): string {
  const trimmed = description.trim();
  const paren = trimmed.indexOf(" (");
  return (paren === -1 ? trimmed : trimmed.slice(0, paren)).toUpperCase();
}

function pause(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function forEachLine(file: string, visit: (line: string) => void): Promise<void> {
  const stream = createReadStream(file, { encoding: "latin1" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let seen = 0;
  for await (const line of lines) {
    if (line) visit(line);
    seen += 1;
    if (seen % 5000 === 0) await pause();
  }
}

type Draft = {
  name: string;
  signalWord: string | null;
  restrictedUse: boolean | null;
  types: Set<string>;
  crops: Set<string>;
  ingredients: CatalogIngredient[];
  ingredientGroups: (string | null)[];
  pests: Set<string>;
  otherNames: Set<string>;
  generalSite: boolean;
};

export async function buildCatalogFromDirectory(dir: string, dataDir: string): Promise<CatalogBuild> {
  const problems = loadProblems(await readFile(join(dataDir, "farming-problems.csv"), "utf8"));
  const groups = loadGroups(await readFile(join(dataDir, "farming-resistance-groups.csv"), "utf8"));
  const commonNames = loadCommonNames(await readFile(join(dataDir, "farming-common-products.csv"), "utf8"));

  const siteCrops = new Map<string, readonly string[]>();
  const generalCodes = new Set<string>();
  const unmapped = new Set<string>();
  await forEachLine(join(dir, "sitename.txt"), (line) => {
    const code = line.slice(0, 9).trim();
    const base = siteBase(line.slice(9));
    const crops = SITE_CROPS[base];
    if (crops) {
      for (const crop of crops) {
        if (!catalogCrops.has(crop)) throw new Error(`Site map uses a crop that is not in the shared list: ${crop}`);
      }
      siteCrops.set(code, crops);
    } else if (GENERAL_SITES.has(base)) {
      generalCodes.add(code);
    } else if (FRUIT_LOOKS.test(base)) {
      unmapped.add(base);
    }
  });

  const pestNames = new Map<string, string>();
  await forEachLine(join(dir, "pestname.txt"), (line) => {
    const code = line.slice(0, 9).trim();
    const name = line.slice(9, 109).trim();
    if (code && name && code !== "AAAAAAA01") pestNames.set(code, name);
  });

  const chemicals = new Map<string, { display: string; rank: number; names: string[] }>();
  await forEachLine(join(dir, "chemname.txt"), (line) => {
    if (line.length < 28) return;
    const code = line.slice(0, 6).trim();
    const kind = line.slice(6, 26).trim();
    const name = line.slice(26, -1).trim();
    const display = line.slice(-1) === "Y";
    if (!code || !name) return;
    const current = chemicals.get(code) ?? { display: "", rank: 99, names: [] };
    if (!current.names.includes(name)) current.names.push(name);
    const rank = NAME_RANK.indexOf(kind);
    const useRank = !display ? 80 : rank === -1 ? 50 : rank;
    if (!current.display || useRank < current.rank) {
      current.display = name;
      current.rank = useRank;
    }
    chemicals.set(code, current);
  });

  const products = new Map<string, Draft>();
  await forEachLine(join(dir, "product.txt"), (line) => {
    if (line.length < 103) return;
    const reg = formatReg(line.slice(0, 11));
    if (!reg) return;
    const cancelled = line.slice(22, 30);
    const reason = line.slice(30, 32);
    if (cancelled !== "00000000" || reason.trim() !== "") return;
    const name = line.slice(32, 102).trim();
    if (!name) return;
    const signal = SIGNAL[line.slice(13, 14)] ?? null;
    const rup = line.slice(102, 103);
    products.set(reg, {
      name,
      signalWord: signal,
      restrictedUse: rup === "T" ? true : rup === "F" ? false : null,
      types: new Set(),
      crops: new Set(),
      ingredients: [],
      ingredientGroups: [],
      pests: new Set(),
      otherNames: new Set(),
      generalSite: false,
    });
  });

  await forEachLine(join(dir, "prodtype.txt"), (line) => {
    if (line.length < 13) return;
    const reg = formatReg(line.slice(0, 11));
    const draft = reg ? products.get(reg) : undefined;
    if (!draft) return;
    const type = TYPE_BY_CODE[line.slice(11, 13).trim().padStart(2, "0")];
    if (type) draft.types.add(type);
  });

  for (const reg of Array.from(products.keys())) {
    const draft = products.get(reg);
    if (draft && draft.types.size === 0) products.delete(reg);
  }

  await forEachLine(join(dir, "prodsite.txt"), (line) => {
    if (line.length < 20) return;
    const reg = formatReg(line.slice(0, 11));
    const draft = reg ? products.get(reg) : undefined;
    if (!draft) return;
    const siteCode = line.slice(11, 20).trim();
    const crops = siteCrops.get(siteCode);
    if (crops) {
      for (const crop of crops) draft.crops.add(crop);
    } else if (generalCodes.has(siteCode)) {
      draft.generalSite = true;
    }
  });

  let generalSiteOnly = 0;
  for (const reg of Array.from(products.keys())) {
    const draft = products.get(reg);
    if (!draft) continue;
    if (draft.crops.size > 0) continue;
    if (draft.generalSite) generalSiteOnly += 1;
    products.delete(reg);
  }

  await forEachLine(join(dir, "formula.txt"), (line) => {
    if (line.length < 24) return;
    const reg = formatReg(line.slice(0, 11));
    const draft = reg ? products.get(reg) : undefined;
    if (!draft) return;
    const code = line.slice(11, 17).trim().padStart(6, "0");
    if (!/^\d{6}$/.test(code)) return;
    const chemical = chemicals.get(code);
    const name = chemical?.display || chemical?.names[0];
    if (!name) return;
    const rawPercent = line.slice(17, 24);
    const percent = /^\d{7}$/.test(rawPercent) ? Number(rawPercent) / 10000 : null;
    let group: string | null = null;
    for (const alias of chemical?.names ?? [name]) {
      group = matchGroup(alias, groups);
      if (group) break;
    }
    draft.ingredients.push({ name, percent });
    draft.ingredientGroups.push(group);
  });

  await forEachLine(join(dir, "prodpest.txt"), (line) => {
    if (line.length < 20) return;
    const reg = formatReg(line.slice(0, 11));
    const draft = reg ? products.get(reg) : undefined;
    if (!draft) return;
    const pest = pestNames.get(line.slice(11, 20).trim());
    if (pest) draft.pests.add(pest);
  });

  await forEachLine(join(dir, "alt_prod_nm.txt"), (line) => {
    if (line.length < 82) return;
    const reg = formatReg(line.slice(0, 11));
    const draft = reg ? products.get(reg) : undefined;
    if (!draft) return;
    const kind = line.slice(81, 91).trim().toLowerCase();
    if (kind === "inactive") return;
    const alias = line.slice(11, 81).trim();
    if (alias && alias.toLowerCase() !== draft.name.toLowerCase()) draft.otherNames.add(alias);
  });

  const samples: PestSample[] = [];
  const seenSamples = new Set<string>();
  const pestMatches = new Map<string, PestMatch[]>();
  const built: CatalogRow[] = [];
  let paused = 0;

  for (const epaRegNo of Array.from(products.keys())) {
    const draft = products.get(epaRegNo);
    if (!draft) continue;
    const problemsHit = new Set<string>();
    for (const pest of Array.from(draft.pests)) {
      let matches = pestMatches.get(pest);
      if (!matches) {
        matches = matchPest(pest, problems);
        pestMatches.set(pest, matches);
      }
      for (const match of matches) {
        problemsHit.add(match.key);
        noteSample(samples, seenSamples, pest, match.problem, match.via);
      }
    }
    paused += 1;
    if (paused % 200 === 0) await pause();

    const groupLabels: string[] = [];
    let incomplete = draft.ingredients.length === 0;
    const seenGroups = new Set<string>();
    for (const label of draft.ingredientGroups) {
      if (!label) incomplete = true;
      else if (!seenGroups.has(label)) {
        seenGroups.add(label);
        groupLabels.push(label);
      }
    }
    groupLabels.sort(compareGroups);
    if (incomplete) groupLabels.push(INCOMPLETE_GROUP);

    const nameWords = wordsOf(draft.name);
    const aliasWords = Array.from(draft.otherNames).map((name) => wordsOf(name));
    let common = false;
    for (const phrase of commonNames) {
      if (containsPhrase(nameWords, phrase) || aliasWords.some((alias) => containsPhrase(alias, phrase))) {
        common = true;
        break;
      }
    }

    const types = CATALOG_TYPES.filter((type) => draft.types.has(type));
    built.push({
      epaRegNo,
      name: draft.name,
      otherNames: Array.from(draft.otherNames).sort((a, b) => a.localeCompare(b)).slice(0, 40),
      productType: packTypes(types),
      types: [...types],
      activeIngredients: draft.ingredients,
      signalWord: draft.signalWord,
      restrictedUse: draft.restrictedUse,
      epaStatus: "active",
      crops: Array.from(draft.crops).sort(),
      problems: Array.from(problemsHit).sort(),
      epaPests: Array.from(draft.pests).sort((a, b) => a.localeCompare(b)),
      resistanceGroups: groupLabels,
      commonInGuides: common ? ["Common in New England"] : [],
    });
  }

  built.sort((a, b) => a.name.localeCompare(b.name) || a.epaRegNo.localeCompare(b.epaRegNo));
  return {
    products: built,
    unmappedFruitSites: Array.from(unmapped).sort(),
    filesRead: [...EPA_FILES],
    samples,
    generalSiteOnly,
  };
}

function noteSample(samples: PestSample[], seen: Set<string>, pest: string, problem: string, via: string) {
  if (samples.length >= 500) return;
  const key = `${pest}|${problem}|${via}`;
  if (seen.has(key)) return;
  seen.add(key);
  samples.push({ pest, problem, via });
}

function compareGroups(a: string, b: string): number {
  const order = ["FRAC", "IRAC", "WSSA"];
  const ar = order.indexOf(a.split(" ")[0]);
  const br = order.indexOf(b.split(" ")[0]);
  if (ar !== br) return (ar === -1 ? 9 : ar) - (br === -1 ? 9 : br);
  return a.localeCompare(b);
}

export function pickReviewSamples(samples: PestSample[]): PestSample[] {
  const wanted = ["Apple scab", "Fire blight", "Codling moth", "Powdery mildew", "Plum curculio"];
  const picked: PestSample[] = [];
  const used = new Set<string>();
  const take = (item: PestSample) => {
    const key = `${item.pest}|${item.problem}`;
    if (used.has(key) || picked.length >= 20) return;
    used.add(key);
    picked.push(item);
  };
  for (const problem of wanted) {
    const hit = samples.find((item) => item.problem === problem && item.via === "problem name");
    if (hit) take(hit);
  }
  for (const via of ["scab", "rust", "aphid", "borer", "mildew", "mite"]) {
    const hit = samples.find((item) => item.via === via);
    if (hit) take(hit);
  }
  const rest = [...samples].sort((a, b) => a.problem.localeCompare(b.problem) || a.pest.localeCompare(b.pest));
  for (const item of rest) {
    if (picked.filter((pickedItem) => pickedItem.problem === item.problem).length >= 2) continue;
    take(item);
  }
  for (const item of rest) take(item);
  return picked;
}

export function catalogLooksComplete(build: CatalogBuild, previousCount: number): { ok: true } | { ok: false; reason: string } {
  const apples = build.products.filter((product) => product.crops.includes("apple")).length;
  if (build.products.length < 50) {
    return { ok: false, reason: `The new catalog has ${build.products.length} products, which is too small to replace the current one.` };
  }
  if (apples < 1) {
    return { ok: false, reason: "The new catalog has no apple products, so the current catalog was kept." };
  }
  if (previousCount > 0 && build.products.length * 2 < previousCount) {
    return { ok: false, reason: `The new catalog has ${build.products.length} products and the current one has ${previousCount}, so the current catalog was kept.` };
  }
  const overflow = build.products.filter((product) => product.productType.length > 30);
  if (overflow.length > 0) {
    return { ok: false, reason: `${overflow.length} products have more types than the catalog column can store, so the current catalog was kept.` };
  }
  return { ok: true };
}

const DOWNLOAD_LIMIT_MS = 5 * 60 * 1000;

export async function downloadEpaFiles(onProgress: (message: string) => void): Promise<string> {
  const dir = join(tmpdir(), `nashoba-ppis-${Date.now()}`);
  const started = Date.now();
  await mkdir(dir, { recursive: true });
  try {
    for (const name of EPA_FILES) {
      const remaining = DOWNLOAD_LIMIT_MS - (Date.now() - started);
      if (remaining <= 0) throw new Error("The EPA download took over 5 minutes, so the current catalog was kept.");
      onProgress(`Downloading ${name}.zip`);
      const response = await fetch(`https://www3.epa.gov/pesticides/PPISdata/${name}.zip`, {
        headers: { "User-Agent": "NashobaExperience farming catalog" },
        signal: AbortSignal.timeout(remaining),
      });
      if (!response.ok) throw new Error(`EPA returned ${response.status} for ${name}.zip`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const unzipped = unzipSync(bytes);
      const entry = Object.entries(unzipped).find(([file]) => file.toLowerCase().endsWith(`${name}.txt`));
      if (!entry) throw new Error(`The EPA download for ${name} did not contain the text file.`);
      if (entry[1].length < FILE_FLOOR[name]) throw new Error(`The EPA file ${name}.txt is smaller than expected.`);
      await writeFile(join(dir, `${name}.txt`), entry[1]);
      await pause();
    }
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error("The EPA download took over 5 minutes, so the current catalog was kept.");
    }
    throw error;
  }
}

export function dataDirectory(): string {
  return join(process.cwd(), "server", "data");
}
