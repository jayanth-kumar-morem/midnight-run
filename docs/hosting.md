# Public hosting (prepared, NOT run)

Nothing in this repository is public. The commands below publish **only the static frontend**: the GitHub repo stays
private. Run them only after Jay has OK'd going public.

## What gets deployed

- `vercel.json` (repo root) builds `frontend/` with `npm ci --prefix frontend && npm run build --prefix frontend` and
  serves `frontend/dist`. The repo root is the project root because the frontend imports `../shared`.
- The production bundle targets **Sepolia** and the contract `0xE551396c3Af3051bBe59438d408e04E9f8534312`
  (`frontend/src/config.ts`). No environment variables are needed. Optional overrides: `VITE_MIDNIGHT_RUN_ADDRESS` and
  `VITE_SEPOLIA_RPC_URL` (see `frontend/src/config.ts`).
- No special headers are set. Without cross-origin isolation (COOP/COEP) the relayer SDK logs "This browser does not
  support threads" and encrypts single-threaded. Every measurement in this repo was taken that way. Adding
  `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` would enable threads, but it
  has not been tested with wallets, so it is left out.
- No key or secret is involved. The bundle contains no private key. Players use their own wallet or an in-browser
  guest wallet.

## Pre-flight (local, makes nothing public)

```sh
cd ~/o1/hackathons/zama-s5/build
npm ci --prefix frontend && npm run build --prefix frontend   # same commands Vercel runs
npx --prefix frontend vite preview --root frontend --port 4173  # open http://localhost:4173/?demo=1 and the default Sepolia mode
```

## Publish (only after Jay's OK)

Use Jay's own Vercel account (a browser login; no token is stored in the repo).

```sh
cd ~/o1/hackathons/zama-s5/build
npx vercel@latest login
npx vercel@latest link --yes --project midnight-run     # creates .vercel/ locally (git-ignored)
npx vercel@latest deploy                                # preview URL first; check it in a browser
npx vercel@latest deploy --prod                         # the public production URL
```

After publishing:

1. Open the production URL, play a solo game in demo mode (`/?demo=1`) and one on Sepolia, and check the end screen.
2. Put the URL in `README.md` (Status table) and in `../SUBMIT.md` ("Live demo").

To take it down again: `npx vercel@latest remove midnight-run --yes`.

## Alternative: GitHub Pages

Not prepared on purpose. Pages on a private repository needs a paid GitHub plan, and a Pages workflow would publish on
every push. If it is wanted later: set Vite's `base` to `/midnight-run/`, build the same way, and deploy `frontend/dist`
with `actions/deploy-pages`.
