import type { zhCNApiMessages } from '../zh-CN/api'

export const enApiMessages = {
  'http.badRequest': 'Invalid request format',
  'http.payloadTooLarge': 'Request body too large',
  'http.unsupportedMediaType': 'Unsupported Content-Type',
  'http.invalidRequest': 'Invalid request',
  'http.internalError': 'Internal server error',
  'http.notFound': 'Endpoint not found',
  'http.dbNotConfigured': 'Database is not configured',
  'http.dbUnavailable': 'Database is temporarily unavailable',
  'http.dbCheckFailed': 'Database failed startup checks; serving diagnostic status only',
  'http.dbTransientError':
    'Database connection was temporarily interrupted; please try again shortly',
  'http.invalidJson': 'Request body is not valid JSON',
  'http.invalidCursor': 'Invalid pagination cursor; please restart from the first page',

  'auth.unauthorized': 'Unauthorized',
  'auth.invalidCredentials': 'Invalid username or password',
  'auth.tooManyLoginAttempts': 'Too many failed login attempts. Please try again later',
  'auth.accountNotFound': 'Account not found',
  'auth.tooManyPasswordAttempts': 'Too many failed password attempts. Please try again later',
  'auth.invalidCurrentPassword': 'Current password is incorrect',
  'auth.sessionNotFound': 'Session not found',
  'auth.csrfBlocked': 'Cross-site request blocked',
  'auth.sessionExpired': 'Session expired; please sign in again',
  'auth.missingApiKey': 'Missing access key',
  'auth.invalidOrRevokedApiKey': 'Access key is invalid or revoked',
  'auth.keyNotFoundOrRevoked': 'Access key does not exist or has been revoked',
  'auth.revealRequiresResolve':
    'Allow credential injection before enabling plaintext credential reading',
  'auth.loginBusy': 'Too many login requests; please try again later',

  'access.noWritePermission': 'This access key does not have write permission',
  'access.realmOutOfScope': 'Realm "{realm}" is outside the allowed scope of this access key',
  'access.cannotWriteGlobalRealm':
    'A realm-scoped access key cannot create or update unscoped global memories',

  'device.tooManyPending': 'Too many pending authorization requests; please try again later',
  'device.pollTooFrequent': 'Polling too frequently; please wait for the poll interval',
  'device.invalidOrExpiredCode': 'Confirmation code is invalid or expired',
  'device.platformMismatch': 'Selected platforms do not match the authorization request',
  'device.platformIncomplete': 'Please approve or skip every platform in the request',
  'device.atLeastOnePlatform': 'Select at least one platform to issue a key for',

  'setup.alreadyCompleted': 'Setup is already complete',
  'setup.codeLimited': 'Too many invalid setup code attempts. Please try again later',
  'setup.codeInvalid': 'Invalid setup code',
  'setup.dbAlreadyConfigured': 'Database is already configured',
  'setup.dbCheckFailed': 'Database check failed',
  'setup.busy': 'Database connection is in progress; refresh the page shortly',
  'setup.stopping': 'Service is shutting down',
  'setup.dataDirNotWritable':
    'Data directory is not writable: {dir} (check KIOKU_DATA_DIR and directory permissions)',
  'setup.activationFailed': 'Database activation failed; see server logs for details',
  'setup.activationReadAccountsFailed':
    'Activation failed: could not read account count; database was not activated',
  'setup.activationStopping': 'Service is shutting down; database was not activated',
  'setup.activationWriteFileFailed': 'Could not write {file}; database was not activated',
  'setup.provisionReason': '{problem}: {failure}',
  'setup.startupFailed': 'Startup failed: {step}',
  'setup.connectFailed': 'Could not connect to database: {reason}',
  'setup.migrateFailed': 'Database migration failed; see server logs for details',
  'setup.masterKeyCheckFailed': 'Master key verification failed: {detail}',
  'setup.jobsStartFailed': 'Failed to start background jobs; see server logs for details',
  'setup.dbPreBaseline':
    'Database uses an older incompatible schema and cannot be migrated directly; clear it or start with a fresh database',
  'setup.dbNewerMigrations':
    'Database contains {count} unknown migration(s) from a newer version or modified migration files',
  'setup.cannotReadRole': 'Could not read current database role',
  'setup.dbDisconnectedWithReason': 'Database connection lost: {reason}',
  'setup.dbDisconnected': 'Database connection lost',
  'setup.dbError': 'Database error',

  'db.failure.unreachable': 'Unable to connect',
  'db.failure.host_not_found': 'Host not found',
  'db.failure.timeout': 'Connection timed out',
  'db.failure.auth_failed': 'Authentication failed',
  'db.failure.not_allowed': 'Connection rejected by server',
  'db.failure.database_missing': 'Database does not exist',
  'db.failure.permission_denied': 'Permission denied for this database',
  'db.failure.ssl_unsupported': 'Server does not support SSL',
  'db.failure.ssl_failed': 'SSL handshake or certificate verification failed',
  'db.failure.busy': 'Server is busy or starting up',
  'db.failure.unknown': 'Connection failed',
  'db.source.env': 'DATABASE_URL env var',
  'db.source.file': 'kioku.json in data directory',
  'db.source.config': 'configuration',
  'db.ext.installed': 'Installed',
  'db.ext.available': 'Not installed',
  'db.ext.missing': 'Missing on server',
  'db.existing.empty': 'Empty database',
  'db.existing.migrated': 'Empty Kioku database',
  'db.existing.kioku': 'Existing Kioku data',
  'db.existing.pre_baseline': 'Legacy schema (incompatible with current version)',
  'db.existing.newer': 'Schema migrated by a newer version',
  'db.provision.connection': 'Superuser could not connect',
  'db.provision.not_superuser': 'Account is not a superuser',
  'db.provision.role_exists': 'Role already exists',
  'db.provision.database_exists': 'Database already exists',
  'db.provision.extension_missing': 'Required extension is missing on server',
  'db.provision.failed': 'Provisioning failed',
  'db.problem.connection': 'Unable to connect',
  'db.problem.invalid_url': 'Invalid connection URL format',
  'db.problem.extension_not_installed': 'Extension is not installed in database',
  'db.problem.extension_missing': 'Extension is missing on server',
  'db.problem.pre_baseline': 'Database uses a legacy schema; clear it or use a new database',
  'db.problem.newer': 'Database contains migrations unrecognized by this version',
  'db.problem.insufficient_privilege': 'Role lacks permissions on existing tables',
  'db.problem.insufficient_write_privilege':
    'Role lacks CREATE privilege on database or public schema',
  'db.problem.inspect_failed': 'Failed to inspect database schema',
  'db.problemWithExtension': '{problem}: {extension}',
  'db.fatalDiagnosticMode':
    'Database from {source} failed startup checks ({problem}); running in read-only diagnostic mode',
  'db.tempUnavailableRetrying':
    'Database temporarily unavailable (from {source}): {problem}; retrying automatically',
  'db.readAccountsFailed': 'Failed to read account count: {reason}',

  'config.previousMasterKeyWithoutCurrent':
    'KIOKU_MASTER_KEY_PREVIOUS is set without KIOKU_MASTER_KEY',
  'config.sameMasterKeys': 'KIOKU_MASTER_KEY_PREVIOUS and KIOKU_MASTER_KEY are the same key',
  'config.invalidTrustedProxies':
    'KIOKU_TRUSTED_PROXIES must be an integer between 0 and 10 (trusted reverse proxy hops)',
  'config.invalidLogLevel': 'KIOKU_LOG_LEVEL must be one of debug, info, warn, error, or silent',
  'config.invalidRecallMinScore':
    'KIOKU_RECALL_MIN_SCORE must be a finite number between 0 and 1 (e.g. 0.32)',
  'config.invalidSetupCode':
    'KIOKU_SETUP_CODE must be 16 to 128 characters after removing whitespace and hyphens',
  'config.cannotReadDataFile': 'Could not read {path} ({code})',
  'config.unknownError': 'unknown error',
  'config.invalidDataFileJson': '{path} is not valid JSON; fix or remove it before starting',
  'config.invalidDataFileObject':
    '{path} must contain a JSON object; fix or remove it before starting',
  'config.invalidDataFileDbUrl':
    'databaseUrl in {path} must be a non-empty string; fix or remove it before starting',

  'crypto.invalidMasterKeyLength': 'KIOKU_MASTER_KEY must be a base64-encoded 32-byte key',
  'crypto.unknownKeyId':
    'This record was encrypted with another master key (id {id}) and cannot be decrypted with the configured key',
  'crypto.masterKeyCannotDecrypt':
    'KIOKU_MASTER_KEY cannot decrypt encrypted records in the database ({details}); verify the master key and keep KIOKU_MASTER_KEY_PREVIOUS during rotation',
  'crypto.masterKeyMissingForEncrypted':
    'Encrypted data exists in the database ({details}), but KIOKU_MASTER_KEY is not configured',
  'crypto.problemCount': '{count} {label}',
  'crypto.labelCredential': 'managed credential(s)',
  'crypto.labelEmbeddingKey': 'embedding model API key(s)',
  'crypto.labelChatKey': 'chat model API key(s)',
  'crypto.labelProviderKey': 'model provider API key(s)',

  'cred.atLeastOneField': 'Provide at least one credential field value',
  'cred.tooManyFields': 'At most {max} fields are allowed',
  'cred.primaryFieldMissing': 'Default field "{field}" is not among the provided fields',
  'cred.masterKeyRequiredSave':
    'KIOKU_MASTER_KEY is not configured; cannot save encrypted credentials',
  'cred.masterKeyRequiredRead': 'KIOKU_MASTER_KEY is not configured; cannot read credential values',
  'cred.masterKeyMismatch': 'Master key does not match this credential',
  'cred.invalidCiphertextFormat': 'Unrecognized credential ciphertext format',
  'cred.slugExists': 'Credential identifier "{slug}" already exists',
  'cred.slugExistsRetry': 'Credential identifier "{slug}" already exists; please retry',
  'cred.keepAtLeastOneField': 'A credential must retain at least one non-empty field',
  'cred.notFound': 'Credential not found',
  'cred.featureDisabled': 'Managed credentials are disabled on this instance',
  'cred.noPermission': 'This access key does not have credential permission',
  'cred.noResolvePermission': 'This access key does not have credential injection permission',
  'cred.universalKeyCannotMutate':
    'Universal-only access keys cannot create or modify managed credentials',
  'cred.scopedKeyCannotUnrestrict':
    'A realm-scoped access key cannot make a credential unrestricted',
  'cred.slugInaccessible':
    'Credential identifier is inaccessible or outside the realms allowed by this access key',
  'cred.containsExtraRealms':
    'This credential belongs to realms outside the current access key and cannot be modified via CLI',
  'cred.labelRequired': 'A display name is required when creating a credential',
  'cred.fieldNotFound': 'Credential "{slug}" does not have field "{field}"',
  'cred.notFoundOrForbidden': 'Credential not found or inaccessible to this key: {identifier}',
  'cred.duplicateTopLevelField':
    'Extra field "{field}" duplicates a top-level argument; pass it at top level instead',
  'cred.secretRequiredOnCreate': 'secret is required when creating a new credential',
  'cred.primaryFieldMismatch':
    'Credential "{slug}" uses "{primaryField}" as its default primary field; passing secret would overwrite it. To update another field (such as {hintField}), omit secret and pass it in fields instead',
  'cred.urlContainsCredentials':
    'url is a plaintext index field and must not include embedded credentials or a password-bearing DSN; put the connection string or secret in secret/fields and pass only the credential-free URL or host in url',
  'cred.conflictSummaryLine':
    '- Existing summary: slug=`{slug}` | label={label} | uris={uris} | username={username} | updatedAt=`{updatedAt}`',
  'cred.invalidExpectedUpdatedAt': 'expected_updated_at must be a valid ISO timestamp',
  'cred.slugRequiredForUpdate':
    'slug is required when updating an existing credential with expected_updated_at',
  'cred.conflictVersion':
    'Credential "{slug}" has changed; review the latest summary and retry with its current updatedAt',
  'cred.conflictSlug':
    'Credential "{slug}" already exists; to update it, confirm the summary and retry with slug and expected_updated_at',
  'cred.conflictHostUsername':
    'A credential "{slug}" already exists for this host and username; to update it, retry with that slug and expected_updated_at',
  'cred.noRevealPermission':
    'This access key does not have plaintext credential reading permission',
  'cred.revealPurposeRequired': 'A brief purpose is required when revealing credential plaintext',
  'cred.revealRateLimited': 'Credential reveal rate limit exceeded; retry after {seconds}s',

  'settings.providerIdRequired': 'Provider ID is required when reusing a saved key',
  'settings.embeddingNotConfigured': 'Embedding model is not configured or enabled',

  'models.masterKeyRequiredSave':
    'KIOKU_MASTER_KEY is not configured; cannot encrypt and save model API keys',
  'models.masterKeyRequiredRead': 'KIOKU_MASTER_KEY is missing; cannot decrypt model API key',
  'models.masterKeyMismatch': 'Unrecognized master key used to encrypt this API key',
  'models.defaultProviderName': 'Default Provider',
  'models.embeddingProviderName': 'Embedding Provider',
  'models.chatProviderName': 'Chat Provider',
  'models.duplicateProviderId': 'Provider IDs must be unique',
  'models.duplicateModelIdInProvider': 'Duplicate model ID in provider "{name}"',
  'models.slotEmbedding': 'Embedding & vector index',
  'models.slotOrganize': 'Deep organize',
  'models.slotFast': 'Fast tasks',
  'models.kindEmbedding': 'embedding',
  'models.kindChat': 'chat',
  'models.slotKindMismatch': 'Feature routing "{slot}" only supports {kind} models',
  'models.missingSlotRefs':
    'Feature routing {slots} reference a missing or deleted provider/model; clear the binding before saving',
  'models.providerOriginMismatch':
    'Base URL has a different origin from the saved provider; cannot reuse the saved API key',
  'models.requestCancelled': 'Request cancelled',
  'models.requestTimeout': 'Request timed out',
  'models.streamIdleTimeout': 'Request timed out (stream idle with no data)',
  'models.connectFailed': 'Could not connect to model service ({code})',
  'models.embedFailedPrefix': 'Embedding request failed',
  'models.chatFailedPrefix': 'Chat model request failed',
  'models.errorWithDetail': '{prefix}: {detail}',
  'models.embedCountMismatch': 'Embedding count mismatch: expected {expected}, received {actual}',
  'models.embedDimMismatch':
    'Embedding dimension mismatch: expected {expected}, model returned {actual}',
  'models.upstreamError': 'Upstream returned an error',
  'models.upstreamStreamError': 'Upstream returned a stream error',
  'models.usageSuffix': ' (output {reported} tokens, requested max {max})',
  'models.unknownValue': 'unknown',
  'models.unspecifiedValue': 'unspecified',
  'models.reasoningExhausted':
    'Chat model exhausted output token limit during reasoning without producing content{usageSuffix}; consider lowering reasoning effort for this task',
  'models.lengthTruncated': 'Chat model output was truncated at the length limit{usageSuffix}',
  'models.emptyOrNonObjectResponse': 'Chat model returned an empty or non-object response',
  'models.emptyStreamResponse': 'Chat model returned an empty stream response',
  'models.unexpectedResponseContent': 'Chat model returned unexpected content: {snippet}',
  'models.streamInterrupted': 'Chat model stream ended unexpectedly (missing completion marker)',
  'models.reasoningNotSupported':
    'Model is reachable, but this endpoint does not support the selected reasoning effort; switch to "Default"',
  'models.retryWaitNote': 'Waiting {delayMs}ms before retry',
  'models.downgradeRemoveStreamOptions': 'Retrying without stream_options',
  'models.downgradeNonStream': 'Falling back to non-streaming retry',
  'models.downgradeRemoveTemperature': 'Retrying without temperature',
  'models.downgradeRequireMct':
    'Upstream requires an output cap; retrying with max_completion_tokens={cap}',
  'models.downgradeRequireMaxTokens': 'Upstream requires an output cap; retrying with {cap}',
  'models.downgradeUseMctClamped': 'Switching to max_completion_tokens clamped to {cap}',
  'models.downgradeUseMct': 'Retrying with max_completion_tokens',
  'models.downgradeClampMaxTokens': 'Clamping output limit to {cap} and retrying',
  'models.downgradeRemoveReasoning': 'Retrying without reasoning_effort',
  'models.downgradeUnknownStreamOptions':
    'Unknown parameter error; retrying without stream_options',
  'models.downgradeUnknownReasoning': 'Unknown parameter error; retrying without reasoning_effort',
  'models.expandSmallDefault':
    'Hit small default output truncation without max_tokens; retrying with {cap}',

  'modelUsage.invalidToTime': 'Invalid end time format',
  'modelUsage.invalidFromTime': 'Invalid start time format',
  'modelUsage.fromAfterTo': 'Start time cannot be later than end time',
  'modelUsage.spanTooLong': 'Query time span cannot exceed 366 days',
  'modelUsage.hourSpanTooLong': 'Hourly aggregation time span cannot exceed 7 days',
  'modelUsage.invalidBeforeTime': 'Invalid pagination cutoff time format',
  'modelUsage.logNotFound': 'Model call log not found',

  'actor.runtimeMcp': 'MCP Client',
  'actor.runtimeGeneric': 'Generic Client',
  'actor.accessKey': 'Access Key',
  'actor.console': 'Owner · Console',
  'actor.singleTidy': 'Owner · Tidy',
  'actor.dream': 'Background Organize',
  'actor.extraction': 'Auto Summary',
  'actor.capture': 'Owner · Quick Capture',
  'actor.hygieneSweep': 'Structure Check',
  'actor.importLore': 'Data Import (Lore)',
  'actor.importKioku': 'Data Import',
  'actor.system': 'System',
  'actor.agentWithName': 'Agent · {runtime} ({name})',
  'actor.agentWithoutName': 'Agent · {runtime}',
  'actor.agentUnknownKey': 'Agent · Access Key',

  'hygiene.suspectTruncatedReason':
    'Long title with fewer than 220 characters of content; may have been overwritten by a brief update—please review manually',
  'hygiene.dirtyTitleTooLong': 'Title is {count} chars (recommended <= {max})',
  'hygiene.dirtyTitleHasDate': 'Title contains a date; keep a stable topic title',
  'hygiene.fixStripDuplicateHeading': 'Removed duplicate leading heading',
  'hygiene.fixStripLegacyGlossary': 'Removed legacy glossary line',
  'hygiene.fixRewriteLegacyLinks': 'Converted {count} legacy reference(s) to wiki links',
  'hygiene.changeSummary': 'Structure check: {details}',

  'memory.invalidValidTo': 'Invalid expiration timestamp format',
  'memory.validToTooSoon': 'Expiration time must be at least one minute in the future',
  'memory.relatedMemoriesHeading': 'Related memories',
  'memory.batchSecretWarning':
    'Suggestions with suspected plaintext credential warnings must be reviewed individually and cannot be batch-applied',
  'memory.batchRevisedDraft':
    'Revised drafts must be confirmed individually and cannot be batch-applied',
  'memory.batchNoContentRewrite':
    'Batch apply does not allow content rewrites; please review individually',
  'memory.batchMissingLinks':
    'Link suggestion has no valid target links and cannot be batch-applied',
  'memory.batchArchivedNotes':
    'Tidy suggestions with archived history notes must be reviewed individually and cannot be batch-applied',
  'memory.batchTidyContentRewrite':
    'Tidy suggestions with content rewrites must be reviewed individually and cannot be batch-applied',
  'memory.batchTidySubstantiveChange':
    'Tidy suggestions with substantive content changes must be reviewed individually and cannot be batch-applied',
  'memory.batchUnsupportedKind':
    'This suggestion type must be reviewed individually and cannot be batch-applied',
  'memory.suggestionEntryModified':
    'The referenced memory was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionBootModeModified':
    'The memory boot mode was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionContentModified':
    'The memory content was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionTitleModified':
    'The memory title was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionSummaryModified':
    'The memory summary was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionDisclosureModified':
    'The memory recall hint was modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionPropsModified':
    'The memory attributes were modified after this suggestion was generated; dismiss it or re-run organize',
  'memory.suggestionSectionChanged':
    'The target section has changed and cannot be auto-applied; dismiss it or re-run organize',
  'memory.suggestionPatchIntegrityFailed':
    'Reference integrity check failed after applying the patch; dismiss it or re-run organize',
  'memory.suggestionPatchTooLong':
    'Content exceeds the {max}-character limit after applying the patch',
  'memory.suggestionRebaseTooLong':
    'Content exceeds the {max}-character limit after automatically merging',
  'memory.suggestionRebaseMissingRefs':
    'Automatically merged content dropped newly added wiki links; dismiss it or re-run organize',
  'memory.notFoundOrHidden': 'Memory not found',
  'memory.notFound': 'Memory not found',
  'memory.versionConflictSave':
    'Version conflict: current version is {version}; please refresh before saving',
  'memory.versionConflictConcurrentSave':
    'Version conflict: memory was modified concurrently; please refresh before saving',
  'memory.versionConflictShort': 'Version conflict: current version is {version}',
  'memory.versionConflictModifiedOrDeleted':
    'Version conflict: memory was modified or deleted concurrently',
  'memory.versionConflictConcurrentRetry':
    'Version conflict: memory was modified concurrently; please refresh and try again',
  'memory.versionConflictRetry':
    'Version conflict: current version is {version}; please refresh and try again',
  'memory.versionConflictTidyPreview':
    'Version conflict: current version is {version}; regenerate the tidy preview before applying',
  'memory.episodeCannotPin':
    'Session summaries cannot be pinned directly; promote to a memory first',
  'memory.episodeCannotTidy': 'Session summaries cannot be tidied directly',
  'memory.markCheckedConsoleOnly':
    'Marking session summaries as organized is only allowed from the console',
  'memory.markCheckedEpisodeOnly': 'Only session summaries can be marked as organized',
  'memory.patchFailed': 'Failed to apply local patch: {reason}',
  'memory.patchItemFailed': 'Failed to apply local patch #{index}: {reason}',
  'memory.patchEmptyResult': 'Content cannot be empty after applying local patch',
  'memory.patchTooLong': 'Patched content exceeds the {max}-character limit',
  'memory.permanentDeleteConsoleOnly': 'Permanent deletion is only allowed from the console',
  'memory.notInTrash': 'This memory is not in the trash',
  'memory.restoreFromTrashSummary': 'Restored from trash',
  'memory.historyVersionNotFound': 'No history snapshot found for version {version}',
  'memory.restoreToVersionSummary': 'Restored to version v{version}',
  'memory.browseKindEpisode': 'Session summaries',
  'memory.browseKindEntry': 'Memories',
  'memory.browseUngrouped': 'General / Ungrouped',
  'memory.autoExtractEpisodeSummary': 'Auto-extracted session summary',
  'memory.autoUpdateEpisodeSummary': 'Auto-updated session summary',
  'memory.batchTxAborted': 'Batch apply transaction failed and was rolled back',
  'memory.suggestionNotFound': 'Suggestion not found',
  'memory.suggestionAlreadyDecided': 'This suggestion has already been processed',
  'memory.suggestionEntryDeleted':
    'The referenced memory has been deleted; this suggestion cannot be applied',
  'memory.reviseVersionCheckFailed':
    'Revision baseline version check failed; please refresh and revise or apply again',
  'memory.reviseEntryChanged':
    'The referenced memory changed again after revision; please revise again before applying',
  'memory.distillDefaultSummary': 'Distilled from session summary into memory',
  'memory.distilledToSummary': 'Distilled into [[{shortId}]]',
  'memory.mergeNeedsTwo': 'Merging duplicates requires at least two active memories',
  'memory.mergeEpisodeUnsupported': 'Session summaries cannot be merged',
  'memory.mergeRealmMismatch':
    'Memories from different realms cannot be merged; maintain them separately',
  'memory.mergeMissingLinksPart': 'wiki links {items}',
  'memory.mergeMissingRefs':
    'Merged content omitted existing references ({details}); restore them before applying',
  'memory.mergeDefaultSummary': 'Merged duplicate memories',
  'memory.mergedIntoSummary': 'Merged into [[{shortId}]]',
  'memory.mergeRedirectSummary': 'Merge redirect: {sources} → [[{target}]]',
  'memory.markStaleSummary': 'Marked stale and moved to trash: {reason}',
  'memory.linksEmpty': 'Link suggestion does not contain any valid target links',
  'memory.linksUnavailable':
    'Suggested link targets are invisible or deleted and cannot be appended',
  'memory.linksTooLong': 'Content exceeds the {max}-character limit after appending links',
  'memory.linksAddedSummary': 'Added wiki links: {targets}',
  'memory.bootModeNone': 'On-demand',
  'memory.bootModeIndex': 'Index pinned',
  'memory.bootModeFull': 'Full pinned',
  'memory.adjustBootModeSummary': 'Changed boot mode to {mode}',
  'memory.tidyDefaultSummary': 'Standardized title and structure and archived history notes',
  'memory.updateDefaultSummary': 'Updated content based on organize suggestion',
  'memory.singleTidyDefaultSummary': 'Standardized title and structure and archived history notes',
  'memory.singleTidyStagedReason': 'Staged to Organize from single-memory tidy',
  'memory.singleTidyFailed': 'Single-memory tidy failed',

  'transfer.uploadTooLarge':
    'Request body exceeds the {maxMb} MB limit; trim unrelated tables or import in batches',
  'transfer.invalidEncryptedStructure': 'Encrypted credentials block in export file is invalid',
  'transfer.wrongPassphraseOrCorrupt':
    'Incorrect passphrase or corrupted encrypted credential payload',
  'transfer.invalidDecryptedFormat': 'Decrypted credential data is not valid JSON',
  'transfer.invalidDecryptedRecords':
    'Decrypted credential records do not match the expected schema',
  'transfer.loreInvalidUrl': 'Lore URL is not a valid web address',
  'transfer.loreHttpOnly': 'Lore URL only supports http and https',
  'transfer.loreNoBasicAuth':
    'Lore URL cannot include embedded credentials; enter the API token separately',
  'transfer.loreNoQueryOrHash':
    'Lore URL cannot include query parameters or fragments; enter the service root URL',
  'transfer.loreTimeout': 'Timed out after {seconds}s while fetching Lore export',
  'transfer.loreAborted': 'Request was aborted',
  'transfer.loreNetworkError': 'Could not connect to Lore or the connection dropped',
  'transfer.loreRedirect':
    'Lore returned a redirect, which is not followed; enter the redirected URL directly',
  'transfer.loreUnauthorized': 'Lore rejected this API token',
  'transfer.loreHttpError': 'Lore returned an error (HTTP {status})',
  'transfer.loreTooLarge':
    'Lore export exceeds the {maxMb} MB limit; exclude recall events when exporting',
  'transfer.loreNotJson':
    'Lore did not return JSON; verify that the URL points to the service root path',
  'transfer.loreNotExportFile': 'Not a Lore export file',
  'transfer.loreInvalidContent': 'Invalid Lore export content: {detail}',
  'transfer.loreInvalidFormat': 'invalid format',
  'transfer.loreRowError': '{table} row {row}: {detail}',
  'transfer.loreRowDuplicate': '{table} row {row} duplicates an earlier entry',
  'transfer.loreEmptyContent': 'Node content is empty',
  'transfer.loreContentTooLong': 'Content exceeds the {max}-character limit',
  'transfer.loreNoNullChar': 'cannot contain null characters',
  'transfer.loreInvalidTime': 'invalid timestamp format',
  'transfer.loreFutureTime': 'timestamp is in the future',
  'transfer.loreMissingTable': 'missing table',
  'transfer.loreTooManyRows': 'exceeds {max} rows',
  'transfer.loreMissingTables': 'missing tables',
  'transfer.exportMasterKeyRequired':
    'KIOKU_MASTER_KEY is not configured; cannot export encrypted credentials',
  'transfer.exportPassphraseRequired':
    'An encryption passphrase is required when exporting credentials',
  'transfer.importPassphraseRequired':
    'Enter the backup decryption passphrase to preview or import managed credentials',
  'transfer.importMasterKeyRequired':
    'KIOKU_MASTER_KEY is not configured on this instance; cannot save imported credentials',
  'transfer.importedFromLore': 'Imported from Lore',
  'transfer.importedFromKioku': 'Imported from Kioku backup',
  'transfer.mdExportTitle': '# Kioku Memory Export ({date})',
  'transfer.mdExportCount': '{count} total.',
  'transfer.mdMetaShortId': 'Short ID: `{shortId}`',
  'transfer.mdMetaKind': 'Type: {kind}',
  'transfer.mdMetaProjects': 'Projects: {items}',
  'transfer.mdMetaEnvs': 'Envs: {items}',
  'transfer.mdMetaRealms': 'Realms: {items}',
  'transfer.mdMetaRuntimes': 'Clients: {items}',
  'transfer.mdMetaTopics': 'Topics: {items}',
  'transfer.mdMetaSignals': 'Signals: {text}',
  'transfer.mdMetaDisclosure': 'Recall hint: {text}',
  'transfer.mdMetaValidTo': 'Valid until: {date}',

  'recall.exactQueryEmpty': 'Exact search query cannot be empty',
  'recall.exactQueryTooShort': 'Exact search requires at least 2 characters for ASCII queries',
  'recall.hybridOffsetUnsupported':
    'offset pagination is not supported in hybrid mode (use mode: "exact" to paginate)',
  'recall.exactFilterInvalid':
    'Invalid {field} filter for exact search; provide a valid non-empty identifier',

  'runtime.setupCodeSource': '(from KIOKU_SETUP_CODE) ',
  'runtime.setupCodeBanner':
    '==================== Kioku Setup Code: {code} {source}====================',
  'runtime.setupCodeHint':
    'Open the web console and enter this code on the setup page; it expires once the owner account is created.',
} as const satisfies Record<keyof typeof zhCNApiMessages, string>
