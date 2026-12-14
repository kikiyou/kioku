import type { zhCNCommonUiMessages } from '../../zh-CN/common/ui'

export const zhTWCommonUiMessages = {
  'ui.diff.emptyBody': '正文未改動',
  'ui.diff.layoutAria': '對比排版方式',
  'ui.diff.layoutUnified': '單欄',
  'ui.diff.layoutUnifiedTitle': '單欄合併對比',
  'ui.diff.layoutSplit': '雙欄',
  'ui.diff.layoutSplitTitle': '左右雙欄對比',
  'ui.diff.contextAria': '上下文摺疊模式',
  'ui.diff.contextFolded': '精簡',
  'ui.diff.contextFoldedTitle': '摺疊未改動上下文並保持緊湊高度',
  'ui.diff.contextFull': '完整',
  'ui.diff.contextFullTitle': '展開全部未改動列與完整高度',
  'ui.diff.refold': '重新收起',
  'ui.diff.hunkProgress': '· {current}/{total} 處',
  'ui.diff.prevHunk': '上一處',
  'ui.diff.nextHunk': '下一處',
  'ui.diff.incompleteNote': '改動跨度較大，已按整段增刪展示。',
  'ui.diff.gapSingleLine': '第 {line} 列未改動',
  'ui.diff.gapLineRange': '第 {from}–{to} 列未改動',
  'ui.diff.expandDown': '向下 {count} 列',
  'ui.diff.expandAll': '展開 {count} 列',
  'ui.diff.expandUp': '向上 {count} 列',
  'ui.diff.expandFull': '展開完整對比（共 {count} 列）',
  'ui.diff.collapseView': '收起對比檢視',

  'ui.filter.placeholder': '篩選…',
  'ui.filter.inputAria': '篩選清單',
  'ui.filter.barAria': '清單篩選',
  'ui.filter.railToggle': '目錄',
  'ui.filter.clearSearch': '清除搜尋',

  'ui.readFailure.refreshPrefix': '重新整理失敗：',

  'ui.saveBar.discard': '放棄',
  'ui.saveBar.reset': '重設',
  'ui.saveBar.saveChanges': '儲存變更',
  'ui.saveBar.unsavedCount': '{count} 項未儲存',
  'ui.saveBar.idle': '暫無未儲存變更',
  'ui.saveBar.hideDiff': '收起變更',
  'ui.saveBar.showDiff': '檢視變更',

  'ui.hint.defaultLabel': '說明',

  'ui.workbench.railTitle': '目錄與篩選',
  'ui.workbench.mainLabel': '詳情',

  'ui.settingsPane.probeOk': '連線正常（{latencyMs} ms{dims}{suffix}）',
  'ui.settingsPane.probeDims': '，{dimensions} 維',
  'ui.settingsPane.probeFailed': '連線失敗：{error}{suffix}',
  'ui.settingsPane.probeUnknownReason': '未知原因',
  'ui.settingsPane.probeTestFailed': '測試失敗',
  'ui.settingsPane.usageLink': '呼叫與用量',

  'ui.secretAlert.openCredentials': '前往憑證管理',
  'ui.secretAlert.dangerHeading': '偵測到 {count} 處疑似明文憑證，建議先轉存為託管憑證並從正文移除',
  'ui.secretAlert.warningHeading': '正文疑似包含 {count} 處明文憑證，建議改存託管憑證並從正文移除',
  'ui.secretAlert.dangerHeadingNoCreds':
    '偵測到 {count} 處疑似明文憑證，建議改存憑證管理工具並從正文移除',
  'ui.secretAlert.warningHeadingNoCreds':
    '正文疑似包含 {count} 處明文憑證，建議改存憑證管理工具並從正文移除',
} as const satisfies Record<keyof typeof zhCNCommonUiMessages, string>
