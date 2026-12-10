/**
 * Макс переглянув, як зміна вплине на собівартість інших записів, і вирішив не зберігати.
 * Це не помилка: форма лишається відкритою, повідомлення не показується (`errorMessage` → '').
 */
export class ChangeDeclined extends Error {
  constructor() {
    super('Зміну не збережено')
    this.name = 'ChangeDeclined'
  }
}

export const NO_CONNECTION = "Немає з'єднання з сервером. Перевірте інтернет і спробуйте ще раз."

/**
 * Нестача товару або списання за ручною ціною, що забрало весь залишок, — пояснити, що зробити саме
 * в цій дії. Причину (товар, дата, кількість) уже називає база; тут лише наступний крок.
 * Логіку складу не змінює — лише текст.
 */
export function stockErrorHint(
  message: string,
  action: 'purchase' | 'purchase-cancel' | 'usage' | 'sale',
): string {
  const whole = /^Списується весь залишок «(.+?)» \((\d{2}\.\d{2}\.\d{4})\)/.exec(message)
  if (whole) {
    return `Списання «${whole[1]}» від ${whole[2]} забрало весь залишок за ручною ціною. Спершу поверніть у ньому автоматичну ціну або скасуйте це списання, потім повторіть дію.`
  }
  const tooMuch =
    /^Сума списання «(.+?)» \((\d{2}\.\d{2}\.\d{4})\) більша за вартість товару на складі/.exec(
      message,
    )
  if (tooMuch) {
    return `Списання «${tooMuch[1]}» від ${tooMuch[2]} з ручною ціною дорожче за залишок товару. Спершу змініть у ньому ціну або поверніть автоматичну, потім повторіть дію.`
  }
  if (!message.startsWith('Не вистачає товару')) return message
  const next = {
    purchase:
      'Залиште більшу кількість чи ранішу дату або спершу змініть записи, що списують товар на цю дату.',
    'purchase-cancel': 'Спершу змініть або скасуйте записи, що списують товар із цієї закупівлі.',
    usage: 'Поставте пізнішу дату чи меншу кількість або спершу додайте закупівлю.',
    sale: 'Поставте пізнішу дату чи меншу кількість або спершу додайте закупівлю.',
  }[action]
  return `${message.replace(/\.$/, '')}. ${next}`
}

/**
 * Перетворює помилку Supabase / мережі на коротке зрозуміле повідомлення українською.
 * Повідомлення з бази, написані українською (наші тригери), показуються як є.
 * Відмова від збереження (`ChangeDeclined`) — порожній рядок: показувати нічого.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof ChangeDeclined) return ''
  if (!error || typeof error !== 'object') return 'Щось пішло не так. Спробуйте ще раз.'

  const { code, message, name } = error as { code?: string; message?: string; name?: string }
  const text = typeof message === 'string' ? message : ''

  // Немає зв'язку: браузер дає TypeError, а бібліотека бази — текст «TypeError: Failed to fetch»
  // (Safari — «Load failed», Firefox — «NetworkError…») без типу помилки
  if (
    (name === 'TypeError' && /fetch/i.test(text)) ||
    /failed to fetch|networkerror|load failed|fetcherror/i.test(text)
  ) {
    return NO_CONNECTION
  }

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
    // «Secure password change»: пароль змінюється лише протягом 24 год після входу
    case 'reauthentication_needed':
      return 'Щоб змінити пароль, вийдіть і увійдіть знову.'
    case 'session_not_found':
    case 'refresh_token_not_found':
      return 'Сесія завершилась. Увійдіть ще раз.'
  }

  // Postgres: our triggers explain the reason in Ukrainian — show it as is
  // (без бухгалтерського «FIFO»: Максу — «автоматична ціна»)
  if (code === '23505' && !/[а-яіїєґ]/i.test(text)) return 'Запис із такою назвою вже є.'
  if (/[а-яіїєґ]/i.test(text))
    return text.replace('Залиште ціну за FIFO', 'Поверніть автоматичну ціну')
  switch (code) {
    case '23514':
      return 'Перевірте введені значення.'
    case '23503':
      return 'Пов’язаний запис не знайдено.'
    case '42501':
      return 'Немає доступу до цієї дії.'
    // число не вміщається в поле бази (гроші — до 999 999 999 999,99)
    case '22003':
      return 'Число завелике. Перевірте суму, ціну або кількість.'
    // база не змогла прочитати число (зазвичай — надто довге)
    case '22P02':
      return 'Число завелике або введене неправильно. Перевірте суму, ціну або кількість.'
    case 'P0001':
      return text || 'Дію відхилено.'
  }

  if (/[а-яіїєґ]/i.test(text)) return text
  return 'Щось пішло не так. Спробуйте ще раз.'
}
