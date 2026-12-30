# Kite Static Demo

Standalone, pure-frontend static demo bundle for Kite (designed for a dedicated domain such as `demo.kitehq.dev`).

It reuses Kite's built frontend assets from `../static` without modifying any files under `ui/`, `pkg/`, or `Makefile`, injecting a lightweight browser mock runtime (`demo-runtime.js`) that intercepts `/api/*`, `EventSource`, and `WebSocket` in memory.

## Local Usage

```bash
cd demo
pnpm install
pnpm build       # Uses existing ../static, or builds ../ui automatically if missing
pnpm preview     # Serves demo/dist on http://127.0.0.1:4173
```

To force rebuilding `../ui` before packaging the demo:

```bash
pnpm build:all
```

## Deploying to Cloudflare Pages / Vercel

- **Root directory:** repo root (or `demo/` after running `pnpm --dir ui build`)
- **Build command:** `pnpm --dir ui install && pnpm --dir ui build && pnpm --dir demo install && pnpm --dir demo build`
- **Output directory:** `demo/dist`
