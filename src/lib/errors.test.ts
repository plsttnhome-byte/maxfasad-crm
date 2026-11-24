import { describe, expect, it } from 'vitest'
import { errorMessage } from './errors'

describe('errorMessage', () => {
  it('перекладає помилки входу', () => {
    expect(
      errorMessage({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
    ).toBe('Невірний email або пароль.')
    expect(errorMessage({ code: 'weak_password', message: 'weak' })).toMatch(/8 символів/)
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
