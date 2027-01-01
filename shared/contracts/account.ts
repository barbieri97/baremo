/** Contas, administração e estado geral. Nada aqui carrega dado de paciente. */

import { z } from 'zod'
import { idSchema, timestampSchema } from './entities'

export const PASSWORD_MIN = 10

export const nameSchema = z.string().trim().min(2, 'Informe seu nome.').max(200)
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .pipe(z.email('Informe um e-mail válido.'))
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`)
  .max(200)

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema
})
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) })
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema
})

export const ROLES = ['user', 'admin'] as const
export const ACCOUNT_STATUSES = ['active', 'blocked'] as const

export const accountSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  mustChangePassword: z.boolean(),
  /** Preenchido quando o admin redefiniu a senha; vira aviso no primeiro acesso. */
  passwordResetAt: timestampSchema.nullable()
})
export type Account = z.infer<typeof accountSchema>

/** O que o admin vê de cada conta: cadastro e números, nunca conteúdo. */
export const managedUserSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  status: z.enum(ACCOUNT_STATUSES),
  mustChangePassword: z.boolean(),
  createdAt: timestampSchema,
  lastLoginAt: timestampSchema.nullable(),
  patientCount: z.number().int(),
  storageBytes: z.number()
})
export type ManagedUser = z.infer<typeof managedUserSchema>

export const catalogTemplateSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string(),
  instrumentCount: z.number().int(),
  functionCount: z.number().int(),
  updatedAt: timestampSchema
})
export type CatalogTemplate = z.infer<typeof catalogTemplateSchema>
