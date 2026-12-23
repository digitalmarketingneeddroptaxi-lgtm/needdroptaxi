# Need Drop Taxi — Supabase Backend & Notification Setup Guide

## 1. Create Supabase Database Tables & RLS Policies
1. Open your Supabase project -> **SQL Editor**.
2. Paste and run the full contents of [`supabase/schema.sql`](file:///c:/Users/Pathi/Documents/needdroptaxi.com/supabase/schema.sql).
   - Creates `public.profiles` (auto-populated on user Sign Up) and `public.bookings` (with Customer Name, Mobile, Email, Address, Pickup/Drop locations, Date, Time, Vehicle Type, Model, Seats, Fare & Razorpay Payment confirmation details).

## 2. Configure Frontend Credentials
Open [`assets/supabase-config.js`](file:///c:/Users/Pathi/Documents/needdroptaxi.com/assets/supabase-config.js) and set:
- `SUPABASE_URL`: your Supabase Project URL (`https://<project-ref>.supabase.co`)
- `SUPABASE_ANON_KEY`: your Supabase `anon` public key
- `ADMIN_WHATSAPP` / `ADMIN_EMAIL`: your admin contacts

> **Note:** Before credentials are added, the site automatically runs in local-demo fallback mode (storing users & bookings in `localStorage`) so you can test the entire UI end-to-end locally.

## 3. Configure & Deploy Edge Function (Email, SMS & WhatsApp)
Deploy [`supabase/functions/send-booking-notifications/index.ts`](file:///c:/Users/Pathi/Documents/needdroptaxi.com/supabase/functions/send-booking-notifications/index.ts):

```bash
supabase functions deploy send-booking-notifications --no-verify-jwt
```

Set Edge Function secrets in Supabase Dashboard (**Edge Functions -> Secrets**) or CLI:

```bash
# Admin recipients
supabase secrets set ADMIN_EMAIL=contact@needdroptaxi.com
supabase secrets set ADMIN_PHONE=+918778495957
supabase secrets set ADMIN_WHATSAPP=+918778495957

# Email via Resend (Customer & Admin Email)
# Use "Need Drop Taxi <onboarding@resend.dev>" while testing before DNS verification,
# then switch to "Need Drop Taxi <bookings@needdroptaxi.com>" once needdroptaxi.com is verified in Resend.
supabase secrets set RESEND_API_KEY=re_xxxxxxxxx
supabase secrets set EMAIL_FROM="Need Drop Taxi <bookings@needdroptaxi.com>"

# WhatsApp via Meta WhatsApp Cloud API (or use Twilio WhatsApp vars below)
supabase secrets set WHATSAPP_ACCESS_TOKEN=EAAGxxxxxxx
supabase secrets set WHATSAPP_PHONE_NUMBER_ID=123456789012345

# SMS (and optional WhatsApp) via Twilio
supabase secrets set TWILIO_ACCOUNT_SID=ACxxxxxxxx
supabase secrets set TWILIO_AUTH_TOKEN=xxxxxxxx
supabase secrets set TWILIO_SMS_FROM=+1xxxxxxxxxx
supabase secrets set TWILIO_WHATSAPP_FROM=whatsapp:+14155238886

# Alternative Indian SMS via MSG91 (if preferred over Twilio)
# supabase secrets set MSG91_AUTH_KEY=xxxxxxxx
# supabase secrets set MSG91_TEMPLATE_ID=xxxxxxxx
```

## 4. Enable Email Auth in Supabase
1. Go to **Authentication -> Providers -> Email** and ensure **Enable Email provider** is ON.
2. Add your URLs under **Authentication -> URL Configuration -> Redirect URLs**:
   - `http://localhost:3000/login/`
   - `http://localhost:3000/my-bookings/`
   - `https://needdroptaxi.com/login/`
   - `https://needdroptaxi.com/my-bookings/`
