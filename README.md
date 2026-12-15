# Fashion Connect

The project is organized into two main applications and a backend:

- `frontend/` — the React website, styles, and design-reference screenshots.
- `storefront/` — a standalone customer-facing fashion feed and shop pages.
- `backend/` — Supabase database SQL, migrations, security policies, and Edge Functions.

Project-wide Node dependencies and commands remain at the repository root. Start the website with `npm run dev` and create a production build with `npm run build`.

For Supabase setup and migration instructions, see [BACKEND_SETUP.md](./BACKEND_SETUP.md).

Run the standalone customer site locally with `npm run dev:storefront` and build it with `npm run build:storefront`.

## Deploy to Vercel

This repository is configured as a Vite static site for Vercel. Import the repository in Vercel and keep the project root at the repository root. The Vercel configuration builds with `npm run build` and publishes `frontend/dist`.

### Deploy as a Render Web Service

For a Render Web Service, set the root directory to the repository root, build command to `npm install && npm run build`, and start command to `npm start`. The start script serves `frontend/dist` on Render's assigned `PORT` (or port `10000` locally).

Add these environment variables in the Vercel project settings for every environment you will use:

- `VITE_SUPABASE_URL` — the Supabase project URL.
- `VITE_SUPABASE_ANON_KEY` — the Supabase publishable/anon key. This is used by the browser; never use a service-role key here.

For Render, add the same two variables in the Web Service's Environment settings. Vite embeds these public Supabase values into the frontend during the build, so set them before deploying and trigger a new deploy after changing them.

The customer storefront is deployed separately from the owner app but uses the same Supabase project and Auth accounts. Existing Fashion Connect users sign in there with their existing email and password; they do not need a second account. Create a second Vercel project from this repository and set its **Root Directory** to `storefront`; `storefront/vercel.json` builds and serves that app. Add the same two Supabase public environment variables to that project. On the owner-app Vercel project, set `VITE_STOREFRONT_URL` to the storefront's production origin (for example, `https://fashion-connect-shop.vercel.app`) and redeploy so owners' public links lead to the standalone site.

Add both production origins and `http://localhost:5173/**` plus `http://localhost:5174/**` to the Supabase Auth allowed redirect URLs. Keep the owner app as the Auth Site URL and set the storefront origin as an allowed redirect; shopper confirmation links explicitly return to the storefront. Set the Supabase Edge Function secret `APP_SITE_URL` to the owner-app origin for the owner-account deletion function. See [BACKEND_SETUP.md](./BACKEND_SETUP.md) for the database, RLS, storage, and Edge Function setup.

Before launch, verify that the required migrations, `security.sql`, and the final feature-removal migration have been applied to the intended Supabase project, then test owner sign-in, recovery links, and the main shop workflows on the deployed URL. Offline mode currently provides cached app-shell and workspace reading only: edits made offline are not queued or synchronized.
