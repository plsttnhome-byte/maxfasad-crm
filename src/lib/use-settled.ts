import { useEffect, useState } from 'react'

/**
 * Значення, що встоялось `ms` мс: щоб не питати базу на кожну натиснуту цифру. Порівнюється за
 * JSON — для простих значень і об'єктів-параметрів запиту.
 */
export function useSettled<T>(value: T, ms: number): T {
  const key = JSON.stringify(value) ?? ''
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), ms)
    return () => clearTimeout(t)
  }, [key, ms])
  return (settled === '' ? undefined : JSON.parse(settled)) as T
}

/** Чи встоялось уже саме це значення (дані перегляду належать саме йому). */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
