# Pages on Cloudflare (no laptop needed)

The static pages run on Cloudflare's free hosting, as Workers that serve files
only (Cloudflare Pages now lives inside Workers). They stay up when the PC is
off; only `app.vormir.space` and the sites and apps under it need the PC.

| Folder | Address | Files |
|---|---|---|
| `landing/` | `vormir.space` | `deploy/vercel/petrova` |
| `cosmos/` | `cosmos.vormir.space` | `deploy/vercel/cosmos` |

## Publish

Once: `npm install -g wrangler`, then `wrangler login` and click Authorize.
Then, from the folder:

```
cd deploy/cloudflare/cosmos
wrangler deploy
```

Each folder's `_headers` sets the security headers. `.assetsignore` keeps
`vercel.json` off the site.

A custom domain needs its name free of other DNS records. A specific name
like `cosmos` wins over the `*.vormir.space` wildcard that leads to the PC.
`vormir.space` itself first needs the registrar's old parking A records
deleted in the Cloudflare dashboard (DNS, Records).
