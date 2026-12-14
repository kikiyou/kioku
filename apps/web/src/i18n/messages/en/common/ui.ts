import type { zhCNCommonUiMessages } from '../../zh-CN/common/ui'

export const enCommonUiMessages = {
  'ui.diff.emptyBody': 'No content changes',
  'ui.diff.layoutAria': 'Diff layout',
  'ui.diff.layoutUnified': 'Unified',
  'ui.diff.layoutUnifiedTitle': 'Unified diff view',
  'ui.diff.layoutSplit': 'Split',
  'ui.diff.layoutSplitTitle': 'Side-by-side split diff',
  'ui.diff.contextAria': 'Context folding mode',
  'ui.diff.contextFolded': 'Compact',
  'ui.diff.contextFoldedTitle': 'Collapse unchanged context and keep compact height',
  'ui.diff.contextFull': 'Full',
  'ui.diff.contextFullTitle': 'Show all unchanged lines at full height',
  'ui.diff.refold': 'Collapse again',
  'ui.diff.hunkProgress': '· {current}/{total}',
  'ui.diff.prevHunk': 'Prev',
  'ui.diff.nextHunk': 'Next',
  'ui.diff.incompleteNote': 'Large diff span; displayed as whole-block additions and deletions.',
  'ui.diff.gapSingleLine': 'Line {line} unchanged',
  'ui.diff.gapLineRange': 'Lines {from}–{to} unchanged',
  'ui.diff.expandDown': '{count} down',
  'ui.diff.expandAll': 'Expand {count}',
  'ui.diff.expandUp': '{count} up',
  'ui.diff.expandFull': 'Expand full diff ({count} lines)',
  'ui.diff.collapseView': 'Collapse diff',

  'ui.filter.placeholder': 'Filter…',
  'ui.filter.inputAria': 'Filter list',
  'ui.filter.barAria': 'List filters',
  'ui.filter.railToggle': 'Menu',
  'ui.filter.clearSearch': 'Clear search',

  'ui.readFailure.refreshPrefix': 'Refresh failed: ',

  'ui.saveBar.discard': 'Discard',
  'ui.saveBar.reset': 'Reset',
  'ui.saveBar.saveChanges': 'Save changes',
  'ui.saveBar.unsavedCount': '{count} unsaved',
  'ui.saveBar.idle': 'No unsaved changes',
  'ui.saveBar.hideDiff': 'Hide changes',
  'ui.saveBar.showDiff': 'View changes',

  'ui.hint.defaultLabel': 'Help',

  'ui.workbench.railTitle': 'Directory & filters',
  'ui.workbench.mainLabel': 'Details',

  'ui.settingsPane.probeOk': 'Connected ({latencyMs} ms{dims}{suffix})',
  'ui.settingsPane.probeDims': ', {dimensions} dims',
  'ui.settingsPane.probeFailed': 'Connection failed: {error}{suffix}',
  'ui.settingsPane.probeUnknownReason': 'Unknown error',
  'ui.settingsPane.probeTestFailed': 'Test failed',
  'ui.settingsPane.usageLink': 'Usage & Logs',

  'ui.secretAlert.openCredentials': 'Open credentials',
  'ui.secretAlert.dangerHeading':
    'Detected {count} possible plaintext secrets; save as managed credentials and remove from content',
  'ui.secretAlert.warningHeading':
    'Content may contain {count} plaintext secrets; store as managed credentials and remove from content',
  'ui.secretAlert.dangerHeadingNoCreds':
    'Detected {count} possible plaintext credentials; move to a credential manager and remove from content',
  'ui.secretAlert.warningHeadingNoCreds':
    'Content may contain {count} plaintext credentials; move to a credential manager and remove from content',
} as const satisfies Record<keyof typeof zhCNCommonUiMessages, string>
