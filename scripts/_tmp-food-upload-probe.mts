import "dotenv/config";
import { pool } from "../server/db";
import { ObjectStorageService, objectStorageClient } from "../server/objectStorage";

const count = await pool.query(`SELECT COUNT(*)::int AS n FROM media_library WHERE category = 'food pics'`);
console.log("db food pics", count.rows[0].n);

const service = new ObjectStorageService();
const raw = service.getPublicObjectSearchPaths()[0];
const normalized = raw.startsWith("/") ? raw : `/${raw}`;
const parts = normalized.split("/").filter(Boolean);
const bucket = objectStorageClient.bucket(parts[0]);
const objectName = [...parts.slice(1), "food pics", "_probe.txt"].join("/");
try {
  await bucket.file(objectName).save(Buffer.from("probe"), {
    contentType: "text/plain",
    resumable: false,
    validation: false,
  });
  const [exists] = await bucket.file(objectName).exists();
  console.log("probe exists", exists);
  await bucket.file(objectName).delete({ ignoreNotFound: true });
} catch (error) {
  console.log("probe failed", error instanceof Error ? error.message : String(error));
}
await pool.end();
