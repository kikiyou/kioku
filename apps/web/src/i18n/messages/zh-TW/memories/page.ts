import type { zhCNMemoriesPageMessages } from '../../zh-CN/memories/page'

export const zhTWMemoriesPageMessages = {
  'memories.page.railTitle': '目錄與狀態',
  'memories.page.mainLabel': '記憶詳情',
  'memories.page.emptyTitle': '選擇或新建一條記憶',
  'memories.page.emptyDescription': '從左側目錄與清單切換記憶，或直接使用隨手記與新建沉澱內容。',
  'memories.page.outsideFilterNote': '目前檢視的記憶不在目前篩選結果內。',
  'memories.page.noModelsNotice':
    '目前以基礎模式執行：常駐載入、全文檢索、手動讀寫與託管憑證皆可正常使用；按需設定模型可開啟語意檢索、自動摘要與背景整理。',
  'memories.page.noModelsNoticeNoCreds':
    '目前以基礎模式執行：常駐載入、全文檢索與手動讀寫皆可正常使用；按需設定模型可開啟語意檢索、自動摘要與背景整理。',
  'memories.page.goConfigModels': '前往設定',
  'memories.page.dismissModelsNotice': '暫不提醒',
  'memories.page.selectFirstInList': '檢視清單首條',
  'memories.page.quickCapture': '隨手記',
  'memories.page.createMemory': '新建記憶',
  'memories.page.goOrganize': '前往整理',
  'memories.page.batchStartedTidy': '已發起所選 {count} 條記憶的規範整理任務',
  'memories.page.batchStartedCross': '已發起所選 {count} 條記憶的查重與關聯任務',
  'memories.page.batchStartedStandard': '已發起所選 {count} 條摘要的增量整理任務',
  'memories.page.batchAlreadyRunning': '已有整理任務正在執行',
  'memories.page.batchStartFailed': '發起批次整理失敗',
  'memories.page.batchTidyTitle': '對所選 {count} 條記憶發起規範整理？',
  'memories.page.batchCrossTitle': '對所選 {count} 條記憶發起查重與關聯？',
  'memories.page.batchStandardTitle': '對所選 {count} 條工作階段摘要發起增量整理？',
  'memories.page.batchTidyConsequence': '將對所選 {count} 條記憶呼叫對話模型執行逐條規範整理。',
  'memories.page.batchCrossConsequence': '將對所選 {count} 條記憶呼叫對話模型執行查重與關聯。',
  'memories.page.batchStandardConsequence':
    '將對所選 {count} 條工作階段摘要呼叫對話模型執行增量核查與提煉。',
  'memories.page.batchSafeConsequence': '整理結果僅寫入待確認建議，不會直接修改現有記憶。',
  'memories.page.batchAction': '開始整理',
  'memories.page.batchMarkedChecked': '已將 {count} 條摘要標記為已整理',
  'memories.page.batchMarkedCheckedPartial': '已標記 {ok} 條摘要為已整理，{failed} 條失敗',
  'memories.page.batchMarkCheckedFailed': '標記已整理失敗',
  'memories.page.batchTrashEpisodeTitle': '將所選 {count} 條工作階段摘要移入回收站？',
  'memories.page.batchTrashEpisodeConsequence':
    '移入回收站後，這 {count} 條工作階段摘要將不再參與啟動載入與後續整理。',
  'memories.page.batchTrashAction': '移入回收站',
  'memories.page.batchTrashed': '已將 {count} 條摘要移入回收站',
  'memories.page.batchTrashedPartial': '已將 {ok} 條摘要移入回收站，{failed} 條失敗',
  'memories.page.batchTrashFailed': '移入回收站失敗',
} as const satisfies Record<keyof typeof zhCNMemoriesPageMessages, string>
