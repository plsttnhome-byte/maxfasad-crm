# MaxFasad CRM

CRM для бізнесу з утеплення фасадів: клієнти, об'єкти, кошториси, склад, закупки, фінанси, аналітика.

## Запуск локально

1. Встановіть Node.js 24+.
2. `npm install`
3. Скопіюйте `.env.example` у `.env.local` і вставте Project URL та anon key
   з Supabase → Project Settings → API.
4. `npm run dev` → http://localhost:5173

## Перевірки

```bash
npm run check
```

Запускає перевірку типів, лінтер, тести та збірку.

## Підключення (етап 0) — робить власник

1. **Supabase test.** На supabase.com створіть проєкт `maxfasad-crm-test` (Free, регіон Frankfurt).
   Пароль бази збережіть у менеджері паролів.
2. **Auth.** Authentication → Sign In / Providers → вимкніть «Allow new users to sign up».
   Authentication → URL Configuration → Site URL `http://localhost:5173`,
   Redirect URLs `http://localhost:5173` (адресу Vercel додамо після кроку 5).
   Authentication → Users → Add user → створіть свого користувача (email + пароль).
3. **`.env.local`.** Скопіюйте `.env.example` у `.env.local` і вставте Project URL та anon (publishable)
   key з Project Settings → API. Ключ `service_role` / secret сюди не вставляйте.
4. **CLI.** `npx supabase login` (відкриє браузер), потім
   `npx supabase link --project-ref <ref>` (ref — з адреси проєкту).
5. **Vercel.** Add New → Project → імпорт `maxfasad-crm` з GitHub; Framework: Vite.
   Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Deploy.
   Отриману адресу `https://….vercel.app` додайте в Supabase → URL Configuration → Redirect URLs.
6. Перевірка: `npm run dev` і сайт на Vercel показують «Supabase: з'єднання є».

## Supabase

- Міграції: `supabase/migrations/`. Нова: `npx supabase migration new <name>`.
  Застосування (`npx supabase db push`) — лише за згодою власника.
- Типи БД: `npm run db:types`.

## Деплой

Vercel збирає проєкт з GitHub (`npm run build`, тека `dist`).
У Vercel потрібні змінні `VITE_SUPABASE_URL` і `VITE_SUPABASE_ANON_KEY`.

Правила розробки — у [CLAUDE.md](CLAUDE.md), план — у [docs/PLAN.md](docs/PLAN.md).
