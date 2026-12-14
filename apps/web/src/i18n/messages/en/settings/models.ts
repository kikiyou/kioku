import type { zhCNSettingsModelsMessages } from '../../zh-CN/settings/models'

export const enSettingsModelsMessages = {
  'settings.models.listSeparator': ', ',
  'settings.models.goRouting': 'Go to Model Routing',
  'settings.models.slot.embedding': 'Embedding & Vector Index',
  'settings.models.slot.fast': 'Fast Tasks',
  'settings.models.slot.organize': 'Deep Organize',
  'settings.models.kind.chat': 'Chat',
  'settings.models.kind.embedding': 'Embedding',

  'settings.models.schedule.title': 'Schedules',
  'settings.models.schedule.goOrganize': 'Go to Organize',
  'settings.models.schedule.chatDisabledNotice':
    'No organize chat model is enabled yet. Schedules can be configured now and will run automatically once a model is enabled.',
  'settings.models.schedule.sectionTitle': 'Automatic organization intervals',
  'settings.models.schedule.sectionLead':
    'Each mode runs on its own timer, and generated suggestions appear on the Organize page for confirmation.',
  'settings.models.schedule.standardLabel': 'Incremental organize',
  'settings.models.schedule.standardDesc':
    'Organize recently added or edited memories and session summaries',
  'settings.models.schedule.crossMemoryLabel': 'Deduplicate & link',
  'settings.models.schedule.crossMemoryDesc':
    'Scan all memories for duplicates, missing wiki links, and pinned review',
  'settings.models.schedule.tidyLabel': 'Tidy & normalize',
  'settings.models.schedule.tidyDesc':
    'Normalize titles, fill in missing summaries, and archive old logs',
  'settings.models.schedule.intervalRangeError':
    '{label} interval must be between {min} and {max} hours',
  'settings.models.schedule.runSummary': '({outcome})',
  'settings.models.schedule.runSummaryWithSuggested': '({outcome}, {count} new suggestions)',
  'settings.models.schedule.statusPill': '{enabled} / {total} schedules enabled',
  'settings.models.schedule.disabled': 'Disabled',
  'settings.models.schedule.saved': 'Schedules saved',
  'settings.models.schedule.queuedWithPosition': 'Queued {label} in background (#{position})',
  'settings.models.schedule.queued': 'Queued {label} in background',
  'settings.models.schedule.started': 'Started {label}',
  'settings.models.schedule.notStarted': '{label} did not start',
  'settings.models.schedule.startFailed': 'Failed to start {label}',
  'settings.models.schedule.enableSwitchAria': 'Enable scheduled {label}',
  'settings.models.schedule.lastRunPrefix': 'Last run: ',
  'settings.models.schedule.lastRunNever': 'Last run: never',
  'settings.models.schedule.nextRunPrefix': 'Next run: ',
  'settings.models.schedule.pausedUpstreamHint':
    'Paused after upstream failure; resumes after updating the model or a successful run',
  'settings.models.schedule.viewUsage': 'View usage & logs',
  'settings.models.schedule.everyPrefix': 'Every',
  'settings.models.schedule.intervalInputAria': '{label} interval in hours',
  'settings.models.schedule.hoursUnit': 'hours',
  'settings.models.schedule.intervalDayOneParen': '(1 day)',
  'settings.models.schedule.intervalDaysParen': '({count} days)',
  'settings.models.schedule.intervalDaysHoursParen': '({days}d {hours}h)',
  'settings.models.schedule.runNow': 'Run now',
  'settings.models.schedule.runNowNeedModel': 'Enable an organize chat model first',
  'settings.models.schedule.awaitingModelBadge': 'Awaiting model',
  'settings.models.schedule.awaitingModelHint': 'Active once an organize chat model is enabled',
  'settings.models.schedule.crossBasicMatchHint':
    'No embedding model enabled; matching by wiki links, project, and full-text only',
  'settings.models.schedule.standardPendingBadge': '{count} pending',

  'settings.models.library.title': 'Model Library',
  'settings.models.library.invalidConfig': 'Invalid model library configuration',
  'settings.models.library.providerNamedPrefix': 'Provider "{name}"',
  'settings.models.library.providerIndexedPrefix': 'Provider #{index}',
  'settings.models.library.providerModelIssue': '{prefix}, model #{index}: {message}',
  'settings.models.library.providerIssue': '{prefix}: {message}',
  'settings.models.library.boundEmbeddingKindError':
    'Model "{model}" is used by Embedding & Vector Index and cannot be changed to Chat',
  'settings.models.library.boundChatKindError':
    'Model "{model}" is used by a chat task and cannot be changed to Embedding',
  'settings.models.library.unsetModelId': '(empty)',
  'settings.models.library.modelWithAlias': '{label} ({id})',
  'settings.models.library.itemIndex': '#{index}',
  'settings.models.library.unset': 'Not set',
  'settings.models.library.cleared': 'Cleared',
  'settings.models.library.removed': 'Removed',
  'settings.models.library.savedState': 'Saved',
  'settings.models.library.clearAction': 'Clear',
  'settings.models.library.updateKeyAction': 'Update key',
  'settings.models.library.enabled': 'Enabled',
  'settings.models.library.disabled': 'Disabled',
  'settings.models.library.modelCount': '{count} models',
  'settings.models.library.indexedName': '{name} ({index})',
  'settings.models.library.newProviderIndexed': 'New provider {index}',
  'settings.models.library.changeDeleteProvider': 'Delete provider · {name}',
  'settings.models.library.changeAddProvider': 'Add provider · {name}',
  'settings.models.library.changeField': '{provider} · {field}',
  'settings.models.library.changeName': 'Name',
  'settings.models.library.changeBaseUrl': 'Base URL',
  'settings.models.library.changeEnabled': 'Status',
  'settings.models.library.changeRemoveModel': '{provider} · Remove model ({tag})',
  'settings.models.library.changeAddModel': '{provider} · Add model (#{index})',
  'settings.models.library.changeEditModel': '{provider} · Model ({tag})',
  'settings.models.library.chatModelIdPlaceholder': 'e.g. gpt-6.2-sol',
  'settings.models.library.chatModelLabelPlaceholder': 'e.g. GPT 6.2 Sol',
  'settings.models.library.embeddingModelIdPlaceholder': 'e.g. text-embedding-3-small',
  'settings.models.library.embeddingModelLabelPlaceholder': 'e.g. Text Embedding 3 Small',
  'settings.models.library.statusPill': '{enabled} / {total} providers enabled',
  'settings.models.library.modelSummary': '{total} models ({chat} chat · {embedding} embedding)',
  'settings.models.library.collapseAll': 'Collapse all',
  'settings.models.library.expandAll': 'Expand all',
  'settings.models.library.addProvider': 'Add provider',
  'settings.models.library.noMasterKeyNotice':
    'KIOKU_MASTER_KEY is not configured, so provider {apiKey} values cannot be encrypted and saved. Unauthenticated local endpoints can still be configured with a base URL and models.',
  'settings.models.library.routingGuideNotice':
    'A provider is saved, but no models are assigned yet. Assign them in Model Routing to activate.',
  'settings.models.library.emptyTitle': 'No model providers yet',
  'settings.models.library.emptyDescription':
    'Add an OpenAI-compatible provider and register chat or embedding models, then bind them in Model Routing.',
  'settings.models.library.draftTag': 'Draft',
  'settings.models.library.unnamedProvider': 'Untitled provider',
  'settings.models.library.unnamedProviderIndexed': 'Untitled provider {index}',
  'settings.models.library.unnamedModel': 'Untitled model',
  'settings.models.library.alertBoundDelete':
    'Models in this provider are used by {slots}. Unbind them before deleting.',
  'settings.models.library.alertEmbeddingDisableWithOthers':
    'Disabling this provider cancels embedding backfill and clears all existing vector indexes on save, leaving full-text search only; {slots} will also pause.',
  'settings.models.library.alertEmbeddingDisable':
    'Disabling this provider cancels embedding backfill and clears all existing vector indexes on save, leaving full-text search only.',
  'settings.models.library.alertEmbeddingRebuild':
    'Changing the embedding base URL or active model ID clears existing vector indexes on save and rebuilds them in the background.',
  'settings.models.library.alertDisableAffected': 'Disabling this provider pauses {slots} on save.',
  'settings.models.library.alertDisabledAffected':
    'This provider is disabled; {slots} is currently paused.',
  'settings.models.library.keyHintNoMaster': 'Master key not configured; key input disabled',
  'settings.models.library.keyHintClear': 'Saved key will be cleared on save',
  'settings.models.library.keyHintKeep': 'Key saved; leave blank to keep',
  'settings.models.library.keyHintUnset': 'Not set; leave blank if no auth required',
  'settings.models.library.keyPlaceholderNoMaster':
    'Master key not configured; cannot save {apiKey}',
  'settings.models.library.keyPlaceholderKeep': 'Leave blank to keep saved {apiKey}',
  'settings.models.library.maxProvidersError': 'At most 32 providers allowed',
  'settings.models.library.maxModelsError': 'At most 64 models per provider',
  'settings.models.library.cannotDeleteModel':
    'Cannot delete model "{name}": in use by {slots}. Unbind it in Model Routing first.',
  'settings.models.library.cannotDeleteProvider':
    'Cannot delete provider "{name}": in use by {slots}. Unbind it in Model Routing first.',
  'settings.models.library.deleteProviderTitle': 'Delete provider "{name}"?',
  'settings.models.library.deleteProvider': 'Delete provider',
  'settings.models.library.deleteProviderConsequence':
    'Removes provider "{name}" and its {count} models from the draft.',
  'settings.models.library.deleteProviderConsequenceKey':
    'The encrypted provider {apiKey} will also be removed once changes are saved.',
  'settings.models.library.deleteProviderConsequenceApply': 'Takes effect after saving changes.',
  'settings.models.library.saved': 'Model library saved',
  'settings.models.library.inUse': 'In use',
  'settings.models.library.providerInUseTooltip':
    'In use by {slots}. Unbind in Model Routing to delete.',
  'settings.models.library.fieldProviderName': 'Provider name',
  'settings.models.library.providerNamePlaceholder': 'e.g. Primary Gateway / Local Ollama',
  'settings.models.library.fieldBaseUrl': 'Base URL (OpenAI-compatible)',
  'settings.models.library.hideApiKeyAria': 'Hide entered {apiKey}',
  'settings.models.library.showApiKeyAria': 'Show entered {apiKey}',
  'settings.models.library.clearSavedKey': 'Clear saved key',
  'settings.models.library.modelListTitle': 'Models',
  'settings.models.library.countParen': '({count})',
  'settings.models.library.addModel': 'Add model',
  'settings.models.library.emptyModelsHint':
    'No models in this provider yet. Add a chat or embedding model.',
  'settings.models.library.colModelId': 'Model ID',
  'settings.models.library.colKind': 'Type',
  'settings.models.library.colDisplayName': 'Display name',
  'settings.models.library.colBoundSlots': 'Used by',
  'settings.models.library.colActions': 'Actions',
  'settings.models.library.modelKindAria': 'Model type',
  'settings.models.library.modelInUseShortTooltip': 'Unbind to change type or remove',
  'settings.models.library.modelInUseTooltip':
    'In use by {slots}. Unbind to change type or remove.',
  'settings.models.library.unused': 'Unused',
  'settings.models.library.testConnection': 'Test',
  'settings.models.library.removeModel': 'Remove',

  'settings.models.routing.title': 'Model Routing',
  'settings.models.routing.unassigned': 'Disabled',
  'settings.models.routing.missingModelRef': 'Model not found ({providerId} / {modelId})',
  'settings.models.routing.modelProviderDisabledSuffix': '{base} (provider disabled)',
  'settings.models.routing.providerDisabled': 'Provider disabled',
  'settings.models.routing.providerDisabledParen': ' (provider disabled)',
  'settings.models.routing.modelNotFound': 'Model not found',
  'settings.models.routing.brokenRefsError':
    '{slots} reference missing models. Choose another model or set to Disabled.',
  'settings.models.routing.embeddingEnableNotice':
    'Vector indexes will be built automatically for existing memories after saving.',
  'settings.models.routing.embeddingDisableNotice':
    'Disabling the embedding model cancels backfill and clears existing vector indexes on save, leaving full-text search only.',
  'settings.models.routing.embeddingSwitchNotice':
    'Switching the embedding model clears old vector indexes on save and rebuilds them in the background.',
  'settings.models.routing.effortDisabledOrganize':
    'Enable a Deep Organize chat model to configure reasoning effort.',
  'settings.models.routing.effortDisabledFast':
    'Enable a Fast Tasks chat model to configure reasoning effort.',
  'settings.models.routing.effortDisabledInheritUnset':
    'Currently following Deep Organize. Enable a Deep Organize model above or choose a custom model.',
  'settings.models.routing.effortDisabledInheritMissing':
    'The selected Deep Organize model was not found. Re-select a Deep Organize model above.',
  'settings.models.routing.fastModeInherit': 'Follow Deep Organize',
  'settings.models.routing.fastModeCustom': 'Custom model',
  'settings.models.routing.changeEmbeddingModel': 'Embedding & Vector Index model',
  'settings.models.routing.changeOrganizeModel': 'Deep Organize model',
  'settings.models.routing.changeOrganizeEffort': 'Deep Organize reasoning effort',
  'settings.models.routing.changeFastSource': 'Fast Tasks model source',
  'settings.models.routing.changeFastModel': 'Fast Tasks model',
  'settings.models.routing.changeFastEffort': 'Fast Tasks reasoning effort',
  'settings.models.routing.embeddingLead':
    'Used for semantic search and duplicate detection. Full-text search remains fully available when disabled.',
  'settings.models.routing.organizeLead':
    'Used for incremental organize, tidy, deduplication & linking, and instruction-based revisions. Core storage, wiki links, and search still work without it.',
  'settings.models.routing.fastLead':
    'Used for lightweight tasks such as session summary extraction and quick-capture planning. Can follow Deep Organize or use a faster model with lower reasoning effort.',
  'settings.models.routing.reasoningHintBase':
    'Adjusts model reasoning depth. Selecting Default omits the reasoning parameter.',
  'settings.models.routing.reasoningHintFast':
    'Adjusts model reasoning depth. Selecting Default omits the reasoning parameter. Off or Low is recommended for lightweight tasks.',
  'settings.models.routing.emptyEmbeddingModels': 'No embedding models added in Model Library yet.',
  'settings.models.routing.emptyChatModels': 'No chat models added in Model Library yet.',
  'settings.models.routing.selectEmbeddingModel': 'Embedding model',
  'settings.models.routing.selectChatModel': 'Chat model',
  'settings.models.routing.vectorIndexEffect': 'vector indexing',
  'settings.models.routing.statusPill': '{ready} / {total} ready',
  'settings.models.routing.coverageStatus': 'Vector coverage {embedded} / {total}',
  'settings.models.routing.coverageStatusWithPct': 'Vector coverage {embedded} / {total} ({pct}%)',
  'settings.models.routing.probeEffortDefault': 'Reasoning effort: Default',
  'settings.models.routing.probeEffortValue': 'Reasoning effort: {label} ({wire})',
  'settings.models.routing.saved': 'Model routing saved',
  'settings.models.routing.savedWithAutoOrganize':
    'Model routing saved; incremental organize enabled automatically',
  'settings.models.routing.backfillQueued': 'Queued {count} memories for vector indexing',
  'settings.models.routing.backfillAllDone': 'All memories are already indexed',
  'settings.models.routing.backfillNothingToCancel': 'No running backfill task to cancel',
  'settings.models.routing.backfillStartFailed': 'Failed to start backfill',
  'settings.models.routing.backfillCancelFailed': 'Failed to cancel backfill',
  'settings.models.routing.testCurrent': 'Test configuration',
  'settings.models.routing.modelSource': 'Model source',
  'settings.models.routing.effectiveModelPrefix': 'Active model:',
  'settings.models.routing.organizeModelMissing': 'Selected Deep Organize model not found',
  'settings.models.routing.organizeModelDisabled': 'No Deep Organize chat model enabled',
  'settings.models.routing.goLibraryAdd': 'Add in Model Library',
  'settings.models.routing.goLibrary': 'Go to Model Library',
  'settings.models.routing.slotModelAria': '{slot} model',
  'settings.models.routing.providerMeta': 'Provider: {name}',
  'settings.models.routing.fastCustomDisabledNotice':
    'Custom model is set to Disabled. Fast tasks such as session summaries and quick-capture planning will pause instead of falling back to Deep Organize.',
  'settings.models.routing.selectedProviderDisabledNotice':
    'Provider "{provider}" is disabled; {effect} will not activate after saving.',
  'settings.models.routing.reasoningEffort': 'Reasoning effort',
  'settings.models.routing.organizeHighEffortWarning':
    'High, Extra High, or Max reasoning effort on Deep Organize can spend substantial output budget and risk truncating structured responses; lower to Medium or Low if runs fail.',
  'settings.models.routing.reasoningHintAria': '{slot} reasoning effort info',
  'settings.models.routing.slotEffortAria': '{slot} reasoning effort',
  'settings.models.routing.coverageTitle': 'Vector index coverage',
  'settings.models.routing.coverageRunningTitle': 'Backfilling vector indexes',
  'settings.models.routing.percentParen': '({pct}%)',
  'settings.models.routing.missingCount': '{count} missing',
  'settings.models.routing.cancelBackfill': 'Cancel backfill',
  'settings.models.routing.backfillAction': 'Backfill ({count})',
  'settings.models.routing.verifyIndexAction': 'Verify index',
  'settings.models.routing.saveBeforeBackfill':
    'Save pending configuration changes below before running backfill.',

  'settings.models.quick.defaultProviderName': 'Default provider',
  'settings.models.quick.defaultChatProviderName': 'Chat provider',
  'settings.models.quick.defaultEmbeddingProviderName': 'Embedding provider',
  'settings.models.quick.embeddingProviderSuffix': ' (Embedding)',
  'settings.models.quick.masterKeyRequired':
    'KIOKU_MASTER_KEY is not configured; cannot save {apiKey}',
  'settings.models.quick.chatEndpointHeading': 'Chat model endpoint',
  'settings.models.quick.embeddingEndpointHeading': 'Embedding model endpoint',
  'settings.models.quick.chatModelLabel': 'Chat model ID',
  'settings.models.quick.chatModelHelp':
    'Assigned to Deep Organize; Fast Tasks follows it by default.',
  'settings.models.quick.separateEmbedding': 'Use a separate endpoint for the embedding model',
  'settings.models.quick.embeddingModelLabel': 'Embedding model ID (1024-dim)',
  'settings.models.quick.embeddingModelHelp':
    'Used for semantic search and duplicate detection; must output 1024-dim vectors.',
  'settings.models.quick.onlyChatNotice':
    'Without an embedding model, search uses full-text matching only; adding one later automatically builds vector indexes for existing memories.',
  'settings.models.quick.onlyEmbeddingNotice':
    'Without a chat model, automatic session summaries and organization remain disabled.',
  'settings.models.quick.emptyHeading': 'Quick model setup',
  'settings.models.quick.emptyLead':
    'Enter an OpenAI-compatible endpoint and model IDs to create a provider and activate model routing in one step.',
  'settings.models.quick.saveAndEnable': 'Save & enable',
  'settings.models.quick.useFullLibrary': 'Use full model library',
  'settings.models.quick.saved': 'Model configuration saved',
} as const satisfies Record<keyof typeof zhCNSettingsModelsMessages, string>
