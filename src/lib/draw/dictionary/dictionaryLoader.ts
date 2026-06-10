import type { Dictionary, SigilEntry, SignEntry } from "../types.js";

// The fetched .json files are trusted, authored assets; we assert their shape at
// this single I/O boundary rather than validating every field at runtime.
async function readJson<T>(url: URL): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to load ${url}: ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function loadDictionary(): Promise<Required<Dictionary>> {
  const [sigils, signs] = await Promise.all([
    readJson<SigilEntry[]>(new URL("./sigils.json", import.meta.url)),
    readJson<SignEntry[]>(new URL("./signs.json", import.meta.url))
  ]);

  return {
    sigils,
    signs
  };
}
