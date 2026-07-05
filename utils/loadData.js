import fs from "fs/promises";

export async function loadData(file_path) {
  const raw = await fs.readFile(new URL(file_path, import.meta.url), "utf-8");
  return JSON.parse(raw);
}
