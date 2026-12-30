import { execSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const demoDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(demoDir, '..')
const staticDir = path.join(repoRoot, 'static')
const distDir = path.join(demoDir, 'dist')

const forceBuildUI = process.argv.includes('--build-ui')

if (forceBuildUI || !existsSync(path.join(staticDir, 'index.html'))) {
  console.log('[kite-demo] Building Kite frontend into static/...')
  execSync('pnpm --dir ui build', { cwd: repoRoot, stdio: 'inherit' })
}

rmSync(distDir, { recursive: true, force: true })
mkdirSync(distDir, { recursive: true })
cpSync(staticDir, distDir, { recursive: true })

await build({
  entryPoints: [path.join(demoDir, 'src', 'demo-runtime.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(distDir, 'demo-runtime.js'),
  logLevel: 'info',
})

const indexHtmlPath = path.join(distDir, 'index.html')
let html = readFileSync(indexHtmlPath, 'utf8')

// Standalone domain root: resolve __KITE_BASE__ to empty string.
html = html.replaceAll('__KITE_BASE__', '')

// Inject demo-runtime.js synchronously before Kite's app scripts load.
const runtimeTag = '    <script src="/demo-runtime.js"></script>\n'
if (html.includes('<head>')) {
  html = html.replace('<head>', `<head>\n${runtimeTag}`)
} else {
  html = `${runtimeTag}${html}`
}

// Set demo title while keeping Kite's clean look.
html = html.replace('<title>Kite</title>', '<title>Kite — Live Demo</title>')
writeFileSync(indexHtmlPath, html, 'utf8')

// SPA fallback files & embed security headers for Cloudflare Pages / Netlify / Vercel.
// Note: omit 404.html so Cloudflare Pages serves SPA routes with HTTP 200.
writeFileSync(path.join(distDir, '_redirects'), '/* /index.html 200\n', 'utf8')
writeFileSync(
  path.join(distDir, '_headers'),
  `/*\n  Content-Security-Policy: frame-ancestors 'self' https://kitehq.dev https://*.kitehq.dev https://*.pages.dev http://localhost:* http://127.0.0.1:*\n`,
  'utf8'
)
writeFileSync(
  path.join(distDir, 'vercel.json'),
  JSON.stringify(
    {
      rewrites: [{ source: '/(.*)', destination: '/index.html' }],
    },
    null,
    2
  ) + '\n',
  'utf8'
)

console.log(`[kite-demo] Static demo bundle ready at ${distDir}`)
