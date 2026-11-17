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

## Supabase

- Міграції: `supabase/migrations/`. Нова: `npx supabase migration new <name>`.
- Прив'язка до проєкту: `npx supabase link --project-ref <ref>`.
- Типи БД: `npm run db:types`.

## Деплой

Vercel збирає проєкт з GitHub (`npm run build`, тека `dist`).
У Vercel потрібні змінні `VITE_SUPABASE_URL` і `VITE_SUPABASE_ANON_KEY`.

Правила розробки — у [CLAUDE.md](CLAUDE.md).
