import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { compressSync } from "@derodero24/comprs/next";

const INDEX_GZIP_LIMIT = 99341;
// Шаг 9: база 59620, потолок floor(59620 * 1.10) = 65582, дата 01.01.2027, коммит 3fc7c79.
const WORKSPACE_GZIP_LIMIT = 65582;
const assetsDir = path.resolve(import.meta.dirname, "../dist/assets");

function viteReportBytes(gzipSize) {
  // Vite печатает kB с точностью 0.01, отбрасывая байты ниже десятков.
  return gzipSize - (gzipSize % 10);
}

function gzipBytes(filePath) {
  const compressed = compressSync(readFileSync(filePath), {
    format: "gzip",
    level: 6,
  });
  return viteReportBytes(compressed.byteLength);
}

function findChunk(pattern) {
  const name = readdirSync(assetsDir).find((entry) => pattern.test(entry));
  if (!name) {
    throw new Error(`Не найден чанк ${pattern} в ${assetsDir}`);
  }
  return path.join(assetsDir, name);
}

const indexBytes = gzipBytes(findChunk(/^index-.*\.js$/));
const workspaceBytes = gzipBytes(findChunk(/^WorkspacePage-.*\.js$/));

console.log(`index gzip ${indexBytes}`);
console.log(`WorkspacePage gzip ${workspaceBytes}`);

let failed = false;
if (indexBytes > INDEX_GZIP_LIMIT) {
  console.error(
    `index gzip ${indexBytes} превышает потолок ${INDEX_GZIP_LIMIT}`,
  );
  failed = true;
}
if (workspaceBytes > WORKSPACE_GZIP_LIMIT) {
  console.error(
    `WorkspacePage gzip ${workspaceBytes} превышает потолок ${WORKSPACE_GZIP_LIMIT}`,
  );
  failed = true;
}
if (failed) process.exit(1);
