import { invoke } from "@tauri-apps/api/core";
import { parseCatalog, type CatalogEntry } from "./snippetCatalog";

const CACHE_ID = "__meta__";
const CACHE_FILE = "snippet-catalog.json";

async function readCache(): Promise<string> {
  return invoke<string>("plugin_read_file", { id: CACHE_ID, filename: CACHE_FILE });
}

export interface CatalogResult {
  entries: CatalogEntry[];
  fromCache: boolean;
}

/** The community catalogue lived on the old project. Only a previously saved copy is read. */
export async function fetchCatalog(): Promise<CatalogResult> {
  return { entries: parseCatalog(await readCache()), fromCache: true };
}
