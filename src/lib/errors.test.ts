import { describe, expect, it } from 'vitest'
import { errorMessage, stockErrorHint } from './errors'

describe('errorMessage', () => {
  it('перекладає помилки входу', () => {
    expect(
      errorMessage({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
    ).toBe('Невірний email або пароль.')
    expect(errorMessage({ code: 'weak_password', message: 'weak' })).toMatch(/8 символів/)
    expect(
      errorMessage({ code: 'reauthentication_needed', message: 'Password update requires reauthentication' }),
    ).toBe('Щоб змінити пароль, вийдіть і увійдіть знову.')
  })

  it('перекладає помилки бази', () => {
    expect(errorMessage({ code: '23505', message: 'duplicate key' })).toBe(
      'Запис із такою назвою вже є.',
    )
    expect(errorMessage({ code: '42501', message: 'permission denied for table units' })).toBe(
      'Немає доступу до цієї дії.',
    )
  })

  it('показує українські повідомлення наших тригерів як є', () => {
    const message = 'Статус «завершено» не можна сховати'
    expect(errorMessage({ code: '42501', message })).toBe(message)
  })

  it('розпізнає відсутність мережі й невідомі помилки', () => {
    expect(errorMessage(new TypeError('Failed to fetch'))).toMatch(/з'єднання/)
    expect(errorMessage({ message: 'boom' })).toBe('Щось пішло не так. Спробуйте ще раз.')
    expect(errorMessage(null)).toBe('Щось пішло не так. Спробуйте ще раз.')
  })
})

describe('немає інтернету — і як TypeError, і як текст від бібліотеки бази', () => {
  it('усі варіанти — одне повідомлення без обіцянок про збережене', () => {
    const expected = "Немає з'єднання з сервером. Перевірте інтернет і спробуйте ще раз."
    expect(errorMessage(new TypeError('Failed to fetch'))).toBe(expected)
    // так повертає помилку бібліотека бази: без типу, текст «TypeError: Failed to fetch»
    expect(
      errorMessage({ message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }),
    ).toBe(expected)
    expect(errorMessage({ message: 'TypeError: Load failed', code: '' })).toBe(expected) // Safari
    expect(
      errorMessage({ message: 'TypeError: NetworkError when attempting to fetch resource.' }),
    ).toBe(expected) // Firefox
    expect(errorMessage({ message: 'FetchError: request failed' })).toBe(expected)
  })
})

describe('завеликі числа', () => {
  it('переповнення поля бази й нерозпізнане число — зрозуміло українською', () => {
    expect(errorMessage({ code: '22003', message: 'numeric field overflow' })).toBe(
      'Число завелике. Перевірте суму, ціну або кількість.',
    )
    expect(
      errorMessage({ code: '22P02', message: 'invalid input syntax for type numeric: "1e+21"' }),
    ).toBe('Число завелике або введене неправильно. Перевірте суму, ціну або кількість.')
  })
})

describe('stockErrorHint — що робити при нестачі товару', () => {
  const short = 'Не вистачає товару «Штукатурка»: на 12.11.2026 було б 5 мішок, а списується 10'
  it('закупівля, скасування закупівлі, використання й продаж — свій наступний крок', () => {
    expect(stockErrorHint(short, 'purchase')).toBe(
      `${short}. Залиште більшу кількість чи ранішу дату або спершу змініть записи, що списують товар на цю дату.`,
    )
    expect(stockErrorHint(short, 'purchase-cancel')).toBe(
      `${short}. Спершу змініть або скасуйте записи, що списують товар із цієї закупівлі.`,
    )
    expect(stockErrorHint(short, 'usage')).toBe(
      `${short}. Поставте пізнішу дату чи меншу кількість або спершу додайте закупівлю.`,
    )
    expect(stockErrorHint(short, 'sale')).toMatch(/спершу додайте закупівлю\.$/)
  })

  it('списання за ручною ціною забрало весь залишок — назване списання, дата й дія', () => {
    const msg = errorMessage({
      code: '23514',
      message:
        'Списується весь залишок «Ґрунтовка» (05.12.2026): сума має дорівнювати вартості на складі — 1600,00 грн. Залиште ціну за FIFO',
    })
    expect(stockErrorHint(msg, 'purchase')).toBe(
      'Списання «Ґрунтовка» від 05.12.2026 забрало весь залишок за ручною ціною. Спершу поверніть у ньому автоматичну ціну або скасуйте це списання, потім повторіть дію.',
    )
    expect(
      stockErrorHint(
        'Сума списання «Сітка» (05.12.2026) більша за вартість товару на складі — 900,00 грн',
        'purchase',
      ),
    ).toMatch(/^Списання «Сітка» від 05\.12\.2026 з ручною ціною дорожче за залишок товару\./)
  })

  it('інші повідомлення — без змін', () => {
    const other = "Об'єкт завершено: у матеріалі можна змінити лише кількість або скасувати запис"
    expect(stockErrorHint(other, 'usage')).toBe(other)
  })
})
