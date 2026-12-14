import type { zhCNMemoriesPageMessages } from '../../zh-CN/memories/page'

export const enMemoriesPageMessages = {
  'memories.page.railTitle': 'Directory & Status',
  'memories.page.mainLabel': 'Memory details',
  'memories.page.emptyTitle': 'Select or create a memory',
  'memories.page.emptyDescription':
    'Pick a memory from the list, or start capturing new notes right away.',
  'memories.page.outsideFilterNote': 'The open memory is outside the active filter.',
  'memories.page.noModelsNotice':
    'Running in basic mode: startup loading, full-text search, manual editing, and managed credentials are ready. Add models anytime for semantic search, automatic summaries, and background organization.',
  'memories.page.noModelsNoticeNoCreds':
    'Running in basic mode: startup loading, full-text search, and manual editing are ready. Add models anytime for semantic search, automatic summaries, and background organization.',
  'memories.page.goConfigModels': 'Configure models',
  'memories.page.dismissModelsNotice': 'Dismiss',
  'memories.page.selectFirstInList': 'View first match',
  'memories.page.quickCapture': 'Quick capture',
  'memories.page.createMemory': 'New memory',
  'memories.page.goOrganize': 'Open Organize',
  'memories.page.batchStartedTidy': 'Started tidy task for {count} selected memories',
  'memories.page.batchStartedCross': 'Started dedupe & link task for {count} selected memories',
  'memories.page.batchStartedStandard':
    'Started incremental organize for {count} selected summaries',
  'memories.page.batchAlreadyRunning': 'An organization task is already running',
  'memories.page.batchStartFailed': 'Failed to start batch organization',
  'memories.page.batchTidyTitle': 'Tidy {count} selected memories?',
  'memories.page.batchCrossTitle': 'Dedupe & link {count} selected memories?',
  'memories.page.batchStandardTitle': 'Run incremental organize on {count} selected summaries?',
  'memories.page.batchTidyConsequence':
    'Calls the chat model to tidy each of the {count} selected memories.',
  'memories.page.batchCrossConsequence':
    'Calls the chat model to check for duplicates and links across the {count} selected memories.',
  'memories.page.batchStandardConsequence':
    'Calls the chat model to review and distill the {count} selected session summaries.',
  'memories.page.batchSafeConsequence':
    'Results are saved as pending suggestions and will not modify existing memories directly.',
  'memories.page.batchAction': 'Start organizing',
  'memories.page.batchMarkedChecked': 'Marked {count} summaries as organized',
  'memories.page.batchMarkedCheckedPartial': 'Marked {ok} summaries as organized; {failed} failed',
  'memories.page.batchMarkCheckedFailed': 'Failed to mark summaries as organized',
  'memories.page.batchTrashEpisodeTitle': 'Move {count} selected session summaries to trash?',
  'memories.page.batchTrashEpisodeConsequence':
    'Once moved to trash, these {count} session summaries will no longer be loaded on startup or included in future organization.',
  'memories.page.batchTrashAction': 'Move to trash',
  'memories.page.batchTrashed': 'Moved {count} summaries to trash',
  'memories.page.batchTrashedPartial': 'Moved {ok} summaries to trash; {failed} failed',
  'memories.page.batchTrashFailed': 'Failed to move summaries to trash',
} as const satisfies Record<keyof typeof zhCNMemoriesPageMessages, string>
