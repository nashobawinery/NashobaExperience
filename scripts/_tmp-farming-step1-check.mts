import express from "express";
import farmingRouter from "../server/farming-routes.ts";
import { seedPlatformModules } from "../server/rbac.ts";
import { pool } from "../server/db.ts";

await seedPlatformModules();
const moduleRow = await pool.query(
  "SELECT module_key, status, icon, route_prefix FROM platform_modules WHERE module_key = 'farming'"
);
console.log("module", JSON.stringify(moduleRow.rows));
const features = await pool.query(
  "SELECT feature_key FROM module_features mf JOIN platform_modules pm ON pm.id = mf.module_id WHERE pm.module_key = 'farming' ORDER BY mf.sort_order"
);
console.log("features", features.rows.map((row: { feature_key: string }) => row.feature_key).join(","));

const app = express();
app.use(express.json());
app.use("/api/farming", farmingRouter);
const server = app.listen(0);
await new Promise<void>((resolve) => server.once("listening", () => resolve()));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;
const unsigned = await fetch(`http://127.0.0.1:${port}/api/farming/settings`);
console.log("GET", unsigned.status, await unsigned.text());
const put = await fetch(`http://127.0.0.1:${port}/api/farming/settings`, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ establishmentName: "Should not save" }),
});
console.log("PUT", put.status, await put.text());
const after = await pool.query("SELECT establishment_name FROM farm_settings WHERE id = 'default'");
console.log("still", JSON.stringify(after.rows));
server.close();
await pool.end();
