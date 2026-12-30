import "dotenv/config";
import { readdir, readFile, stat } from "fs/promises";
import path from "path";
import { pool } from "../server/db";
import { ObjectStorageService, objectStorageClient } from "../server/objectStorage";

const ASSETS = "C:\\Users\\email\\.grok\\agent-host-daemon\\projects\\C-Code-Repository-NashobaExperience\\assets";
const CATEGORY = "food pics";

function dishName(filename: string) {
  return filename
    .replace(/\.jpg$/i, "")
    .replace(/-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "")
    .replace(/_+$/g, "")
    .replace(/___/g, " and ")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function storedName(filename: string) {
  return filename
    .replace(/-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\.jpg$)/i, "")
    .replace(/_+\.jpg$/i, ".jpg");
}

function parseObjectPath(storagePath: string) {
  const normalized = storagePath.startsWith("/") ? storagePath : `/${storagePath}`;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length < 1) throw new Error("Object storage path is not configured");
  return { bucketName: parts[0], objectPrefix: parts.slice(1).join("/") };
}

const files = (await readdir(ASSETS)).filter((name) => name.toLowerCase().endsWith(".jpg")).sort();
if (files.length !== 27) throw new Error(`Expected 27 photos, found ${files.length}`);

const service = new ObjectStorageService();
const { bucketName, objectPrefix } = parseObjectPath(service.getPublicObjectSearchPaths()[0]);
const bucket = objectStorageClient.bucket(bucketName);

const existing = await pool.query(
  `SELECT original_filename FROM media_library WHERE category = $1`,
  [CATEGORY],
);
const already = new Set(existing.rows.map((row) => row.original_filename));

let uploaded = 0;
let skipped = 0;
for (const file of files) {
  const originalFilename = storedName(file);
  if (already.has(originalFilename)) {
    skipped += 1;
    continue;
  }
  const fullPath = path.join(ASSETS, file);
  const bytes = await readFile(fullPath);
  const info = await stat(fullPath);
  const objectName = [objectPrefix, "food pics", originalFilename].filter(Boolean).join("/");
  const objectFile = bucket.file(objectName);
  await objectFile.save(bytes, {
    contentType: "image/jpeg",
    resumable: false,
    metadata: { contentType: "image/jpeg" },
  });
  const publicUrl = `https://storage.googleapis.com/${bucketName}/${objectName.split("/").map(encodeURIComponent).join("/")}`;
  const name = dishName(file);
  await pool.query(
    `INSERT INTO media_library
      (filename, original_filename, mime_type, file_size, object_path, public_url, category, description, alt_text, tags)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      originalFilename.replace(/[^a-zA-Z0-9._-]/g, "_"),
      originalFilename,
      "image/jpeg",
      info.size,
      publicUrl,
      publicUrl,
      CATEGORY,
      name,
      name,
      [CATEGORY],
    ],
  );
  uploaded += 1;
  console.log(`uploaded ${originalFilename}`);
}

const count = await pool.query(`SELECT COUNT(*)::int AS n FROM media_library WHERE category = $1`, [CATEGORY]);
console.log(JSON.stringify({ uploaded, skipped, totalInFolder: count.rows[0].n }));
await pool.end();
