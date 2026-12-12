import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { optimizeDeps, resolveConfig } from "vite";

test("upgrading a warm Vite cache pre-bundles the collection UI with React", async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), "rpccall-vite-"));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const options = { cacheDir, logLevel: "error" };

  // Before v1.2 the lockfile already contained Radix, but the UI didn't import it.
  // Seed a React-only entry without touching the developer's cache.
  const previous = await resolveConfig({
    ...options,
    optimizeDeps: { entries: ["src/components/ui/IconButton.tsx"] },
  }, "serve");
  previous.optimizeDeps.include = previous.optimizeDeps.include.filter(id => !id.startsWith("@radix-ui/"));
  const old = await optimizeDeps(previous);
  assert.ok(old.optimized.react && !old.optimized["@radix-ui/react-dialog"]);

  // Late discovery can load a second React URL in the already mounted WebView.
  const current = await optimizeDeps(await resolveConfig(options, "serve"));
  const entries = ["react", "react-dom", "@radix-ui/react-dialog", "@radix-ui/react-popover", "@radix-ui/react-context-menu"];
  for (const id of entries) {
    assert.equal(current.optimized[id]?.browserHash, current.browserHash, `${id} missing from initial cache`);
  }
});
