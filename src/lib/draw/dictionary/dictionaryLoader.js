async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to load ${url}: ${response.status}`);
  }
  return response.json();
}

export async function loadDictionary() {
  const [sigils, signs] = await Promise.all([
    readJson(new URL("./sigils.json", import.meta.url)),
    readJson(new URL("./signs.json", import.meta.url))
  ]);

  return {
    sigils,
    signs
  };
}
