import { z } from 'zod'

export const emailRule = z.string().trim().min(1, 'Вкажіть email').email('Некоректний email')
export const passwordRule = z.string().min(8, 'Мінімум 8 символів').max(72, 'Не більше 72 символів')

export const loginSchema = z.object({
  email: emailRule,
  password: z.string().min(1, 'Вкажіть пароль'),
})

export const newPasswordSchema = z
  .object({ password: passwordRule, repeat: z.string() })
  .refine((v) => v.password === v.repeat, { path: ['repeat'], message: 'Паролі не збігаються' })
