import { buildCatalogFromDirectory, pickReviewSamples, INCOMPLETE_GROUP } from "../server/farming-catalog-epa";

const dir = `${process.env.TEMP}/ppis/txt`;
const build = await buildCatalogFromDirectory(dir, "server/data");
const counts: Record<string, number> = {};
let complete = 0;
let maxType = 0;
let over = 0;
const typeSets = new Map<string, number>();
for (const product of build.products) {
  for (const crop of product.crops) counts[crop] = (counts[crop] ?? 0) + 1;
  if (!product.resistanceGroups.includes(INCOMPLETE_GROUP)) complete += 1;
  if (product.productType.length > maxType) maxType = product.productType.length;
  if (product.productType.length > 30) over += 1;
  typeSets.set(product.productType, (typeSets.get(product.productType) ?? 0) + 1);
}
const azoxy = build.products.filter((product) => product.activeIngredients.some((item) => item.name.toLowerCase() === "azoxystrobin"));
const captan = build.products.filter((product) => /\bcaptan\b/i.test(product.name) && product.commonInGuides.length > 0);
console.log("products", build.products.length);
console.log("completeGroups", complete);
console.log("maxTypeLen", maxType, "over30", over);
const appleScabFrac3 = build.products.filter((product) => product.crops.includes("apple") && product.problems.includes("apple_scab") && product.resistanceGroups.includes("FRAC 3") && !product.resistanceGroups.includes(INCOMPLETE_GROUP));
console.log("appleScabFrac3", appleScabFrac3.length);
console.log("appleScabFrac3names", appleScabFrac3.slice(0, 8).map((product) => `${product.name} ${product.epaRegNo}`).join(" | "));
console.log("azoxystrobin", azoxy.length, "withFrac11", azoxy.filter((product) => product.resistanceGroups.includes("FRAC 11")).length);
console.log("captanCommon", captan.length);
console.log("droppedAntibioticOrIgr", build.droppedAntibioticOrIgr);
console.log("counts", JSON.stringify(counts, null, 2));
console.log("typeSets");
for (const [key, count] of [...typeSets.entries()].sort((a, b) => b[1] - a[1])) console.log(count, key);
console.log("samples");
for (const sample of pickReviewSamples(build.samples)) console.log(`${sample.problem} | ${sample.via} | ${sample.pest}`);
console.log("unmapped", build.unmappedFruitSites.length);
for (const name of build.unmappedFruitSites) console.log(name);
