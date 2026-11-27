import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_SEED, generateCatalog } from "@affiliate/shared";

const catalog = generateCatalog(CATALOG_SEED);
const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalog.json");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`wrote ${catalog.products.length} products and ${catalog.kols.length} kols to ${target} (seed ${catalog.seed})`);
