import "dotenv/config";
import { existsSync } from "fs";
import path from "path";

const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS || "";
const cleaned = raw.replace(/^["']|["']$/g, "");
console.log("absolute", path.isAbsolute(cleaned));
console.log("exists as given", existsSync(raw));
console.log("exists cleaned", existsSync(cleaned));
console.log("exists from repo", existsSync(path.resolve(process.cwd(), cleaned)));
console.log("basename", path.basename(cleaned));
