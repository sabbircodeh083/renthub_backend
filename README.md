# RentHub — Equipment Rental Platform (Backend)

REST API for **RentHub**, an equipment rental marketplace where customers rent equipment from verified owners, owners manage listings and rentals, and admins moderate the platform. Built with Express 5 and the official MongoDB Node.js driver, secured with Better Auth JWTs, and integrated with Stripe Checkout, imgbb image uploads (with a MongoDB storage fallback) and scheduled rental completion.

- **Live API URL:** [https://renthub-backend-tau.vercel.app](https://renthub-backend-tau.vercel.app)
- **Live frontend:** [https://renthub-frontend-chi.vercel.app](https://renthub-frontend-chi.vercel.app)
- **Frontend repository:** [sabbircodeh083/RentHub_Frontend](https://github.com/sabbircodeh083/RentHub_Frontend)

## Purpose

This service powers every data operation behind the RentHub frontend:

- Public catalogue browsing, search, filtering, sorting and pagination.
- Equipment details and favorites for signed-in users.
- Booking creation with live availability checks and automatic price calculation.
- Stripe Checkout sessions, payment verification, webhook handling and payment records.
- Owner equipment management, rental status transitions and earnings analytics.
- Admin user management, equipment approval/rejection and platform analytics.
- Scheduled job that automatically completes expired active rentals.

## Tech Stack & npm Packages

| Package | Purpose |
| --- | --- |
| `express` 5 | HTTP server and routing |
| `mongodb` 7 | Raw MongoDB driver (no ODM) |
| `jose` | Verifies Better Auth JWTs via remote JWKS |
| `cors` | Restricts browser origins |
| `dotenv` | Loads environment variables from `.env` |
| `stripe` | Stripe Checkout, sessions and webhook verification |
| `node-cron` | Local cron scheduling for expired rentals (Vercel Cron in production) |
| `nodemon` (dev) | Auto-restart during development |

## Environment Variables

Create a `.env` file (gitignored, never committed):

| Variable | Description |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `MONGODB_DB_NAME` | Database name (default `Renthub`) |
| `PORT` | Local server port (default `8000`) |
| `CLIENT_URL` | Frontend origin; used for CORS and the JWKS URL `${CLIENT_URL}/api/auth/jwks` |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_test_...` or `sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret (`whsec_...`) |
| `IMGBB_API_KEY` | imgbb API key used for image uploads (falls back to MongoDB storage if imgbb is unavailable) |
| `CRON_SECRET` | Bearer secret protecting `GET /cron/complete-rentals` on Vercel |

## Getting Started

```bash
npm install
npm run dev      # nodemon (or: npm start / node index.js)
```

The API listens on `http://localhost:8000` by default. The frontend uses Better Auth on its own domain to issue JWTs; this API fetches the public keys from `${CLIENT_URL}/api/auth/jwks`, so the frontend must be running when authenticated requests are made.

## Project Structure

```
index.js               Express app, middleware, route mounting, error handler
lib/
  analytics.js         6-month zero-filled aggregation series (Asia/Dhaka)
  bookings.js          Rental duration/total helpers, availability, status transitions
  cron.js              node-cron scheduler (non-Vercel environments)
  db.js                MongoDB client, collections and indexes
  env.js               Environment loading and CORS origins
  http.js              Async wrapper, pagination, serialization, date helpers
  stripe.js            Stripe client factory and error messages
  validate.js          Payload validation for equipment, bookings and profiles
middleware/
  auth.js              verifyToken, attachUser, requireRole helpers (verifyRenter/Owner/Admin)
routes/
  equipment.js         Public catalogue and private equipment details
  favorites.js         Customer favorites
  bookings.js          Customer booking creation, list, detail, cancel
  payments.js          Stripe Checkout, verification, webhook, finalize payment
  owner.js             Owner equipment, bookings and analytics
  admin.js             Admin users, equipment, bookings and analytics
  profile.js           Profile read/update and avatar upload proxy
  cron.js              Expired-rental completion endpoint / job logic
vercel.json            Vercel build + daily cron configuration
```

## Authentication & Roles

- Better Auth stores users in MongoDB collections `user`, `session` and `account`. User IDs are MongoDB `ObjectId`s serialized as strings.
- The frontend requests short-lived JWTs from Better Auth (JWT plugin). This API verifies them using the JWKS endpoint from the frontend and resolves the user's **fresh role from MongoDB** on every request.
- Roles: `customer`, `owner`, `admin`.
- Middleware:
  - `verifyToken` — any authenticated user.
  - `verifyRenter` / `verifyOwner` / `verifyAdmin` — require the matching role after token verification.
- Equipment details (`GET /equipment/:id`) are private and require authentication. Unapproved listings are visible only to their owner or an admin.

## Collections

| Collection | Contents |
| --- | --- |
| `user`, `session`, `account` | Better Auth identity data (role, phone and address stored on `user`) |
| `equipment` | Listings with owner info, pricing, rental type, quantity, terms, image URL and `pending`/`approved`/`rejected` status |
| `favorites` | `{ userId, equipmentId }` pairs with a unique index |
| `bookings` | Rental records with equipment/customer/owner snapshots, dates, quantity, totals, payment and booking status |
| `payments` | Successful Stripe payments with a unique `stripeSessionId` index for idempotency |

## API Reference

### Public / catalogue

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Health message |
| `GET` | `/equipment` | Public | Approved equipment with `search`, `category`, `rentalType`, `minPrice`, `maxPrice`, `available`, `sort` (`price_asc`, `price_desc`, `newest`), `page`, `limit` |
| `GET` | `/equipment/featured?limit=6` | Public | Newest approved equipment for the home page |
| `GET` | `/equipment/:id` | Signed in | Equipment details |

### Profile & favorites

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/me` | Any user | Fresh profile |
| `PATCH` | `/me` | Any user | Update name, phone, address, image |
| `GET` | `/favorites` | Customer | Favorite equipment list |
| `POST` | `/favorites` | Customer | Add favorite (`{ equipmentId }`) |
| `DELETE` | `/favorites/:equipmentId` | Customer | Remove favorite |

### Bookings & payments (customer)

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/bookings` | Customer | Create a `pending`/`unpaid` booking after availability check |
| `GET` | `/bookings/my?page&limit` | Customer | Paginated own bookings |
| `GET` | `/bookings/:id` | Customer | Single own booking |
| `PATCH` | `/bookings/:id/cancel` | Customer | Cancel `pending` or `confirmed` booking |
| `POST` | `/payments/checkout` | Customer | Create a Stripe Checkout session and return `{ url, sessionId }` |
| `GET` | `/payments/verify?session_id=` | Customer | Verify payment; marks booking paid/confirmed and records payment |
| `POST` | `/payments/webhook` | Stripe | Webhook fulfillment (raw body signature verification) |

### Owner

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/equipment` | Owner | Create equipment with status `pending` |
| `GET` | `/owner/equipment` | Owner | Own listings |
| `PATCH` | `/equipment/:id` | Owner | Update own listing (resets status to `pending`) |
| `DELETE` | `/equipment/:id` | Owner | Delete own listing and related favorites |
| `GET` | `/owner/bookings?page&limit` | Owner | Paginated bookings for own equipment |
| `PATCH` | `/owner/bookings/:id` | Owner | Update booking status (`confirmed → active/completed/cancelled`, `active → completed/cancelled`, `pending → cancelled`) |
| `GET` | `/owner/analytics` | Owner | Totals, completed rentals, earnings and 6-month series |

### Admin

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/admin/users` | Admin | Paginated user directory with `search`, `role` |
| `PATCH` | `/admin/users/:id/role` | Admin | Change user role |
| `DELETE` | `/admin/users/:id` | Admin | Delete user (not self, never the last admin) |
| `GET` | `/admin/equipment` | Admin | Paginated equipment with `search`, `status`, `category` |
| `PATCH` | `/admin/equipment/:id/status` | Admin | Approve or reject a listing |
| `PATCH` | `/admin/equipment/:id` | Admin | Edit any listing without changing status |
| `DELETE` | `/admin/equipment/:id` | Admin | Delete equipment |
| `GET` | `/admin/bookings` | Admin | Paginated rentals with `search`, `bookingStatus`, `paymentStatus` |
| `PATCH` | `/admin/bookings/:id` | Admin | Override booking status |
| `GET` | `/admin/analytics` | Admin | Users, equipment, bookings, approvals, completed rentals, revenue, 6-month charts, recent bookings |

### Uploads & cron

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/upload/image` | Public (used by authenticated forms) | Base64/data-URL image upload to imgbb, falling back to MongoDB storage (JPEG/PNG/WEBP/GIF, max 3 MB) |
| `GET` | `/uploads/:id` | Public | Serves a fallback-stored image with immutable cache headers |
| `GET`/`POST` | `/cron/complete-rentals` | `CRON_SECRET` bearer | Marks expired `active` bookings as `completed` |

> Check the exact route table in each file under `routes/` for all query parameters and response shapes.

## Booking Rules

- Dates are stored as `YYYY-MM-DD` and interpreted in the `Asia/Dhaka` timezone.
- Rental duration uses inclusive days; weekly rentals bill `ceil(days / 7)` and monthly rentals `ceil(days / 30)`.
- Total = rental price × duration units × quantity.
- Availability counts paid bookings in `confirmed` or `active` status whose date range overlaps the requested dates.
- Payment finalization is idempotent via the unique `payments.stripeSessionId` index and shared by the verify endpoint and webhook.

## Cron Job

- **Vercel:** `vercel.json` schedules `GET /cron/complete-rentals` daily at `00:05` UTC. Set `CRON_SECRET` in the Vercel project; Vercel sends it as `Authorization: Bearer <CRON_SECRET>`.
- **Local/non-Vercel:** `lib/cron.js` starts an in-process `node-cron` job when not running on Vercel.

## Deployment

Deploy with Vercel:

```bash
vercel --prod
```

Set all environment variables from the table above in the Vercel project settings. Update the frontend's `CLIENT_URL` counterpart so JWKS and CORS point to the deployed frontend domain.
