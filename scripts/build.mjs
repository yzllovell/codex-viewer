import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle self-contained single-file MCP App HTML
const uiResult = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'app.ts')],
  bundle: true,
  metafile: true,
  absWorkingDir: root,
  write: false,
  format: 'esm',
  target: ['es2022'],
  minify: true,
});

const jsCode = uiResult.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const cssCode = fs.readFileSync(path.join(root, 'src', 'app.css'), 'utf8');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codex Viewer</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="root"></div>
  <script type="module">${jsCode}</script>
</body>
</html>`;

fs.writeFileSync(path.join(distDir, 'app.html'), html, 'utf8');
console.log(`Built dist/app.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);

// 2. Bundle self-contained single-file MCP Server (zero runtime node_modules needed)
const serverResult = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'server.mjs')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  metafile: true,
  absWorkingDir: root,
  platform: 'node',
  format: 'esm',
  target: ['node22'],
  external: ['node:*'],
  banner: {
    js: `import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);`,
  },
  minify: false,
});

const serverSize = fs.statSync(path.join(distDir, 'server.mjs')).size;
console.log(`Built dist/server.mjs (${(serverSize / 1024).toFixed(1)} KiB)`);

// Keep redistribution notices synchronized with the packages that contribute bytes.
const packageDirs = new Set();
for (const result of [uiResult, serverResult]) {
  for (const output of Object.values(result.metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (!bytesInOutput) continue;
      const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
      if (match) packageDirs.add(match[1]);
    }
  }
}
const sections = ['Third-party software included in the Codex Viewer bundles'];
for (const dir of [...packageDirs].sort()) {
  const packageDir = path.join(root, dir);
  const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const notices = fs.readdirSync(packageDir).filter(name => /^(licen[cs]e|copying|notice)([.-]|$)/i.test(name)).sort();
  if (!notices.length) throw new Error('Missing license file for ' + pkg.name);
  sections.push(pkg.name + ' ' + pkg.version);
  for (const name of notices) sections.push(fs.readFileSync(path.join(packageDir, name), 'utf8').replace(/[ \t]+$/gm, '').trim());
}
fs.writeFileSync(path.join(distDir, 'THIRD-PARTY-NOTICES.txt'), sections.join('\n\n') + '\n');
