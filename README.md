# Trinity Inventory Sandbox

Internal Trinity Bat Company billet inventory, player profile, and produced-bat workflow app.

The current build already syncs internal records into Shopify admin metaobjects through a private app connection. It is not customer-facing and does not touch the storefront theme.

## Run Locally

```sh
npm ci
npm run build
npm run serve
```

Then open `http://127.0.0.1:4177`. The production Docker image installs Python, WeasyPrint and Liberation fonts for Shopify print previews. Local PDF rendering also needs Python and WeasyPrint with its native font libraries. The PDF regression tests additionally use Poppler's `pdftotext`, `pdfinfo` and `pdffonts`.

## Complete local test setup

On macOS, install [Homebrew](https://brew.sh/) first, then run:

```sh
npm ci
npm run test:setup
npm test
```

`test:setup` installs the two packages declared in `Brewfile` without requesting upgrades to already installed packages. Homebrew supplies WeasyPrint's Python and native dependencies, including Pango. WeasyPrint is installed in a private Python environment; installing its command-line program does not make it available to Apple's system Python. The test runner selects the working environment for its own process without changing your shell or system Python.

Every `npm test` first renders a PDF through the application's renderer, reads its text and verifies embedded fonts. Missing tools, libraries or incompatible renderer APIs produce a setup error with repair instructions before the test suite starts. Run `npm run test:check` for this check alone. Test arguments are forwarded, for example `npm test -- test/production-print.test.mjs`.

On Alpine Linux, install `weasyprint font-liberation poppler-utils` with `apk`; on other Linux distributions use their corresponding packages and a compatible Python environment. See [WeasyPrint's current installation instructions](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html). CI must install these dependencies and run the full `npm test`; `npm ci` installs only JavaScript dependencies. Keep renderer upgrades deliberate and rerun the PDF tests after upgrades. A passing ordinary build alone does not verify PDF generation.

For local app serving on macOS, use the same Python environment:

```sh
PATH="$(brew --prefix weasyprint)/libexec/bin:$(brew --prefix)/bin:$PATH" npm run serve
```

Export captured Shopify customer behavior sessions:

```sh
npm run analytics:report
```

## Build Check

```sh
npm run build
```

## Stable Hosting

This repo is prepared for stable hosting on a Docker-friendly platform such as Render or Railway. The inventory app serves the React build and Express Shopify API from one container, which avoids the flaky temporary tunnel issue inside Shopify admin.

The customer behavior collector is intentionally isolated as a second Render service from the same repo. It uses `Dockerfile.analytics`, runs `server/analytics-collector.mjs`, and receives Shopify Customer Events separately from the inventory UI/API.

Required environment variables:

- `SHOPIFY_SHOP`
- `SHOPIFY_ADMIN_ACCESS_TOKEN` (inventory app only)
- `TRINITY_ANALYTICS_SHOPIFY_ADMIN_ACCESS_TOKEN` (analytics collector only; use a token from a separate Shopify custom app so analytics writes do not drain the inventory app's Admin API throttle bucket)
- `SHOPIFY_API_VERSION` (optional, defaults to `2026-01`)
- `TRINITY_ORDER_NOTIFICATION_EMAILS` (optional, comma-separated additional staff contact list for internal manual-order copies; Matt, Jeremy, Stefan, and Keith at `trinitybats.com` are always included)
- `RESEND_API_KEY` / `TRINITY_RESEND_API_KEY` (required for live sales portal email-code sign-in; also the preferred provider for internal manual-order copy emails to staff and sales reps)
- `TRINITY_INTERNAL_EMAIL_FROM` (required when using Resend, for example `Trinity Orders <orders@trinitybats.com>`)
- `TRINITY_INTERNAL_EMAIL_REPLY_TO` (optional reply-to address when using Resend)
- Manual-order attachments are uploaded to Shopify Files, linked from the production job, and included as a prominent download link in the standard internal order-copy email sent to Jeremy and the other required staff recipients. Attached orders receive the neutral `Trinity Attachment` tag; Shopify Flow uses that tag to identify them without exposing the file link to customers. The app also writes the attachment URL to the order's internal-only unstructured `trinity.internal_attachment_url` metafield. Its **Order paid** workflow sends Jeremy an internal email that inserts this Flow variable. Keep the companion **Order created** workflow for completed drafts that are created already paid, after a short wait so the app can copy the internal attachment metafields to the completed order. The app records the paid Flow email request on the production job and the order's `trinity.internal_attachment_notifications` metafield; Flow's run history is the delivery record. This works through Shopify without Resend and does not expose the file in the customer order payload. Attachments must be 20 MB or smaller. The inventory app installation and `SHOPIFY_ADMIN_ACCESS_TOKEN` must include Shopify's `write_files` Admin API access scope.
- `SHOPIFY_CURRENCY_CODE` (optional, defaults to `USD` for manual order unit-price overrides)
- Manual-order shipping is calculated from bat quantity: standard is `$15.00` for up to 3 bats, `$30.00` for 4–6 bats, and `$50.00` for 7+ bats. Fast and really-fast shipping are `$100.00` above 3 bats; otherwise they are `$50.00` and `$75.00`. Shirts do not count toward these tiers, and comped shipping remains `$0.00`.
- `TRINITY_DRAFT_SHIPPING_TITLE`, `TRINITY_DRAFT_SHIPPING_FAST_TITLE`, `TRINITY_DRAFT_SHIPPING_REALLY_FAST_TITLE`, and `TRINITY_DRAFT_SHIPPING_COMPED_TITLE` optionally customize the shipping-line titles without changing the quantity-based prices.
- `TRINITY_RUSH_PRODUCTION_TITLE` / `TRINITY_RUSH_PRODUCTION_AMOUNT` (optional, defaults to `Rush Production Surcharge` / `50.00` per bat)
- `GA4_MEASUREMENT_ID` (analytics collector only; optional, enables server-side GA4 ecommerce forwarding)
- `GA4_API_SECRET` (analytics collector only; optional, required with `GA4_MEASUREMENT_ID`)
- `TRINITY_ANALYTICS_ALLOWED_ORIGINS` (analytics collector only; optional, defaults to `*` so Shopify's pixel sandbox can deliver events reliably)

Render:

1. Create a new web service from this GitHub repo.
2. Let Render use the included `render.yaml`.
3. Add the Shopify environment variables to `trinity-billet-inventory`.
4. Add `SHOPIFY_SHOP`, `TRINITY_ANALYTICS_SHOPIFY_ADMIN_ACCESS_TOKEN`, and optional GA4 environment variables to `trinity-analytics-collector`.
5. Deploy and copy the public `onrender.com` URLs.
6. Update the Shopify app URLs in Dev Dashboard to the inventory host.

For the analytics token, create a second Shopify custom app or app installation with only the Admin API access the collector needs. Do not paste the inventory app's `SHOPIFY_ADMIN_ACCESS_TOKEN` into `TRINITY_ANALYTICS_SHOPIFY_ADMIN_ACCESS_TOKEN`; that would keep both services on the same Shopify throttle bucket.

Railway:

1. Create a new project from this GitHub repo.
2. Railway will detect the `Dockerfile`.
3. Add the Shopify environment variables.
4. Deploy and copy the public Railway URL.
5. Update the Shopify app URLs in Dev Dashboard to the stable host.

## Current Workflow

- Billet intake with barcode scanning, voice-assisted parsing, species, grade, MLB-capable flag, source, knot flag, location, and notes.
- Player and trainer profiles with multiple stored bat variations.
- Produced-bat repository with model, size, billet linkage, and modifications.
- Billet cost reference data for RJ's, Great Lakes Veneer, and Champeau.
- Shopify product catalog sync for matching internal bat records to live store products.
- Separate Shopify Customer Events collector for anonymous source/session attribution, order attribution metafields, and optional GA4 ecommerce forwarding.
- Customer session export tooling for source, campaign, landing page, device, product behavior, checkout, and purchase journey reporting.

## Shopify Connection Status

- Embedded Shopify app creation is complete.
- The current blocker is replacing the temporary Cloudflare quick tunnel with a stable public host so writes inside the embedded admin app are reliable.
- Once the hosted URL is live, update the embedded app URL and redirect URLs in Shopify Dev Dashboard and redeploy the app version.
