// DocumentAnswerContext (对话体验重构 P2 / T3 拍板): true while rendering a
// turn container's ANSWER section — AssistantMarkdown reads it and asks
// MarkdownText to skip the settle-time modularize card regrouping, so the
// closing answer flows as one continuous document (B-channel live modules
// still append at the end). Everything outside the answer section (narration
// in the process area, loose legacy rows) keeps the default card rendering.

import { createContext } from 'react'

export const DocumentAnswerContext = createContext(false)
