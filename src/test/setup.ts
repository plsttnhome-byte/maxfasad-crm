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
