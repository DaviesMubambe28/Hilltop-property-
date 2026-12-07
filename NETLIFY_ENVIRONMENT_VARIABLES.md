# Netlify Environment Variables

Configure variables in Netlify: **Site configuration > Environment variables**. Values marked public are also visible in browser bundles and must never contain secrets.

| Variable | Purpose | Status | Usage | Classification | Netlify location |
|---|---|---|---|---|---|
| `VITE_SUPABASE_URL` | Supabase project API URL | Required | Build-time | Public | Existing project value, `https://gqeysaqfholtxkkbvemy.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Public anonymous/publishable key | Required | Build-time | Public | Supabase publishable key or legacy anon key |
| `VITE_SITE_URL` | Canonical public site origin | Required | Build-time and sitemap validation | Public | Production: `https://www.hilltopproperties.co.zm`; preview: each preview origin only if explicitly needed |
| `VITE_WHATSAPP_NUMBER` | WhatsApp enquiry number | Optional | Build-time | Public | International digits, no `+`, spaces or punctuation |
| `VITE_GA_MEASUREMENT_ID` | Google Analytics measurement ID | Optional | Build-time | Public | Format `G-XXXXXXXXXX` |
| `VITE_PROPERTY_MANAGEMENT_URL` | Safe management destination | Optional | Build-time | Public | HTTPS URL on `hilltopproperties.co.zm` |
| `VITE_STAFF_PREVIEW` | Enables a staff preview behavior | Optional | Build-time | Public | `true` or `false` |

Supabase Edge Function secrets remain in the Supabase dashboard or Supabase CLI environment. Do not add them to Netlify:

| Secret | Supabase secret location |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Function environment |
| `RESEND_API_KEY` | Supabase Edge Function environment |
| `EMAIL_FROM` | Supabase Edge Function environment |
| `ENQUIRY_WORKER_SECRET` | Supabase Edge Function environment |
| `VIEWING_EMAIL_ENABLED` | Supabase Edge Function environment |
| `RATE_LIMIT_SECRET` | Supabase Edge Function environment |
| `PROPERTY_ALERT_CRON_SECRET` | Supabase Edge Function environment |
| `OPENAI_API_KEY` | Supabase Edge Function environment |

Netlify deployments must not receive Supabase service-role keys or SMTP/private keys.
