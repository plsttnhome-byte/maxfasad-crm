import { useLocation, useNavigate } from 'react-router'

/**
 * «Назад» туди, звідки прийшли. Посилання на картку передає `state={backState('…')}`;
 * картка показує цю назву, а натискання повертає на попередній запис історії —
 * з тим самим станом (вкладка, фільтр у URL) і позицією прокрутки.
 * Без стану (пряме посилання, оновлена сторінка) — звичайний шлях до списку.
 */
export type BackState = { back?: { label: string; to?: string } }

/**
 * `to` — адреса, звідки прийшли (зі збереженим у ній періодом чи фільтром): її отримує саме
 * посилання «назад», щоб і в новій вкладці відкривалось те саме місце. Без `to` — шлях до списку.
 */
export function backState(label: string, to?: string): BackState {
  return { back: to ? { label, to } : { label } }
}

export type BackLink = { to: string; label: string; onClick?: () => void }

export function useBack(fallback: { to: string; label: string }): BackLink {
  const location = useLocation()
  const navigate = useNavigate()
  const back = (location.state as BackState | null)?.back
  // key «default» — перший запис історії: повертатись нема куди
  if (!back?.label || location.key === 'default') return fallback
  return { to: back.to ?? fallback.to, label: back.label, onClick: () => void navigate(-1) }
}
