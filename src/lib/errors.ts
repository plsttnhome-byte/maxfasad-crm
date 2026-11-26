/**
 * Перетворює помилку Supabase / мережі на коротке зрозуміле повідомлення українською.
 * Повідомлення з бази, написані українською (наші тригери), показуються як є.
 */
export function errorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') return 'Щось пішло не так. Спробуйте ще раз.'

  const { code, message, name } = error as { code?: string; message?: string; name?: string }
  const text = typeof message === 'string' ? message : ''

  // Auth
  switch (code) {
    case 'invalid_credentials':
      return 'Невірний email або пароль.'
    case 'email_not_confirmed':
      return 'Email ще не підтверджено.'
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Забагато спроб. Зачекайте кілька хвилин і спробуйте ще раз.'
    case 'weak_password':
      return 'Пароль занадто простий. Використайте щонайменше 8 символів.'
    case 'same_password':
      return 'Новий пароль має відрізнятися від поточного.'
    case 'session_not_found':
    case 'refresh_token_not_found':
      return 'Сесія завершилась. Увійдіть ще раз.'
  }

  // Postgres: our triggers explain the reason in Ukrainian — show it as is
  if (code === '23505' && !/[а-яіїєґ]/i.test(text)) return 'Запис із такою назвою вже є.'
  if (/[а-яіїєґ]/i.test(text)) return text
  switch (code) {
    case '23514':
      return 'Перевірте введені значення.'
    case '23503':
      return 'Пов’язаний запис не знайдено.'
    case '42501':
      return 'Немає доступу до цієї дії.'
    case 'P0001':
      return text || 'Дію відхилено.'
  }

  if (name === 'TypeError' && /fetch/i.test(text)) {
    return "Немає з'єднання з сервером. Перевірте інтернет."
  }
  if (/[а-яіїєґ]/i.test(text)) return text
  return 'Щось пішло не так. Спробуйте ще раз.'
}
