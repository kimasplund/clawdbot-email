export { EmailIndexer, type SearchResult, type IndexStats } from './indexer.js';
export { EmailSummarizer, type ThreadSummary } from './summarizer.js';
export { EmailTriager, type TriageRule } from './triager.js';
export {
  EmailComposer,
  type ComposerDraft,
  type ReplyOptions,
  type ReplyIntent,
  type EmailTone,
  type EmailTemplate,
  type DraftValidation,
  type DraftIssue,
} from './composer.js';
export {
  SyncManager,
  type SyncOptions,
  type SyncResult,
  type SyncStatus,
} from './sync.js';
