import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
writeFileSync(
  path.resolve(scriptDir, "../api-zod/src/index.ts"),
  'export * from "./generated/api";\n',
);
