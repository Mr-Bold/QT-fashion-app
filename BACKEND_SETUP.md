# Supabase Backend Setup

This project keeps the React website in `frontend/` and the Supabase backend in `backend/`. The database schema is in `backend/sql/database.sql`; row-level security and authentication setup are in `backend/sql/security.sql`.

## Which files are frontend and backend?

The folders are physically separated so it is easier to find the right files.

### Frontend — the website users see

- `frontend/src/` — React screens and behavior. `App.tsx` contains the main app, and `lib/workspace.ts` loads and saves workspace data through Supabase.
- `frontend/src/*.css` — styles for the website.
- `frontend/public/` and `frontend/src/assets/` — images and other files used by the website.
- `frontend/design-reference/` — screenshots used as visual references.
- `frontend/index.html`, `frontend/vite.config.ts`, and `frontend/tsconfig*.json` — frontend entry point and build configuration.
- `package.json` at the repository root — dependencies and commands for the frontend.
- `frontend/.env.local` — local frontend configuration. It may contain only the Supabase URL and publishable/anon key; do not commit it. Start from `frontend/.env.example`.

### Backend — data, access rules, and server-side operations

- `backend/sql/database.sql` — base database tables.
- `backend/sql/migrations/` — ordered database changes, including the multi-shop migration.
- `backend/sql/security.sql` — database access policies and signup behavior. Run it after the migrations as described below.
- `backend/supabase/functions/delete-owner-account/index.ts` — server-side owner account deletion. It uses Supabase server credentials and must never be bundled into the frontend.
- `backend/.env.local` — private local backend settings or existing Supabase CLI credentials. Do not commit it or copy secret keys into the frontend.
- Supabase project settings — authentication, database, storage, and deployed Edge Functions are configured in the Supabase dashboard or with the Supabase CLI; they do not live in `frontend/src/`.

**In short:** edit `frontend/` for screens and browser behavior; edit `backend/sql/` for database structure and permissions; edit `backend/supabase/functions/` for trusted server-side actions.

From the repository root, run `npm run dev` to start the website or `npm run build` to check and build it. Vite reads frontend variables from `frontend/.env.local`; keep backend-only secrets in the backend and Supabase secret manager.

## Configure Supabase

1. Create a Supabase project.
2. For a new project, run `backend/sql/database.sql`. Then, for both new and existing projects, run the historical migrations in order: `20261022_dashboard_backend.sql`, `20261023_customer_timeline.sql`, `20261023_measurement_presets.sql`, `20261023_measurement_history.sql`, `20261023_measurement_photos.sql`, `20261023_apprentice_management.sql`, `20261024_measurement_billing.sql`, `20261025_apprentice_portal.sql`, `20261026_task_page_workflow.sql`, `20261027_multi_shop_accounts.sql`, `20261028_qt_fashion_app_brand.sql`, `20261029_apprentice_deletion.sql`, `20261030_customer_history_deletion.sql`, `20261031_cloth_gallery.sql`, and `20261101_owner_account_deletion.sql` from `backend/sql/migrations/`. Run `backend/sql/security.sql`, then run `20261102_remove_apprentice_tasks.sql` last.

   **Warning:** `20261102_remove_apprentice_tasks.sql` permanently deletes all apprentice Auth accounts and profiles, apprentice training records, tasks, task history, task reviews, task attachments, and task notifications. Back up the project first and apply it only to the intended Supabase project. This repository does not run the migration against your hosted project automatically. Also delete any previously deployed `apprentice-access` Edge Function from the Supabase project; removing its source here does not remove a deployed function.

   Do not run `backend/sql/security.sql` before the multi-shop migration: it defines tenant-scoped policies that rely on the ownership columns and helper functions added by that migration. The multi-shop migration assigns legacy rows automatically only when there is exactly one active owner; it stops if existing rows cannot be safely attributed.
3. In Supabase Authentication settings, enable email/password sign-in. Set the Auth **Site URL** to your deployed app's exact public origin (for example, `https://your-app.vercel.app` or your Render URL), then add that origin and the local URL `http://localhost:5173/**` to the allowed redirect URLs. Sign-up confirmation and password-reset links return to the origin where the request was made. Configure email delivery for account invitations and recovery if your Supabase project requires it.
4. Copy `frontend/.env.example` to `frontend/.env.local` and fill in the project URL and publishable key from the Supabase project settings:

```powershell
Copy-Item frontend/.env.example frontend/.env.local
```

5. Restart Vite after editing `frontend/.env.local`.
6. Create an account through the app's sign-up form. Every self-registered account becomes the owner of a separate, private shop.

7. Deploy the owner-verified Edge Function and configure the app's public URL:

```powershell
supabase --workdir backend functions deploy delete-owner-account
supabase --workdir backend secrets set APP_SITE_URL=https://your-app.example.com
```

Set `APP_SITE_URL` to the same exact deployed origin used for the Auth Site URL. It is used by the owner-account deletion function for CORS; it is separate from the frontend's Supabase API URL.

### Help-page feedback email

The Help page lets signed-in users submit a 1–5 app rating, a challenge or feature suggestion, and a required calling/WhatsApp number. The `submit-app-feedback` Edge Function verifies the signed-in user, validates the submitted fields, and emails the feedback directly to `affranyanksontheobald@gmail.com`. Feedback is not stored in the app database.

1. Create a Resend account and verify a sender domain. Choose a sender address on that domain.
2. Set the provider key and sender address as Supabase Edge Function secrets (never add them to a frontend environment variable):

```powershell
supabase --workdir backend secrets set RESEND_API_KEY=your-resend-api-key FEEDBACK_FROM_EMAIL=feedback@your-verified-domain.com
```

3. Ensure `APP_SITE_URL` is set to the deployed app's exact origin as described above, then deploy the function:

```powershell
supabase --workdir backend functions deploy submit-app-feedback
```

The user-provided phone number and feedback text are sent to the specified recipient by email. Treat the resulting email as personal information and restrict access to the inbox accordingly.

### Fashion Connect Moments

Moments lets the signed-in shop owner publish photos and videos to a public page, or keep them private in Supabase Storage for a future repost. The feature uses two Supabase buckets: `owner-moments-private` for owner-only originals and `owner-moments-public` for copies intentionally published to the public page. Moving a post back to private removes its public copies, but cannot recall files already downloaded or cached by visitors. No Google OAuth or Cloudinary account is required.

Before enabling Moments:

1. Apply `backend/sql/migrations/20261216_owner_moments.sql` after `database.sql`, the existing feature migrations, `security.sql`, and `20261102_remove_apprentice_tasks.sql`. If that migration was already applied, do not run it again.
2. Apply `backend/sql/migrations/20261217_owner_moments_supabase_storage.sql` once after the first Moments migration. It creates the two buckets, configures owner-scoped Storage policies, and updates Moments to use Supabase Storage. Existing Moments media from the previous provider-based version is not copied automatically; remove those old drafts and upload the files again. If you had actually uploaded files to Google Drive or Cloudinary, remove those external copies separately; this migration cannot access those accounts.
3. Apply `backend/sql/migrations/20261218_standalone_storefront.sql` after the Storage migration. It adds the shopper role for new customer signups, public shop contact preferences, RLS-protected social interactions, and a contact inbox. Existing Fashion Connect owner accounts use the same Supabase Auth account on the storefront; they do not need to register again. The migration also broadcasts changes to publicly published Moments so connected storefronts refresh immediately. It does not expose private shop settings or private Moments drafts.
4. Apply `backend/sql/migrations/20261219_owner_moment_location.sql` after the standalone storefront migration. It adds the explicitly public shop-location field and includes it in the public shop-profile function. The owner app can still load existing profiles before this migration is applied, but the location field remains unavailable until then.
5. Set the Edge Function secret `APP_SITE_URL` to the exact deployed owner-app origin for CORS checks. You can add it in the Supabase Dashboard under **Edge Functions → Secrets**, or with the CLI:

   ```powershell
   supabase --workdir backend secrets set APP_SITE_URL=https://your-app.example.com
   ```

6. Deploy the self-contained private-post function, either from the Supabase Dashboard (**Edge Functions → Deploy new function → Via Editor**) or with the CLI:

   ```powershell
   supabase --workdir backend functions deploy moments-make-private
   ```

   For the Dashboard editor, name the function `moments-make-private` and paste the complete contents of `backend/supabase/functions/moments-make-private/index.ts`. It has no local shared-file imports. The function verifies the signed-in active shop owner before removing public files. Supabase supplies its server credentials to the function; never add a service-role key to the frontend. If you had already deployed the old Google Drive or Cloudinary Moments functions, remove those obsolete functions from the Supabase project.
7. Deploy the owner app and the standalone storefront as separate Vercel projects. For the storefront project, set its Root Directory to `storefront`; add the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` environment variables as the owner app. Set `VITE_STOREFRONT_URL` on the owner-app project to the storefront's exact public origin, then redeploy the owner app. Add both deployed origins and local `http://localhost:5173/**` and `http://localhost:5174/**` URLs to Supabase Authentication's allowed redirect URLs. Existing app users sign in on the storefront with their existing email and password; new shoppers can create an account there if needed.
8. The owner's Moments editor still works at `/moments/{page-link}` in the owner app. Copy/Visit links use `/shop/{page-link}` on the separate storefront when `VITE_STOREFRONT_URL` is configured. The first upload limits are 15 MB per photo and 100 MB per video; supported video formats are MP4, WebM, and MOV.

Run `npm run dev:storefront` to work on the customer site locally, `npm run build:storefront` to type-check/build it, and `npm run lint` to lint both apps. The storefront supports a vertical public feed, shop pages, search and hashtags, sign-in with existing owner accounts or new shopper accounts, likes, comments, follows, saved looks, share links, and owner-selected phone/WhatsApp/email/contact-form options. Contact-form messages appear in the owner's Moments inbox. Only contact details and shop locations explicitly entered on the Moments profile are made public; existing private shop phone and email values are never copied into the storefront automatically.

The private bucket is inaccessible to visitors. Public reads use narrow database functions that return only a page's public profile, published post details, and public-bucket paths; base post, media, and shop tables remain unavailable to anonymous users. Public files are intentionally accessible to anyone with their URL.

Vercel serves the app with a Content Security Policy and other security headers configured in the root `vercel.json`. The policy allows same-origin app assets, the Supabase project API/Storage/WebSocket endpoints, and the Google Fonts resources used by the UI. If you change font providers, add third-party scripts, embed external frames, or use another Supabase-compatible domain, update the policy to allow only those required sources and re-test sign-in, gallery images, and the installed PWA after deployment.

For local development, set `APP_SITE_URL` to `http://localhost:5173` in the Supabase CLI environment or Edge Function local env file. Use the exact origin that is allow-listed in Supabase Authentication redirect URLs. The function uses Supabase's server-provided URL and service-role environment variables; never add the service-role key to `frontend/.env.local`, a `VITE_` variable, or any browser-accessible setting.

Do not put a Supabase service-role key in the Vite app or `frontend/.env.local`. The browser uses only the publishable anon key; RLS is responsible for access control. The existing server credentials are kept in the ignored `backend/.env.local`; rotate any key that was previously committed or shared.

## Current Integration State

After an online visit, the production app caches its shell and the signed-in user's latest workspace snapshot in the browser for offline reading. The snapshot is stored in IndexedDB on a per-user basis and is not encrypted; use this only on a private device. Reconnecting refreshes the workspace from Supabase. Offline edits are not queued or synchronized yet, so workspace changes must be made while online. Cached private photo URLs may also expire while offline.

When a new production build is available, the installed app waits and shows an **Update now** button; clicking it activates the new service worker and reloads the app. The Help page shows green **New** labels for release highlights until the user marks them as seen. For each release with user-visible changes, update `releaseHighlightsId` and the corresponding Help-page badges in `frontend/src/App.tsx` so users can find the changed features.

Supabase sign-in/sign-up and sign-out are enabled when both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are present. Without them, the app runs in its local demo mode.

With Supabase configured, customer profiles (including private Storage photos), customer notes, measurements (including garment photos and style references) and owner-managed measurement presets (including optional default cloth prices), measurement version history, orders (including quantity and pricing breakdown), payment balances and individual payment receipts (including method, date, and optional transaction reference), and shop settings are read from and saved to Supabase. Measurement images use the existing private `customer-photos` Storage bucket.

The signed-in shop owner's fabric and style gallery is stored in the `cloth_gallery_items` table, with images in the private `cloth-gallery` Storage bucket. The migration creates the bucket and owner-only database and Storage policies. When an owner first opens an empty cloud gallery on a device that has older local gallery data, the app asks whether to import those items and photos. Customer gallery assignment history and customer garment records remain browser-local.

Shop owners can permanently delete their shop from Settings → Account & Security. This re-verifies the current password, requires typing `DELETE MY SHOP`, removes shop data and files, then deletes the owner account. Apply `20261101_owner_account_deletion.sql` and `20261102_remove_apprentice_tasks.sql`, and deploy `delete-owner-account` before using this flow. If cleanup is interrupted, the pending deletion record lets the owner retry with the same signed-in account; do not manually delete that account from Supabase Auth while a deletion is pending.

Each self-registered owner account has its own tenant. Tenant ownership is enforced by row-level security and composite foreign keys across shop records, and customer photo paths are scoped to that owner. The browser never receives the service-role key. Deleting a customer permanently removes that customer's notes, measurements, orders, payments, and stored customer and measurement photos. The customer delete confirmation warns that this cannot be undone.
