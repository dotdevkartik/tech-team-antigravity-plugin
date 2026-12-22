import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle the MCP server into a single self-contained CJS file
await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: path.join(distDir, 'server.cjs'),
  sourcemap: false,
  minify: false,
});

// 2. Bundle the browser UI script (including @modelcontextprotocol/ext-apps)
const uiResult = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'ui.ts')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['chrome120', 'edge120', 'firefox120', 'safari17'],
  write: false,
  minify: true,
});

const bundledJs = uiResult.outputFiles[0].text;
const templateHtml = fs.readFileSync(path.join(__dirname, 'src', 'template.html'), 'utf8');
const finalHtml = templateHtml.replace('/*__UI_BUNDLE__*/', () => bundledJs);

fs.writeFileSync(path.join(distDir, 'app.html'), finalHtml, 'utf8');

const serverKb = (fs.statSync(path.join(distDir, 'server.cjs')).size / 1024).toFixed(1);
const htmlKb = (fs.statSync(path.join(distDir, 'app.html')).size / 1024).toFixed(1);
console.log(`Built dist/server.cjs (${serverKb} KB) and dist/app.html (${htmlKb} KB)`);
