// node scripts/robot-test/run.mjs [tools.json from the connector]
// No network, no database, no AI: checks what the assistant may do without a tap.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const dir = mkdtempSync(path.join(tmpdir(), "robot-test-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const files = [...readdirSync("src/lib/robot").filter((f) => !["request.ts", "app-actions.ts"].includes(f)).map((f) => `src/lib/robot/${f}`), "scripts/robot-test/robot.test.ts", "scripts/robot-test/app-tools.test.ts"];
for (const f of files) {
  const { outputText } = ts.transpileModule(readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  const flat = outputText.replace(/from "(?:\.\/|(?:\.\.\/)+src\/lib\/robot\/|@\/lib\/ai\/)([\w-]+)"/g, 'from "./$1.mjs"');
  writeFileSync(path.join(dir, path.basename(f).replace(/\.ts$/, ".mjs")), flat);
}
writeFileSync(path.join(dir, "claude.mjs"), 'export const CLAUDE_OPUS_5_6 = "test"; export const logAiUsage = async () => {};');
await import(pathToFileURL(path.join(dir, "robot.test.mjs")).href);
await import(pathToFileURL(path.join(dir, "app-tools.test.mjs")).href);
