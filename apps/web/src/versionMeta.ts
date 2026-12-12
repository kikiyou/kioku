import type { VersionBadgeTone, VersionDisplay, VersionNonReleaseTag } from '@kioku/contracts'

export interface VersionSummary {
  /** 主版本号或前置短提交（如 v1.3.0、61be24f）；无具体版本且无提交时为 null */
  identifier: string | null
  /** 非正式通道或状态微标（edge / dev / dirty） */
  tag: VersionNonReleaseTag | null
  tagTone: VersionBadgeTone | null
  /** identifier 本身是否就是 shortCommit（避免关于页再额外重复显示提交指纹） */
  identifierIsCommit: boolean
  /** 用于纯文本标题、无障碍标签的简洁版本串 */
  menuText: string
}

/** 将 VersionDisplay 归一化为顶栏菜单底栏、移动端抽屉底栏与关于页共用的结构化展示项 */
export function resolveVersionSummary(version: VersionDisplay): VersionSummary {
  const tag = version.nonReleaseTag
  const tagTone: VersionBadgeTone | null = tag ? (tag === 'dirty' ? 'warn' : 'neutral') : null
  const primaryLower = version.primary.toLowerCase()
  const primaryIsTag = Boolean(tag && primaryLower === tag)

  let identifier: string | null
  let identifierIsCommit: boolean
  if (primaryIsTag) {
    identifier = version.shortCommit
    identifierIsCommit = Boolean(version.shortCommit)
  } else {
    identifier = version.primary || version.shortCommit
    identifierIsCommit = Boolean(
      identifier && version.shortCommit && identifier.toLowerCase() === version.shortCommit,
    )
  }

  let menuText = 'Kioku'
  if (identifier && tag) {
    menuText = `Kioku ${identifier} · ${tag}`
  } else if (identifier) {
    menuText = `Kioku ${identifier}`
  } else if (tag) {
    menuText = `Kioku ${tag}`
  }

  return {
    identifier,
    tag,
    tagTone,
    identifierIsCommit,
    menuText,
  }
}
