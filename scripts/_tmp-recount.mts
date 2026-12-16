import { buildCatalogFromDirectory, INCOMPLETE_GROUP } from "../server/farming-catalog-epa";

const dir = `${process.env.TEMP}/ppis/txt`;
const build = await buildCatalogFromDirectory(dir, "server/data");
const counts: Record<string, number> = {};
for (const product of build.products) {
  for (const crop of product.crops) counts[crop] = (counts[crop] ?? 0) + 1;
}
console.log("products", build.products.length);
console.log("generalSiteOnly", build.generalSiteOnly);
console.log("complete", build.products.filter((product) => !product.resistanceGroups.includes(INCOMPLETE_GROUP)).length);
console.log("counts", JSON.stringify(counts, null, 2));
const names = ["Apple scab", "Fire blight", "Codling moth", "Powdery mildew", "Plum curculio", "Brown rot", "Peach scab", "Japanese beetle"];
const picked: { pest: string; problem: string; via: string }[] = [];
const usedProblems = new Set<string>();
function take(item: { pest: string; problem: string; via: string }) {
  if (picked.length >= 30 || usedProblems.has(item.problem)) return;
  usedProblems.add(item.problem);
  picked.push(item);
}
for (const problem of names) {
  const hit = build.samples.find((item) => item.problem === problem && item.via === "problem name");
  if (hit) take(hit);
}
for (const item of build.samples) {
  if (item.via === "problem name") take(item);
  if (picked.length >= 15) break;
}
for (const pest of ["SCAB", "APHIDS", "APHIDS (EGGS)", "BORERS", "MITES", "BEETLES"]) {
  const hit = build.samples.find((item) => item.pest === pest);
  if (hit) take(hit);
}
for (const item of build.samples) {
  if (item.via !== "problem name") take(item);
}
const bad = build.samples.filter((item) => /CUCURBIT|WHITE RUST|CLOVER MITE|\bBEAN\b|CITRUS|GRAIN/.test(item.pest));
console.log("badSamples", bad.length);
console.log("samples", picked.length);
for (const sample of picked) console.log(`${sample.problem} | ${sample.via} | ${sample.pest}`);
