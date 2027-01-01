/** Formato interno da conversa; `gateway.ts` traduz para o AI SDK. */

export interface ToolSchema {
  readonly type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'integer'
  readonly description?: string
  readonly properties?: Readonly<Record<string, ToolSchema>>
  readonly required?: readonly string[]
  readonly items?: ToolSchema
  readonly enum?: readonly string[]
}

export interface ToolDeclaration {
  readonly name: string
  readonly description: string
  readonly parameters: ToolSchema
}
