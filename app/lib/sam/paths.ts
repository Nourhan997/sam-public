import fs from "node:fs";
import path from "node:path";

/**
 * Finds the project root (the folder that has sam/prompt.md and business/docs/).
 * Works from app/ (Next.js), from the repo root, or from evals/ (tester scripts).
 * SAM_ROOT can point to it directly.
 */
function findRoot(): string {
  const fromEnv = process.env.SAM_ROOT;
  const starts = fromEnv ? [fromEnv] : [process.cwd()];
  for (const start of starts) {
    let dir = path.resolve(start);
    for (let i = 0; i < 6; i++) {
      if (
        fs.existsSync(path.join(dir, "sam", "prompt.md")) &&
        fs.existsSync(path.join(dir, "business", "docs"))
      ) {
        return dir;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new Error("Sam: cannot find the project root (sam/prompt.md + business/docs/).");
}

export const ROOT_DIR = findRoot();
export const PROMPT_FILE = path.join(ROOT_DIR, "sam", "prompt.md");
/** The ONLY folder search_store_docs may read. Real path, so symlinks cannot trick the check. */
export const DOCS_DIR = fs.realpathSync(path.join(ROOT_DIR, "business", "docs"));
export const ENV_FILE = path.join(ROOT_DIR, "app", ".env.local");
