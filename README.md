# Firma Tasker

Tasker za firme: kupci, stavke po danima, fakturisano / nije, prilozi (PNG/PDF), arhiva i ChatGPT asistent koji predlaže i (nakon potvrde) upisuje kupce i stavke.

- Frontend: React + Vite, hostano na GitHub Pages (`.github/workflows/deploy.yml`).
- Backend: Supabase (Postgres, Storage, Auth) — šema u `supabase/schema.sql`.
- ChatGPT: Supabase Edge Function `supabase/functions/chat` (secret `OPENAI_API_KEY`, opciono `OPENAI_MODEL`).

Supabase URL i javni (anon) ključ su u workflow fajlu — anon ključ je javan po dizajnu, podaci su zaštićeni loginom (RLS).

Lokalno: kopiraj `.env.local` sa te dvije varijable, pa `npm i && npm run dev`.
