import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildCatalogFromDirectory, epaNumberQuery, loadProblems, matchPest } from "./farming-catalog-epa";

function reg(n: number): string {
  return `000001${String(n).padStart(5, "0")}`;
}

function productLine(n: number, name: string): string {
  return `${reg(n)}0032020010100000000  ${name.padEnd(70).slice(0, 70)}F`;
}

test("pest words, antibiotic and growth-regulator types, stored sites, and EPA-number search", async () => {
  const root = await mkdtemp(join(tmpdir(), "farm-catalog-"));
  const epa = join(root, "epa");
  const data = join(root, "data");
  await mkdir(epa);
  await mkdir(data);
  const problems = [
    "key,problem,kind,crops,other_words",
    "apple_scab,Apple scab,disease,apple,scab",
    "peach_scab,Peach scab,disease,peach,scab",
    "aphid,Aphid,insect or mite,apple,aphid",
    "beetle,Beetle,insect or mite,apple,beetle",
    "fruit_fly,Fruit fly,insect or mite,cherry,fly",
    "cedar_apple_rust,Cedar apple rust,disease,apple,rust",
    "european_red_mite,European red mite,insect or mite,apple,mite",
    "angular_leaf_spot,Angular leaf spot,disease,strawberry,",
    "rose_chafer,Rose chafer,insect or mite,grape,",
  ].join("\n");
  await writeFile(join(data, "farming-problems.csv"), problems);
  await writeFile(join(data, "farming-resistance-groups.csv"), "active_ingredient,group,system,older_label_group\n");
  await writeFile(join(data, "farming-common-products.csv"), "name,type,resistance_group_from_guide,crops_in_guide,source\n");

  const pests: [string, string][] = [
    ["APPLESCAB", "APPLE SCAB (VENTURIA INAEQUAILIS)"],
    ["JUSTSCAB1", "SCAB"],
    ["APHIDS001", "APHIDS"],
    ["BEETLES01", "BEETLES"],
    ["FRUITFLY1", "FRUIT FLIES"],
    ["CUCURSCAB", "SCAB OF CUCURBITS"],
    ["WHITERUST", "WHITE RUST"],
    ["CLOVERMIT", "CLOVER MITE"],
    ["BEANSPOT1", "ANGULAR LEAF SPOT (BEAN)"],
    ["LEAFSPOT1", "ANGULAR LEAF SPOT"],
    ["ROSECHAF1", "ROSE CHAFER"],
  ];
  await writeFile(join(epa, "pestname.txt"), pests.map(([code, name]) => code + name).join("\n"));
  await writeFile(join(epa, "sitename.txt"), [
    "APPLE0001APPLES",
    "STORED001STORED APPLES",
    "FRUITTREEFRUIT TREES",
  ].join("\n"));

  const rows = [
    [1, "ORCHARD SPRAY", "27", ["APPLE0001"], ["APPLESCAB", "JUSTSCAB1", "APHIDS001", "BEETLES01", "FRUITFLY1", "LEAFSPOT1", "ROSECHAF1"]],
    [2, "STORED ONLY", "27", ["STORED001"], []],
    [3, "ANTIBIOTIC SPRAY", "06", ["APPLE0001"], []],
    [4, "IGR SPRAY", "32", ["APPLE0001"], []],
    [5, "GENERAL ONLY", "27", ["FRUITTREE"], []],
    [6, "APPLE AND GENERAL", "27", ["APPLE0001", "FRUITTREE"], []],
    [7, "REJECTED PESTS", "27", ["APPLE0001"], ["CUCURSCAB", "WHITERUST", "CLOVERMIT", "BEANSPOT1"]],
    [8, "CAPTAN 80", "27", ["APPLE0001"], []],
    [9, "2,4-D", "34", ["APPLE0001"], []],
  ] as const;
  await writeFile(join(epa, "product.txt"), rows.map(([n, name]) => productLine(n, name)).join("\n"));
  await writeFile(join(epa, "prodtype.txt"), rows.map(([n, , type]) => `${reg(n)}${type}`).join("\n"));
  await writeFile(join(epa, "prodsite.txt"), rows.flatMap(([n, , , sites]) => sites.map((site) => `${reg(n)}${site}`)).join("\n"));
  await writeFile(join(epa, "prodpest.txt"), rows.flatMap(([n, , , , pestCodes]) => pestCodes.map((code) => `${reg(n)}${code}`)).join("\n"));
  await writeFile(join(epa, "formula.txt"), "");
  await writeFile(join(epa, "chemname.txt"), "");
  await writeFile(join(epa, "alt_prod_nm.txt"), "");

  try {
    const loaded = loadProblems(await readFile(join(data, "farming-problems.csv"), "utf8"));
    const keys = (name: string) => matchPest(name, loaded).map((match) => `${match.key}:${match.via}`).sort();
    assert.deepEqual(keys("APPLE SCAB (VENTURIA INAEQUAILIS)"), ["apple_scab:problem name"]);
    assert.deepEqual(keys("SCAB"), ["apple_scab:scab", "peach_scab:scab"]);
    assert.deepEqual(keys("APHIDS"), ["aphid:problem name"]);
    assert.deepEqual(keys("BEETLES"), ["beetle:problem name"]);
    assert.deepEqual(keys("FRUIT FLIES"), ["fruit_fly:problem name"]);
    assert.deepEqual(keys("MITES"), ["european_red_mite:mite"]);
    assert.deepEqual(keys("SCAB OF CUCURBITS"), []);
    assert.deepEqual(keys("WHITE RUST"), []);
    assert.deepEqual(keys("CLOVER MITE"), []);
    assert.deepEqual(keys("ANGULAR LEAF SPOT (BEAN)"), []);
    assert.deepEqual(keys("ANGULAR LEAF SPOT"), ["angular_leaf_spot:problem name"]);
    assert.deepEqual(keys("ROSE CHAFER"), ["rose_chafer:problem name"]);

    assert.equal(epaNumberQuery("captan 80"), null);
    assert.equal(epaNumberQuery("2,4-D"), null);
    assert.equal(epaNumberQuery("100-1602"), "1001602");

    const build = await buildCatalogFromDirectory(epa, data);
    const byName = new Map(build.products.map((product) => [product.name, product]));
    assert.equal(byName.has("STORED ONLY"), false);
    assert.equal(byName.has("GENERAL ONLY"), false);
    assert.equal(build.generalSiteOnly, 1);
    assert.deepEqual(byName.get("ANTIBIOTIC SPRAY")?.types, ["bactericide"]);
    assert.deepEqual(byName.get("IGR SPRAY")?.types, ["insecticide"]);
    assert.ok(byName.get("APPLE AND GENERAL")?.crops.includes("apple"));
    assert.equal(byName.get("REJECTED PESTS")?.problems.length, 0);
    const orchard = byName.get("ORCHARD SPRAY");
    assert.ok(orchard);
    assert.deepEqual(orchard.problems, [
      "angular_leaf_spot",
      "aphid",
      "apple_scab",
      "beetle",
      "fruit_fly",
      "peach_scab",
      "rose_chafer",
    ]);
    assert.equal(byName.get("CAPTAN 80")?.name, "CAPTAN 80");
    assert.equal(byName.get("2,4-D")?.name, "2,4-D");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
