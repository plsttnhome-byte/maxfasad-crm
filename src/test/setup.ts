import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest без globals: прибираємо відрендерені компоненти після кожного тесту.
afterEach(() => {
  cleanup()
  // пам'ять вибраного періоду «Фінансів» — окремо для кожного тесту
  sessionStorage.clear()
})

// jsdom не прокручує: ScrollRestoration викликає window.scrollTo
window.scrollTo = () => {}

// У jsdom немає Element.scrollIntoView. «Склад → Поповнити» прокручує до списку в
// requestAnimationFrame — інколи вже після кінця тесту, і тоді прогін падав з «not a function».
// Лише для тестів (цей файл підключає тільки Vitest) і лише якщо функції немає.
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
