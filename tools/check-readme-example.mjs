// Fails if the SDK example in README.md differs from examples/src/quickstart.ts, which CI runs on a fork.
// The README block sits under <!-- quickstart --> and must equal the file between its "the SDK" markers.
import { readFileSync } from "node:fs";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const source = readFileSync(new URL("../examples/src/quickstart.ts", import.meta.url), "utf8");

const block = readme.match(/<!-- quickstart -->\s*```ts\n([\s\S]*?)```/)?.[1];
const start = source.indexOf("// ---- the SDK");
const end = source.indexOf("// ---- end of the SDK part");
if (!block) throw new Error("README.md has no ```ts block under <!-- quickstart -->.");
if (start < 0 || end < 0) throw new Error("quickstart.ts is missing its SDK markers.");
const region = source.slice(source.indexOf("\n", start) + 1, end);
if (block.trim() !== region.trim()) {
  console.error("README's SDK example differs from examples/src/quickstart.ts. Copy the region between the markers.");
  process.exit(1);
}
console.log("README SDK example matches examples/src/quickstart.ts");
