# NYC shadow-data + navigation-data delivery Worker

This Worker is the single public origin for NYC R2-backed datasets, backed by
two private buckets. It never exposes `normalized/` candidates, raw sources,
bucket listing, or write operations.

- `_shadow/**` — browser-packed `.smb` tiles and their manifest/generation
  artifacts, from `SHADOW_TILES` (`shademap-nyc-shadow-staging`), with the
  generation-root marker gating and `LEGACY_GENERATIONS` grandfathering below.
- `navigation/nyc/**` — the published NYC static-streets/building-prisms
  dataset, from `NAVIGATION_DATA` (`shademap-nyc-navigation-staging`). This
  branch has none of `_shadow`'s marker/legacy machinery: its integrity chain
  is pointer → manifest → shards, verified by the browser loader against the
  manifest's SHA-256, and its producer promotes `current.json` strictly last
  after reconciling every immutable object (see
  `server/navigation-prep/README.md`).
- `tiles/hk-buildings/**` — Hong Kong LandsD building footprints as MapLibre
  vector tiles (Track K, K1), from `NAVIGATION_DATA`: the pointer, the
  generation's `manifest.json` and `tiles.json`, and `{z}/{x}/{y}.pbf` for
  z13–16 only, served uncompressed as `application/x-protobuf`.

`ALLOWED_ORIGIN` is pinned to the current deployed web app,
`https://shademapnav.vercel.app`. Change it only when the web app moves.

After authenticating the Cloudflare CLI in a terminal, create and deploy the
staging resources:

```bash
cd cloudflare/shadow-data-worker
npx wrangler login
npx wrangler r2 bucket create shademap-nyc-shadow-staging
npx wrangler r2 bucket create shademap-nyc-navigation-staging   # empty + private until navigation publishes
npx wrangler deploy
```

The Worker endpoints are:

```text
/_shadow/current.json
/_shadow/generations/nyc-<normalization-id>/manifest.json
/_shadow/generations/nyc-<normalization-id>/tiles/18-<x>-<y>.smb

/navigation/nyc/current.json
/navigation/nyc/nyc-<date>-<12-hex>/manifest.json
/navigation/nyc/nyc-<date>-<12-hex>/notices.json
/navigation/nyc/nyc-<date>-<12-hex>/streets/<cell>.json
/navigation/nyc/nyc-<date>-<12-hex>/buildings/<cell>.json

/tiles/hk-buildings/current.json
/tiles/hk-buildings/hk-bld-<date>-<12-hex>/manifest.json
/tiles/hk-buildings/hk-bld-<date>-<12-hex>/tiles.json
/tiles/hk-buildings/hk-bld-<date>-<12-hex>/<13-16>/<x>/<y>.pbf
```

`current.json` is short-cached for rollout, while generation tile objects are
immutable and cacheable for one year. Upload a complete immutable generation
first; update `current.json` only after its manifest and every tile have been
verified.

## Type regeneration

`worker-configuration.d.ts` is generated with a pinned Wrangler including the
compatibility-date runtime types, so the full R2 API contract is checked — not
just the bundle shape. The Worker has its own workerd-typed project because the
root `tsconfig` covers the browser app with DOM libs (and excludes this tree):

```bash
cd cloudflare/shadow-data-worker
npx -y wrangler@4.86.0 types
npx tsc -p tsconfig.json
```

CI enforces `wrangler@4.86.0 types --check`, the standalone `tsc -p` contract
check, and a `deploy --dry-run` compilation on every PR. None authenticates or
uploads anything.

## PR2 scope: generation roots, compact artifacts, and publication gating

PR2 keeps the v1 generation servable and adds the corrected generation
`nyc-70e3507f16d472adf5475b614a60cb16-five-borough-v2` with four new immutable
files per generation:

```text
/_shadow/generations/nyc-<normalization-id>-<suffix>/generation.json
/_shadow/generations/nyc-<normalization-id>-<suffix>/coverage.json
/_shadow/generations/nyc-<normalization-id>-<suffix>/bounds.json
/_shadow/generations/nyc-<normalization-id>-<suffix>/notices.json
```

`current.json` v2 names only `generation.json` (plus its SHA-256); the root
names the other three with path, SHA-256, and byte length. An unpromoted
generation prefix is not retrievable merely for existing: every generation
asset except a grandfathered manifest/tile requires that generation's
published `generation.json` marker (`LEGACY_GENERATIONS` lists the pre-root
v1 generation so rollback keeps serving). v1 smoke generations verify through
the R2 API directly and never need Worker serving, so full gating changes
nothing for them. No app code fetches any of these
until PR3's lazy loader, so there are still zero new browser requests:

```bash
BASE=https://shademap-nyc-shadow-staging.marcoctpolo.workers.dev
GEN=nyc-70e3507f16d472adf5475b614a60cb16-five-borough-v1
curl -fsSI -H 'Origin: https://shademapnav.vercel.app' "$BASE/_shadow/generations/$GEN/manifest.json" # 200, grandfathered
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/_shadow/generations/$GEN/coverage.json" # 404, no v1 root marker
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/_shadow/generations/$GEN/notes.txt" # 404, outside the allow-list
```

## PR1 scope: read-only staging checks, no browser consumer yet

PR1 lands this Worker and the catalog/bundle transport tested but uncalled: no
app code fetches `current.json`, tiles, or the manifest, so there are zero new
browser requests. Verify the existing staging deployment with read-only `curl`
(no `wrangler deploy`, no R2 writes, no `current.json` promotion in this PR):

```bash
BASE=https://shademap-nyc-shadow-staging.marcoctpolo.workers.dev
curl -fsSI -H 'Origin: https://shademapnav.vercel.app' "$BASE/_shadow/current.json"
curl -sS -o /dev/null -w '%{http_code}\n' -X POST "$BASE/_shadow/current.json" # 405
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/_shadow/normalized/private-object" # 404
curl -sSI -H 'Origin: http://localhost:5173' "$BASE/_shadow/current.json" # no ACAO header
```

Catalog unit tests use mocked `fetch`. A Vite same-origin dev proxy lands with
PR3, when the first lazy browser consumer exists.

## Batch uploader credentials

The uploader uses R2's S3-compatible API, not the public Worker endpoint.
Create a dedicated **R2 Object Read & Write** token scoped only to this bucket,
put its access-key id and secret in AWS Secrets Manager, and inject them into
the Batch job as `SHADE_PACK_R2_ACCESS_KEY_ID` and
`SHADE_PACK_R2_SECRET_ACCESS_KEY`. Never put
either credential in this repository, a Batch command override, or a report.

## Annual-profile delivery (A3)

The navigation allow-list also serves `profiles/index.json`, `profiles/<cell>.json` and
`profiles/<cell>.bin`. Existing single-range R2 delivery serves verified small profile pages;
`Content-Range`, `Content-Length` and `ETag` are exposed to the allowed browser origin.
Deploy this Worker and the compatible browser consumer before promoting a profile-enabled
manifest. A deployment dry-run does not activate or publish the dataset.
