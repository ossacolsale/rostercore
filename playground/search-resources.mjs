import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

export const searchModes = ["AUTO", "SINGLE", "SCENARIO"];

export function hostSearchWorkers() {
  let workers;
  try {
    workers = availableParallelism();
  } catch {
    return { workers: 1, fallback: true };
  }
  if (!Number.isSafeInteger(workers) || workers < 1) return { workers: 1, fallback: true };
  if (process.platform === "linux") {
    try {
      const cgroup = readFileSync("/proc/self/cgroup", "utf8").split("\n")
        .find((entry) => entry.startsWith("0::"))?.slice(3) ?? "/";
      let folder = path.join("/sys/fs/cgroup", cgroup);
      while (folder.startsWith("/sys/fs/cgroup")) {
        try {
          const [quota, period] = readFileSync(path.join(folder, "cpu.max"), "utf8")
            .trim().split(/\s+/).map(Number);
          if (quota > 0 && period > 0) workers = Math.min(workers, Math.ceil(quota / period));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (folder === "/sys/fs/cgroup") break;
        folder = path.dirname(folder);
      }
    } catch {
      // The process affinity remains available where cgroups are not readable.
    }
  }
  return { workers: Math.min(workers, 32), fallback: false };
}

export function searchSettings(search, mode) {
  if (mode == null || mode === "SCENARIO") return { search, fallback: false };
  if (!searchModes.includes(mode)) throw new Error("Unknown search mode.");
  const { workers, fallback } = mode === "AUTO" ? hostSearchWorkers() : { workers: 1, fallback: false };
  return { search: { ...search, workers, deterministic: workers === 1 }, fallback };
}
