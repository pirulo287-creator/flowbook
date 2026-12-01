This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Install the locked dependencies before running the app:

```bash
npm ci
```

Copy `.env.example` to `.env` and fill in the required values for your environment. Do not share or commit `.env`.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

When sharing or archiving the source project, exclude `node_modules`, `.next`, and `.env`. Dependencies are restored with `npm ci`; Next.js regenerates its build cache.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Admin and barber access

The customer booking portal is `/b/<slug>` and can be installed as a PWA. The management panel is available at `/admin/dashboard`; the separate barber portal is `/barbero`. Both use the `/admin` sign-in page. Barbers sign in using the name and password assigned by the owner; administrator sign-in continues to use email and password. Public registration is disabled at both `/admin/register` and the setup API; create accounts through the owner-managed dashboard only. Owners can add, deactivate/reactivate, and assign JPG/PNG/WebP/AVIF photos (up to 2 MB) to barbers from the dashboard; deactivation preserves appointment history. Services can be removed from the booking catalog and reactivated without affecting existing appointments. The booking page presents barbers in a horizontal carousel with photos displayed 15% shorter. Barbers only see their own appointments and receipt files, can manage their payment details, view their appointment and available-turn schedule, and block their own working hours. While a barber has the panel open, it checks for appointment events every 30 seconds and shows a notification when a client books, reschedules or cancels, or the owner changes appointment/payment status.

For local development only, add `FLOWBOOK_DEV_ADMIN_BYPASS=true` to `.env` to open the existing shop's admin panel without signing in. The `npm run dev` script binds to `127.0.0.1`, and the bypass also checks for a loopback hostname and `NODE_ENV=development`; it does not work in production. After using “Cambiar de cuenta”, the sign-in page offers a local-only button to restore access to the existing shop. If the database has multiple shops, also set `FLOWBOOK_DEV_ADMIN_SHOP_ID` to the intended shop ID.

Before starting the app:

1. Set `DATABASE_URL` to the PostgreSQL connection string.
2. Set `AUTH_SECRET` to a unique random value of at least 32 characters.
3. Apply the admin setup flag and barber login fields to PostgreSQL. From the `app` folder, run:

   ```bash
   npm run db:apply-admin-migration
   ```

4. Apply the barber availability-block table required by booking and the dashboard:

   ```bash
   npm run db:apply-barber-blocks-migration
   ```

Generate the `AUTH_SECRET` value with Node.js, for example:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Remove `FLOWBOOK_SETUP_KEY` from the environment if it was previously configured; registration no longer uses it. Keep `AUTH_SECRET` configured; rotating it invalidates active sessions.

The dashboard supports daily and weekly appointment views, payment verification, appointment status updates, barber availability blocks, service creation, editing (name, description, duration, and price), and removal/reactivation of services and barbers without deleting appointment history. Clients can select multiple services for one appointment; total price and duration are combined for the deposit, payment, and availability check. Currency settings and a 50%-100% deposit selector in 10% increments are also available. Owners can configure the default deposit percentage; clients can choose their own percentage for each transfer from the same options, and that choice is saved with the payment. Owners can set each barber's transfer phone, ID, bank, and separate WhatsApp number (include the country code). The barber dashboard shows a reservation receipt with client details, payment method, paid amount, and remaining balance; a WhatsApp action opens a prefilled message for the barber to review and send. Clients can select transfer (with the selected barber's copyable payment details and optional receipt) or cash (full service price due on arrival, no receipt required). Cash appointments are confirmed immediately and remain marked unpaid until the owner records the cash payment. Service prices use USD as their base. Owners can set payments to USD or Bs. and maintain the Bs-per-USD rate; each new appointment records its service details, price, payment currency, and exchange rate so later edits do not change existing appointments. Apply the database migrations before using these features.

Owners can set the shop address and mark its exact coordinates in the dashboard's map picker. The booking page opens Google Maps directions to those coordinates. Apply the coordinate migration before deploying this feature:

```bash
npm run db:apply-map-location-migration
```

After applying the admin and barber-block migrations, apply the currency and historical-price migration:

```bash
npm run db:apply-currency-migration
```

## Appointment push reminders

The PWA can send opt-in push reminders to the client device used after booking and to a barber's signed-in device. The recipient must allow notifications on that device. Web Push uses the device/browser's default notification sound; browsers do not provide a reliable way for a website to select a custom sound.

Configure these server environment variables:

- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`: generate once with `npx web-push generate-vapid-keys` and keep the private key secret.
- `VAPID_SUBJECT`: a contact URI such as `mailto:admin@example.com`.
- `CRON_SECRET`: a long random secret used to authorize the scheduled request.

Apply the subscription and delivery tables from the `app` folder:

```bash
npm run db:apply-push-reminders-migration
```

Configure the hosting provider's scheduler to request `GET /api/cron/appointment-reminders` every minute with the header `Authorization: Bearer <CRON_SECRET>`. The endpoint sends reminders one hour before and at the appointment time, using `America/Caracas`. Delivery records prevent duplicate notices, including after a reschedule. The client can enable reminders on the booking confirmation screen; a barber can enable them from their barber dashboard. Without a configured scheduler and VAPID keys, push reminders are not sent.

Add the per-barber transfer and WhatsApp details columns before configuring payment details or loading public booking data. This idempotent migration can be rerun to add the WhatsApp field if needed:

```bash
npm run db:apply-barber-payment-details-migration
```

Store the percentage each customer selects on new payments:

```bash
npm run db:apply-payment-deposit-percentage-migration
```

Create the appointment-service relation and preserve the existing single-service appointments before enabling multiple service selections:

```bash
npm run db:apply-appointment-services-migration
```

Create the appointment event table used to notify barbers about new bookings and changes:

```bash
npm run db:apply-appointment-events-migration
```

## Production deployment on Vercel

One Next.js deployment serves all three experiences and connects them to the same PostgreSQL database:

- Customer PWA: `/b/<slug>`
- Owner panel: `/admin/dashboard`
- Barber panel: `/barbero`

Before deploying, configure these variables in the Vercel project's **Production** environment. Never commit or paste secrets into source files:

- `DATABASE_URL`: production PostgreSQL connection string.
- `AUTH_SECRET`: unique random secret of at least 32 characters.
- `NEXT_PUBLIC_APP_URL`: the final HTTPS production origin, without a trailing slash.
- `FLOWBOOK_DEV_ADMIN_BYPASS`: `false`.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and `CRON_SECRET`: required for push reminders.

Apply the database migrations to the production database before directing customers to the site. Review the existing migration scripts and run any that are still pending; do not point production at a development database. Deploy a Preview first when possible, verify customer booking and both sign-in roles, then promote to Production.

To replace the owner login for the single barber shop with a generated administrator credential, run this once from the `app` directory. Vercel does not allow sensitive production variables to be pulled by its CLI, so obtain the Production `DATABASE_URL` from the database provider's dashboard and enter it at the private prompt below. The script refuses to continue unless exactly one shop exists, stores only a scrypt password hash, and prints the generated password once:

```powershell
$env:DATABASE_URL = Read-Host "Production DATABASE_URL"
$env:FLOWBOOK_ADMIN_BOOTSTRAP_TARGET = "production"
$env:FLOWBOOK_ADMIN_REPLACE_OWNER = "true"
$env:FLOWBOOK_ADMIN_EMAIL = "admin@admin.com"
try {
  npm run db:bootstrap-admin
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:FLOWBOOK_ADMIN_BOOTSTRAP_TARGET -ErrorAction SilentlyContinue
  Remove-Item Env:FLOWBOOK_ADMIN_REPLACE_OWNER -ErrorAction SilentlyContinue
  Remove-Item Env:FLOWBOOK_ADMIN_EMAIL -ErrorAction SilentlyContinue
}
```

Save the printed password securely; the previous owner email and password will no longer work. Then sign in at `/admin`. Do not paste the production database URL into chat or commit it to the repository.

The reminder endpoint must run once per minute for the requested one-hour and at-time notifications. Vercel Hobby cron jobs are limited to once per day; use Vercel Pro or a separate scheduler capable of per-minute requests. Configure the scheduler to call `/api/cron/appointment-reminders` with `Authorization: Bearer <CRON_SECRET>`.

The customer PWA and two Android Trusted Web Activity (TWA) apps use the same production backend and database. The customer PWA opens `/b/barberia-imperio`; update `start_url` in `src/app/manifest.ts` if the shop slug changes. The TWA configuration templates are in `android-admin/twa-manifest.json` and `android-barbero/twa-manifest.json`; they open `/admin` and `/barbero` respectively. The current domain in those templates is `flowbook-source-light.vercel.app`. Update it in both files if the production domain changes. Install the admin and barber TWAs on their respective phones: TWA apps on the same phone and origin use the browser's shared session storage.

To generate the two Android projects, install Bubblewrap and the Android build tools (or let Bubblewrap install them), then run from the `app` folder:

```bash
npx @bubblewrap/cli init --manifest=https://flowbook-source-light.vercel.app/manifest.webmanifest --directory=android-admin/project
npx @bubblewrap/cli init --manifest=https://flowbook-source-light.vercel.app/manifest.webmanifest --directory=android-barbero/project
```

In the prompts, use the matching package ID, start URL, app name, and signing-key alias from each template. Then run `npx @bubblewrap/cli build` from each generated `project` folder. Keep the two signing keystores private and back them up; losing a signing key prevents publishing updates to that APK. After generating each signing certificate, publish both package IDs and SHA-256 fingerprints together in `public/.well-known/assetlinks.json` so Android can verify the TWA domain. Do not distribute the APKs until this file is deployed and both sign-in roles and booking flows work on the production domain.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
