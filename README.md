# Slop Art

The home of [slop-art.com](https://slop-art.com).

This repository holds the site and [The Slop Art Manifesto](MANIFESTO.md).

## Local preview

```bash
npx wrangler dev
```

## Deploy

The site is a Cloudflare Worker with static assets, served at `slop-art.com` and `www.slop-art.com`. After `wrangler login`:

```bash
npx wrangler deploy
```
