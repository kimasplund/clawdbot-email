import { z } from 'zod';

// ============================================================================
// Account Configuration
// ============================================================================

export const ProviderTypeSchema = z.enum([
  'gmail',
  'outlook',
  'icloud',
  'yahoo',
  'fastmail',
  'protonmail',
  'imap' // generic
]);
export type ProviderType = z.infer<typeof ProviderTypeSchema>;

export const AuthMethodSchema = z.enum([
  'password',
  'app_password',
  'oauth2'
]);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const AccountConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
  provider: ProviderTypeSchema,
  authMethod: AuthMethodSchema,
  imap: z.object({
    host: z.string(),
    port: z.number().default(993),
    secure: z.boolean().default(true),
  }),
  smtp: z.object({
    host: z.string(),
    port: z.number().default(587),
    secure: z.boolean().default(false),
  }),
  // Credentials stored separately in keychain
});
export type AccountConfig = z.infer<typeof AccountConfigSchema>;

// ============================================================================
// Email Data Structures
// ============================================================================

export const AddressSchema = z.object({
  name: z.string().optional(),
  address: z.string().email(),
});
export type Address = z.infer<typeof AddressSchema>;

export const AttachmentSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
  contentId: z.string().optional(),
  content: z.instanceof(Buffer).optional(), // Only populated when fetched
});
export type Attachment = z.infer<typeof AttachmentSchema>;

// Attachment info for listing (without content)
export const AttachmentInfoSchema = z.object({
  partId: z.string(), // IMAP body part identifier (e.g., "1.2", "2")
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
  encoding: z.string().optional(),
  contentId: z.string().optional(),
});
export type AttachmentInfo = z.infer<typeof AttachmentInfoSchema>;

export const MessageFlagsSchema = z.object({
  seen: z.boolean().default(false),
  flagged: z.boolean().default(false),
  answered: z.boolean().default(false),
  deleted: z.boolean().default(false),
  draft: z.boolean().default(false),
});
export type MessageFlags = z.infer<typeof MessageFlagsSchema>;

export const MessageHeadersSchema = z.object({
  uid: z.number(),
  messageId: z.string().optional(),
  inReplyTo: z.string().optional(),
  references: z.array(z.string()).default([]),
  date: z.date(),
  from: z.array(AddressSchema),
  to: z.array(AddressSchema),
  cc: z.array(AddressSchema).default([]),
  bcc: z.array(AddressSchema).default([]),
  replyTo: z.array(AddressSchema).default([]),
  subject: z.string(),
  flags: MessageFlagsSchema,
});
export type MessageHeaders = z.infer<typeof MessageHeadersSchema>;

export const MessageSchema = MessageHeadersSchema.extend({
  accountId: z.string(),
  folder: z.string(),
  snippet: z.string().optional(), // Preview text
  bodyText: z.string().optional(),
  bodyHtml: z.string().optional(),
  attachments: z.array(AttachmentSchema).default([]),
  threadId: z.string().optional(),
  labels: z.array(z.string()).default([]), // Gmail labels
});
export type Message = z.infer<typeof MessageSchema>;

export const FolderSchema = z.object({
  name: z.string(),
  path: z.string(),
  delimiter: z.string(),
  specialUse: z.string().optional(), // \Inbox, \Sent, \Drafts, \Trash, \Archive
  flags: z.array(z.string()).default([]),
  exists: z.number().optional(), // Message count
  unseen: z.number().optional(),
});
export type Folder = z.infer<typeof FolderSchema>;

// ============================================================================
// Compose & Send
// ============================================================================

export const DraftSchema = z.object({
  to: z.array(AddressSchema).min(1),
  cc: z.array(AddressSchema).default([]),
  bcc: z.array(AddressSchema).default([]),
  subject: z.string(),
  bodyText: z.string().optional(),
  bodyHtml: z.string().optional(),
  attachments: z.array(z.object({
    filename: z.string(),
    contentType: z.string(),
    content: z.union([z.instanceof(Buffer), z.string()]),
  })).default([]),
  inReplyTo: z.string().optional(),
  references: z.array(z.string()).default([]),
});
export type Draft = z.infer<typeof DraftSchema>;

export const SendResultSchema = z.object({
  success: z.boolean(),
  messageId: z.string().optional(),
  error: z.string().optional(),
});
export type SendResult = z.infer<typeof SendResultSchema>;

// ============================================================================
// Fetch Options
// ============================================================================

export const FetchOptionsSchema = z.object({
  folder: z.string().default('INBOX'),
  limit: z.number().default(20),
  offset: z.number().default(0),
  since: z.date().optional(),
  before: z.date().optional(),
  seen: z.boolean().optional(),
  flagged: z.boolean().optional(),
  from: z.string().optional(),
  subject: z.string().optional(),
  includeBody: z.boolean().default(false),
});
export type FetchOptions = z.infer<typeof FetchOptionsSchema>;

// ============================================================================
// Autonomy & Settings
// ============================================================================

export const AutonomyLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3']);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

export const SyncModeSchema = z.enum(['instant', 'balanced', 'digest', 'manual']);
export type SyncMode = z.infer<typeof SyncModeSchema>;

export const SettingsSchema = z.object({
  autonomyLevel: AutonomyLevelSchema.default('L0'),
  syncMode: SyncModeSchema.default('balanced'),
  defaultAccount: z.string().optional(),
  signature: z.string().optional(),
  sendDelay: z.number().default(5), // seconds to allow undo
  indexOnStartup: z.boolean().default(true),
  notifyUrgentOnly: z.boolean().default(false),
});
export type Settings = z.infer<typeof SettingsSchema>;

// ============================================================================
// AI Features
// ============================================================================

export const PrioritySchema = z.enum(['urgent', 'important', 'routine', 'low']);
export type Priority = z.infer<typeof PrioritySchema>;

export const CategorySchema = z.enum([
  'personal',
  'work',
  'newsletter',
  'notification',
  'receipt',
  'social',
  'promotion',
  'spam',
  'unknown'
]);
export type Category = z.infer<typeof CategorySchema>;

export const TriageResultSchema = z.object({
  messageUid: z.number(),
  priority: PrioritySchema,
  category: CategorySchema,
  suggestedAction: z.enum(['reply', 'archive', 'delete', 'read', 'snooze', 'none']),
  reasoning: z.string(),
  confidence: z.number().min(0).max(1),
});
export type TriageResult = z.infer<typeof TriageResultSchema>;

export const SummarySchema = z.object({
  messageUid: z.number(),
  summary: z.string(),
  keyPoints: z.array(z.string()),
  actionItems: z.array(z.string()),
  sentiment: z.enum(['positive', 'neutral', 'negative', 'urgent']),
  citations: z.array(z.object({
    text: z.string(),
    source: z.string(), // "email from X on Y"
  })),
});
export type Summary = z.infer<typeof SummarySchema>;

// ============================================================================
// Triage Types
// ============================================================================

export const TriageActionSchema = z.enum(['reply', 'archive', 'delete', 'read', 'snooze', 'none']);
export type TriageAction = z.infer<typeof TriageActionSchema>;

export const TriageSuggestionSchema = z.object({
  messageUid: z.number(),
  priority: z.number().min(1).max(100),
  suggestedAction: TriageActionSchema,
  suggestedLabels: z.array(z.string()),
  reasoning: z.string(),
  confidence: z.number().min(0).max(100),
});
export type TriageSuggestion = z.infer<typeof TriageSuggestionSchema>;

// ============================================================================
// Skill Command Context
// ============================================================================

export const CommandContextSchema = z.object({
  accountId: z.string().optional(), // Current active account
  folder: z.string().default('INBOX'),
  lastMessageUid: z.number().optional(), // For context in replies
  conversationHistory: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })).default([]),
});
export type CommandContext = z.infer<typeof CommandContextSchema>;

// ============================================================================
// Indexing
// ============================================================================

export const IndexedMessageSchema = z.object({
  id: z.string(), // accountId:folder:uid
  accountId: z.string(),
  folder: z.string(),
  uid: z.number(),
  messageId: z.string().optional(),
  date: z.date(),
  from: z.string(),
  to: z.string(),
  subject: z.string(),
  snippet: z.string(),
  embedding: z.array(z.number()).optional(),
  indexed_at: z.date(),
});
export type IndexedMessage = z.infer<typeof IndexedMessageSchema>;
