const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = __dirname;
const output = path.join(root, "dist");
const excluded = new Set([
  ".git",
  "node_modules",
  "dist",
  "registry-api",
  "tests",
  "README.md",
  "LEEME_PRIMERO.md",
  "ControlOptico.gs",
  "build.js",
  "package.json",
  "package-lock.json",
  "tailwind.config.cjs",
  "tailwind.input.css",
  "render.yaml",
  ".gitignore",
]);

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
  if (excluded.has(entry.name)) continue;
  fs.cpSync(path.join(root, entry.name), path.join(output, entry.name), { recursive: true });
}

const build = spawnSync(
  "tailwindcss",
  ["-c", path.join(root, "tailwind.config.cjs"), "-i", path.join(root, "tailwind.input.css"), "-o", path.join(output, "tailwind.compiled.css"), "--minify"],
  { cwd: root, stdio: "inherit" },
);

if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status || 1);
