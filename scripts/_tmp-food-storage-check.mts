import "dotenv/config";

const keys = [
  "GOOGLE_APPLICATION_CREDENTIALS",
  "PUBLIC_OBJECT_SEARCH_PATHS",
  "PRIVATE_OBJECT_DIR",
  "DEFAULT_OBJECT_STORAGE_BUCKET_ID",
  "REPL_ID",
];
for (const key of keys) {
  const value = process.env[key];
  console.log(key, value ? "set" : "missing");
}
if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  const { existsSync } = await import("fs");
  console.log("credentials file exists", existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS));
}
