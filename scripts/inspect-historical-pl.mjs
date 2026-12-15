import XLSX from "xlsx";

const file = "D:/Restaurant 365 Historical Data/Financials/Summary of Revenue and Net 2018 to 2022.xlsx";
const wb = XLSX.readFile(file, { cellStyles: true, cellFormula: true });
for (const name of ["Total Sales", "Net Profit"]) {
  const ws = wb.Sheets[name];
  console.log("\nSHEET", name, "ref", ws["!ref"]);
  const range = XLSX.utils.decode_range(ws["!ref"]);
  for (let r = range.s.r; r <= Math.min(range.e.r, 26); r++) {
    const cells = [];
    for (let c = range.s.c; c <= Math.min(range.e.c, 6); c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!cell) continue;
      const color = cell.s?.fgColor || cell.s?.font?.color || cell.s?.fill?.fgColor || "";
      const formula = cell.f ? `=${cell.f}` : "";
      cells.push(`${addr}:${cell.v}${formula}${color ? " color=" + JSON.stringify(color) : ""}`);
    }
    if (cells.length) console.log(cells.join(" | "));
  }
}
