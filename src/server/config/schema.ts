import { z } from 'zod/v4'

export const PROVIDER_PRESETS = {
  deepseek: {
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com',
    defaultModel: 'deepseek-v4-flash',
    models: ['deepseek-v4-flash', 'deepseek-v4-pro'],
  },
  openai: {
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
  },
  anthropic: {
    name: 'Anthropic',
    baseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5-20250929',
  },
  gemini: {
    name: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  },
  openrouter: {
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat-v3-0324',
  },
  zai: {
    name: 'Z.AI',
    baseURL: 'https://api.z.ai/api/paas/v4',
    defaultModel: 'glm-5',
  },
  custom: {
    name: 'Custom',
    baseURL: '',
    defaultModel: '',
  },
} as const

export type PresetId = keyof typeof PROVIDER_PRESETS

export const ProviderConfigSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  preset: z.string().default('custom'),
  baseURL: z.string().url(),
  apiKey: z.string().min(1),
  defaultModel: z.string().min(1),
  enabled: z.boolean().default(true),
  customHeaders: z.record(z.string(), z.string()).optional().default({}),
  temperature: z
    .union([z.number().min(0).max(2), z.null()])
    .optional()
    .transform((v) => v ?? undefined),
  /**
   * Per-model capability overrides set by the user, keyed by model id. Wins
   * over provider metadata and built-in heuristics.
   */
  modelCapabilities: z
    .record(z.string(), z.object({ images: z.boolean().optional() }))
    .optional()
    .default({}),
  createdAt: z.iso.datetime(),
})

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

/**
 * Network sharing: optional Basic Auth, LAN exposure, and a cloudflared tunnel.
 * LAN/tunnel are only honored when `authEnabled` is true — never expose the app
 * without a password.
 */
export const SharingConfigSchema = z
  .object({
    /** Gate. LAN + tunnel only take effect when this is on. */
    authEnabled: z.boolean().default(false),
    username: z.string().min(1).default('errata'),
    /** Salted hash as "salt:hash" (scrypt, hex). Empty string = no password set. */
    passwordHash: z.string().default(''),
    /** Expose an auth proxy on 0.0.0.0 for local-network access. */
    lanEnabled: z.boolean().default(false),
    /** Run a cloudflared quick tunnel for internet access (HTTPS). */
    tunnelEnabled: z.boolean().default(false),
  })
  .default({ authEnabled: false, username: 'errata', passwordHash: '', lanEnabled: false, tunnelEnabled: false })

export type SharingConfig = z.infer<typeof SharingConfigSchema>

/**
 * Erratanet hub connection: the pack-sharing hub URL, an auth token, and the
 * resolved account handle. Empty strings mean "not connected".
 */
export const ErratanetConfigSchema = z
  .object({
    /** Base URL of the erratanet hub. Empty = not configured. */
    hubUrl: z.string().default(''),
    /** Auth token for the hub. Empty = signed out. Redacted in safe config. */
    token: z.string().default(''),
    /** Resolved account handle once authenticated. */
    handle: z.string().optional(),
    /** ErrataNet is hidden in the UI until the user enables it. */
    enabled: z.boolean().default(false),
    /** Whether the first-run intro prompt has been shown. */
    introSeen: z.boolean().default(false),
  })
  .default({ hubUrl: '', token: '', enabled: false, introSeen: false })

export type ErratanetConfig = z.infer<typeof ErratanetConfigSchema>

/**
 * Image generation: which provider + model illustrates prose, and the
 * defaults the illustration panel opens with. Only OpenRouter's Images API
 * is supported for now. Null provider/model = feature hidden.
 */
export const ImageGenerationConfigSchema = z
  .object({
    providerId: z.string().nullable().default(null),
    modelId: z.string().nullable().default(null),
    /** Frame the panel starts on, e.g. "16:9". */
    defaultAspectRatio: z.string().default('16:9'),
    /** How many candidates Guided/Freeform make per run. */
    defaultCount: z.int().min(1).max(4).default(2),
  })
  .default({ providerId: null, modelId: null, defaultAspectRatio: '16:9', defaultCount: 2 })

export type ImageGenerationConfig = z.infer<typeof ImageGenerationConfigSchema>

export const GlobalConfigSchema = z.object({
  providers: z.array(ProviderConfigSchema).default([]),
  defaultProviderId: z.string().nullable().default(null),
  sharing: SharingConfigSchema,
  erratanet: ErratanetConfigSchema,
  imageGeneration: ImageGenerationConfigSchema,
})

export type GlobalConfig = z.infer<typeof GlobalConfigSchema>
