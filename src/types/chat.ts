/** Just enough of a model to name it in the UI. */
export interface ChatModelRef {
  id: string
  label: string
  provider: string
}

export interface ChatModelOption {
  id: string
  label: string
  name: string
  provider: string
  maxMessageChars: number
}

export type ChatRole = 'system' | 'user' | 'assistant'

export interface TextPart {
  type: 'text'
  text: string
}

export interface ToolPart {
  type: 'tool'
  id: string | null
  name: string
  args: Record<string, unknown>
  failed: boolean
  /** Only set while streaming. */
  running?: boolean
  /** Only known until the chat is loaded again: results aren't saved. */
  result?: string
}

export type MessagePart = TextPart | ToolPart

export type MessageStatus = 'complete' | 'failed'

export interface ChatMessage {
  role: ChatRole
  parts: MessagePart[]
  status?: MessageStatus
  /** Only known until the chat is loaded again: the reason isn't saved. */
  stopReason?: string
  createdAt?: string | null
  /** True while this message is still being streamed in. */
  streaming?: boolean
}

export interface ChatListItem {
  id: string
  title: string
  createdAt: string
}

export interface ChatDetail extends ChatListItem {
  userId: string
  modelId: string
  messages: ChatMessage[]
  updatedAt: string
  chatModel: ChatModelOption
}

/**
 * Something the user pinned to the next message. Shown as a chip above the input;
 * `content` is prefixed to what they send.
 */
export interface ChatAttachment {
  label: string
  icon: string
  content: string
}
