import type { zhCNCommonAuthMessages } from '../../zh-CN/common/auth'

export const enCommonAuthMessages = {
  'setup.ssl.disable': 'disable (unencrypted)',
  'setup.ssl.require': 'require (encrypted, no cert verification)',
  'setup.ssl.verifyFull': 'verify-full (encrypted + verified cert)',

  'setup.verdict.passed': 'Passed',
  'setup.verdict.notice': 'Notice',
  'setup.verdict.blocked': 'Blocked',

  'setup.failureName.unreachable': 'Unreachable',
  'setup.failureName.host_not_found': 'Host not found',
  'setup.failureName.timeout': 'Connection timed out',
  'setup.failureName.auth_failed': 'Authentication failed',
  'setup.failureName.not_allowed': 'Connection rejected by server',
  'setup.failureName.database_missing': 'Database does not exist',
  'setup.failureName.permission_denied': 'Permission denied for database',
  'setup.failureName.ssl_unsupported': 'Server does not support SSL',
  'setup.failureName.ssl_failed': 'SSL handshake or certificate verification failed',
  'setup.failureName.busy': 'Server busy or starting up',
  'setup.failureName.unknown': 'Connection failed',

  'setup.failureHint.unreachable': 'Check host, port, and whether PostgreSQL is running.',
  'setup.failureHint.host_not_found': 'Check the hostname.',
  'setup.failureHint.timeout': 'Check network connectivity and firewall rules.',
  'setup.failureHint.auth_failed': 'Check the username and password.',
  'setup.failureHint.not_allowed':
    'Server pg_hba.conf does not allow this host, user, and database combination.',
  'setup.failureHint.database_missing': 'Create the database first, or switch to "Auto provision".',
  'setup.failureHint.database_missing_env':
    'Create the target database on the server, or unset DATABASE_URL and restart to use Auto provision.',
  'setup.failureHint.permission_denied': 'This role lacks CONNECT privilege on the database.',
  'setup.failureHint.ssl_unsupported':
    'Change SSL mode to disable, or enable SSL on the database server.',
  'setup.failureHint.ssl_failed':
    'Check the server certificate; use require for self-signed certificates.',
  'setup.failureHint.busy': 'Try again shortly.',
  'setup.failureHint.unknown': 'See server logs for details.',

  'setup.source.env': 'DATABASE_URL environment variable',
  'setup.source.file': 'kioku.json in data directory',

  'setup.extensionState.installed': 'Installed',
  'setup.extensionState.available': 'Available (not installed)',
  'setup.extensionState.missing': 'Missing on server',

  'setup.existing.empty': 'Empty database',
  'setup.existing.migrated': 'Empty Kioku database',
  'setup.existing.kioku': 'Existing Kioku data',
  'setup.existing.pre_baseline': 'Legacy schema (incompatible with this version)',
  'setup.existing.newer': 'Migrated by a newer version',
  'setup.existing.kiokuWithAccounts': '{label} ({count} accounts)',
  'setup.existing.kiokuNotice':
    'Will connect to the existing instance. Sign in with an existing account afterward.',

  'setup.problemName.connection': 'Unreachable',
  'setup.problemName.invalid_url': 'Invalid connection URL format',
  'setup.problemName.extension_not_installed': 'Extension not installed in database',
  'setup.problemName.extension_missing': 'Extension missing on server',
  'setup.problemName.pre_baseline': 'Legacy schema detected; clear or use a fresh database',
  'setup.problemName.newer': 'Database contains unrecognized newer migrations',
  'setup.problemName.insufficient_privilege': 'Role lacks permissions on existing tables',
  'setup.problemName.insufficient_write_privilege':
    'Missing CREATE privilege on database or public schema',
  'setup.problemName.inspect_failed': 'Failed to inspect database schema',
  'setup.problemName.master_key_missing': 'Master key missing',
  'setup.problemName.master_key_mismatch': 'Master key does not match sealed data',
  'setup.problemName.migrate_failed': 'Database migration failed',
  'setup.problemName.jobs_failed': 'Background queue failed to start',

  'setup.problemHint.invalid_url':
    'Check the connection URL syntax; URL-encode special characters like @, :, # in the password or use hex characters, then restart.',
  'setup.problemHint.extension_not_installed':
    'Run CREATE EXTENSION {extension} as a superuser in this database, or switch to "Auto provision".',
  'setup.problemHint.extension_not_installed_locked':
    'Run CREATE EXTENSION {extension} as a superuser in this database, then click "Check again" below.',
  'setup.problemHint.extension_missing':
    'Use the Kioku PostgreSQL image, or install pgvector and zhparser on the server.',
  'setup.problemHint.pre_baseline':
    'This version is incompatible with legacy schemas. Clear or use a fresh empty database.',
  'setup.problemHint.newer': 'Start the server version matching this database schema.',
  'setup.problemHint.insufficient_privilege':
    'Tables owned by another role exist in this database. Connect as their owner or use a dedicated database.',
  'setup.problemHint.insufficient_write_privilege':
    'PostgreSQL 15+ revokes public CREATE by default. Run ALTER DATABASE {database} OWNER TO {role} as a superuser (and GRANT USAGE, CREATE ON SCHEMA public TO {role} if public is not owned by the database owner), then retry.',
  'setup.problemHint.inspect_failed': 'See server logs for details.',
  'setup.problemHint.master_key_missing':
    'Database contains encrypted credentials or provider API keys, but KIOKU_MASTER_KEY is unset. Configure it and restart.',
  'setup.problemHint.master_key_mismatch':
    'KIOKU_MASTER_KEY cannot decrypt existing sealed data. Verify the key or keep KIOKU_MASTER_KEY_PREVIOUS during rotation, then restart.',
  'setup.problemHint.migrate_failed':
    'Database migration failed. Check role privileges and server logs, fix the issue, then check again.',
  'setup.problemHint.jobs_failed':
    'Background job queue could not start. Check database privileges and connection limits; see server logs.',

  'setup.row.connection': 'Connection',
  'setup.row.connectionOk': 'OK',
  'setup.row.urlFormat': 'Connection URL',
  'setup.row.role': 'Role',
  'setup.row.extension': 'Extension {name}',
  'setup.row.writePrivilege': 'Write privilege',
  'setup.row.writePrivilegeOk': 'CREATE allowed',
  'setup.row.existing': 'Existing data',
  'setup.row.access': 'Schema access',
  'setup.row.startup': 'Startup check',
  'setup.row.unrelated': 'Other tables',
  'setup.row.unrelatedCount': '{count}',
  'setup.row.unrelatedDetail':
    'Database contains non-Kioku tables. A dedicated database is recommended.',

  'setup.fact.source': 'Source',
  'setup.fact.host': 'Host',
  'setup.fact.port': 'Port',
  'setup.fact.database': 'Database',
  'setup.fact.username': 'Username',
  'setup.fact.password': 'Password',
  'setup.fact.passwordSet': 'Set',
  'setup.fact.passwordUnset': 'Not set',
  'setup.fact.ssl': 'SSL',

  'setup.lockedHint.env': 'Update DATABASE_URL and restart the server.',
  'setup.lockedHint.file': 'Edit kioku.json in the data directory and restart the server.',

  'auth.login.title': 'Sign in',
  'auth.login.username': 'Username',
  'auth.login.password': 'Password',
  'auth.login.usernameRequired': 'Enter username',
  'auth.login.passwordRequired': 'Enter password',
  'auth.login.hidePasswordAria': 'Hide password',
  'auth.login.showPasswordAria': 'Show password',
  'auth.login.submit': 'Sign in',
  'auth.login.failed': 'Sign in failed',

  'auth.setup.title': 'Setup',
  'auth.setup.stepsAria': 'Setup steps',
  'auth.setup.stepDatabase': '1 Database',
  'auth.setup.stepAdmin': '2 Account',
  'auth.setup.stepAdminSkipped': '2 Existing account',
  'auth.setup.stepModels': '3 Models',
  'auth.setup.modeFill': 'Existing database',
  'auth.setup.modeProvision': 'Auto provision',
  'auth.setup.modeAria': 'Connection method',
  'auth.setup.pasteUrlToggle': 'Parse connection URL',
  'auth.setup.pasteUrlPlaceholder':
    'postgres://kioku:password@127.0.0.1:5432/kioku?sslmode=require',
  'auth.setup.pasteUrlAria': 'Database connection URL',
  'auth.setup.pasteUrlApply': 'Fill fields',
  'auth.setup.pasteUrlHelp': 'Parsed locally in the browser and cleared immediately after filling.',
  'auth.setup.pasteUrlDone': 'Fields filled from connection URL. Click "Check" to verify.',
  'auth.setup.pasteUrlInvalid':
    'Invalid URL. Must start with postgres:// or postgresql:// and include host, username, and database.',
  'auth.setup.loadFailed': 'Failed to load setup status',
  'auth.setup.missingCode': 'Enter the setup code',
  'auth.setup.codeVerified': 'Setup code verified',
  'auth.setup.checkFailed': 'Check failed',
  'auth.setup.connectFailed': 'Connection failed',
  'auth.setup.provisionFailed': 'Provisioning failed',
  'auth.setup.initFailed': 'Setup failed',
  'auth.setup.masterKeyMissingTitle': 'Master key not configured',
  'auth.setup.masterKeyMissingDetail':
    'Managed credentials and model API key encryption are unavailable. Set KIOKU_MASTER_KEY and restart the server.',
  'auth.setup.setupCode': 'Setup code',
  'auth.setup.setupCodeHelp': 'Printed in server startup logs',
  'auth.setup.hideDbPasswordAria': 'Hide database password',
  'auth.setup.showDbPasswordAria': 'Show database password',
  'auth.setup.check': 'Check',
  'auth.setup.connect': 'Save & connect',
  'auth.setup.connectExisting': 'Connect & sign in',
  'auth.setup.provisionIntro':
    'Create an application role and database, saving only the application role credentials.',
  'auth.setup.provisionRuleLabel': 'Provisioning details',
  'auth.setup.provisionRuleDetail':
    'Creates an app role with a random password owning the new database and installs vector and zhparser extensions. The superuser password is used once and never saved or logged.',
  'auth.setup.superuser': 'Superuser',
  'auth.setup.superuserPassword': 'Superuser password',
  'auth.setup.hideSuperuserPasswordAria': 'Hide superuser password',
  'auth.setup.showSuperuserPasswordAria': 'Show superuser password',
  'auth.setup.maintenanceDb': 'Maintenance DB',
  'auth.setup.maintenanceDbHelp': 'Initial database for superuser connection',
  'auth.setup.newRole': 'New role',
  'auth.setup.newDatabase': 'New database',
  'auth.setup.identifierHelp': 'Lowercase letters, digits, and underscores',
  'auth.setup.createAndConnect': 'Create & connect',
  'auth.setup.switchToFill': 'Switch to existing database',
  'auth.setup.checkResults': 'Check results',
  'auth.setup.adminIntro': 'Create the owner account for this instance.',
  'auth.setup.connectedDb': 'Connected to database {database}.',
  'auth.setup.connectedOverview': 'Connected to {database} ({host}:{port})',
  'auth.setup.targetOverview': 'Target {database} ({host}:{port})',
  'auth.setup.connectionDetails': 'Details',
  'auth.setup.connectionFrom': 'Configured via {source}',
  'auth.setup.usernameHelp': 'Lowercase letters, digits, and _.-',
  'auth.setup.displayName': 'Display name',
  'auth.setup.passwordHelp': 'At least 10 characters',
  'auth.setup.hideAdminPasswordAria': 'Hide admin password',
  'auth.setup.showAdminPasswordAria': 'Show admin password',
  'auth.setup.featuresHeading': 'System features',
  'auth.setup.featuresHint': 'Change anytime in Settings · System Features',
  'auth.setup.featureCredentialsTitle': 'Managed credentials',
  'auth.setup.featureCredentialsDesc':
    'Encrypt and store passwords and tokens for CLI injection and client access. Leave off if already using Bitwarden, 1Password, or another manager.',
  'auth.setup.featureCredentialsAria': 'Managed credentials toggle',
  'auth.setup.featureOn': 'Enabled',
  'auth.setup.featureOff': 'Off for now',
  'auth.setup.createAndLogin': 'Create & sign in',

  'auth.onboarding.intro':
    'Configure a chat model and a 1024-dim embedding model to activate session summaries, background organization, and semantic search, or configure them later in Settings.',
  'auth.onboarding.saveAndEnter': 'Save & continue',
  'auth.onboarding.skipLater': 'Configure later',
  'auth.onboarding.skipFailed': 'Failed to skip. Please try again.',
  'auth.onboarding.savedWithAutoOrganize':
    'Model configuration saved; incremental organize enabled automatically',
  'auth.onboarding.skipImpactNotice':
    'If skipped, startup loading, full-text search, manual editing, and managed credentials still work. Session summaries will not be recorded retroactively, and organization and semantic search stay off; adding an embedding model later automatically indexes existing memories.',
  'auth.onboarding.skipImpactNoticeNoCreds':
    'If skipped, startup loading, full-text search, and manual editing still work. Session summaries will not be recorded retroactively, and organization and semantic search stay off; adding an embedding model later automatically indexes existing memories.',

  'auth.authorize.title': 'Browser Authorization',
  'auth.authorize.codeIntro':
    'Enter the 8-letter verification code shown in the CLI to issue access keys.',
  'auth.authorize.codeLabel': 'Verification code',
  'auth.authorize.codePlaceholder': 'e.g. BCDF-GHJK',
  'auth.authorize.codeFormatError': 'Invalid verification code format',
  'auth.authorize.codeInvalidOrExpired':
    'Verification code is invalid or expired. Check the CLI output and try again.',
  'auth.authorize.codeLookupFailed': 'Failed to look up verification code',
  'auth.authorize.backToKeys': 'Back to Clients & Keys',
  'auth.authorize.goToMemories': 'Go to Memories',
  'auth.authorize.backToMemories': 'Back to Memories',
  'auth.authorize.expiredNotice':
    'This verification code has expired. Start browser authorization again from the CLI.',
  'auth.authorize.reenter': 'Re-enter code',
  'auth.authorize.factMachine': 'Client',
  'auth.authorize.factAddr': 'IP address',
  'auth.authorize.factExpires': 'Expires',
  'auth.authorize.targetsHeading': 'Target clients',
  'auth.authorize.keyNamePlaceholder': 'Access key name',
  'auth.authorize.keyNameAria': 'Access key name for {client}',
  'auth.authorize.keyNameMissing': 'Enter an access key name',
  'auth.authorize.keyNameWithClient': '{base} ({client})',
  'auth.authorize.selectClientError': 'Select at least one client',
  'auth.authorize.envAndPermHeading': 'Environments & permissions',
  'auth.authorize.envAndPermHint':
    'Environments match OS or custom host tags during startup loading and recall. Allowed realms enforce a hard boundary returning only matching and shared memories.',
  'auth.authorize.envsLabel': 'Environments (optional)',
  'auth.authorize.customEnvPlaceholder': 'e.g. home-24',
  'auth.authorize.customEnvAria': 'Custom environment',
  'auth.authorize.envsHelp':
    'Use OS tags (mac, linux, win) or custom host tags (e.g. home-24). Multiple tags match any; tag only the host slug to isolate host-specific memories.',
  'auth.authorize.allowedRealmsLabel': 'Allowed realms boundary',
  'auth.authorize.realmModeAll': 'All realms',
  'auth.authorize.realmModeScoped': 'Scoped realms',
  'auth.authorize.realmModeGeneric': 'Shared only',
  'auth.authorize.customRealmPlaceholder': 'Add realm',
  'auth.authorize.customRealmAria': 'Custom allowed realm',
  'auth.authorize.scopedEmptyHelp':
    'With no realms selected, access is equivalent to "Shared only" (unscoped memories only).',
  'auth.authorize.genericHelp':
    'Can access unscoped shared memories only. Credential injection requires specific realms or "All realms".',
  'auth.authorize.focusRealmsLabel': 'Startup focus realms (optional)',
  'auth.authorize.customFocusPlaceholder': 'Add focus realm',
  'auth.authorize.customFocusAria': 'Custom startup focus realm',
  'auth.authorize.focusOutOfScope':
    'Focus realms {realms} are outside the allowed scope above; startup focus applies only within allowed realms.',
  'auth.authorize.focusHelp':
    'Used as the default focus for startup loading and recall without widening allowed realms.',
  'auth.authorize.canWrite': 'Allow writing memories',
  'auth.authorize.canWriteHelp':
    'When off, the key is read-only and will not create memories or record session summaries.',
  'auth.authorize.invalidCustomSlug': 'Fix invalid custom environment or realm tags first',
  'auth.authorize.deny': 'Deny',
  'auth.authorize.approve': 'Approve & issue',
  'auth.authorize.grantInvalidApprove':
    'This authorization request has expired or was already processed. Restart from the CLI.',
  'auth.authorize.approveFailed': 'Approval failed. Please try again.',
  'auth.authorize.grantInvalidDeny':
    'This authorization request has expired or was already processed.',
  'auth.authorize.denyFailed': 'Denial failed. Please try again.',
  'auth.authorize.approvedNotice':
    'Approved. The CLI client will retrieve the access keys within seconds.',
  'auth.authorize.viewKeys': 'View access keys',
  'auth.authorize.deniedNotice': 'Browser authorization request denied.',
  'auth.authorize.nextRequest': 'Handle another',

  'auth.dbUnavailable.title': 'Database Unavailable',
  'auth.dbUnavailable.failedTitle': 'Startup check failed',
  'auth.dbUnavailable.reasonLabel': 'Reason',
  'auth.dbUnavailable.description':
    'The server cannot reach the database and is retrying automatically. The previous page will resume once the connection recovers.',
  'auth.dbUnavailable.failedDescription':
    'The configured database did not pass startup checks. Read-only diagnostics are shown while API endpoints remain paused. Fix the blocked items below, then check again or restart.',
  'auth.dbUnavailable.troubleshoot':
    'If this persists, check whether the database is running. {hint}',
  'auth.dbUnavailable.failedTroubleshoot': 'To change the database configuration: {hint}',
  'auth.dbUnavailable.recheck': 'Check again',
  'auth.dbUnavailable.checkFailed':
    'Connection check failed; the server is not responding. Retrying automatically.',
  'auth.dbUnavailable.lastChecked': 'Last checked: {time}',

  'auth.unavailable.assetsTitle': 'Page assets updated',
  'auth.unavailable.assetsDesc':
    'The server may have upgraded and cached page assets are outdated. Reload the page to return.',
  'auth.unavailable.assetsHint':
    'If reloading still fails, inspect the server process and reverse proxy.',
  'auth.unavailable.reloadPage': 'Reload page',
  'auth.unavailable.title': 'Unable to reach server',
  'auth.unavailable.desc':
    'The server may be restarting or upgrading. Retry shortly to return to the previous page.',
  'auth.unavailable.hint':
    'If this persists, check the server process, database, and reverse proxy status.',
  'auth.unavailable.stillUnreachable': 'Still unreachable ({time})',
} as const satisfies Record<keyof typeof zhCNCommonAuthMessages, string>
