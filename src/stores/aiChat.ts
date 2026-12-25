import { ref, computed } from 'vue'
import { defineStore } from 'pinia'

import { aiApi, chatModelsApi } from '@/api'
import { isCanceledRequest } from '@/api/client'
import { useApiError } from '@/composables'
import { useAiUsageStore } from '@/stores/aiUsage'
import { useUiStore } from '@/stores/ui'
import type {
  ChatAttachment,
  ChatDetail,
  ChatListItem,
  ChatMessage,
  ChatModelOption,
  MessagePart,
  ToolPart,
} from '@/types/chat'

const MODEL_STORAGE_KEY = 'ai:selectedModelId'
const PENDING_CHAT_ID = 'pending'

// Below md the chat list overlays the conversation instead of docking beside it, so it
// starts closed and dismisses itself once a chat is picked. Presentation stays in CSS;
// this is the one thing that genuinely differs in behavior
const isSidebarDocked = () => window.matchMedia('(min-width: 768px)').matches

function findTool(parts: MessagePart[], id: string | null) {
  return parts.find((part): part is ToolPart => part.type === 'tool' && part.id === id)
}

export const useAiChatStore = defineStore('aiChat', () => {
  const { handleApiError, withLoading } = useApiError()
  const uiStore = useUiStore()
  const aiUsageStore = useAiUsageStore()

  const isOpen = ref(false)
  const isSidebarOpen = ref(isSidebarDocked())

  const chatModels = ref<ChatModelOption[]>([])
  const selectedModelId = ref<string>(localStorage.getItem(MODEL_STORAGE_KEY) || '')

  const chats = ref<ChatListItem[]>([])
  const isLoadingChats = ref(false)
  const searchQuery = ref('')

  const currentChat = ref<ChatDetail | null>(null)
  const isLoadingChat = ref(false)
  const isSending = ref(false)
  // Last send failure, shown inline in the message list. A toast alone is easy
  // to miss, and a failed completion otherwise looks like nothing happened.
  const sendError = ref<string>('')

  const selectedModel = computed(
    () =>
      chatModels.value.find((m) => m.id === selectedModelId.value) || chatModels.value[0] || null,
  )

  const filteredChats = computed(() => {
    const q = searchQuery.value.trim().toLowerCase()
    if (!q) return chats.value
    return chats.value.filter((c) => c.title.toLowerCase().includes(q))
  })

  const isPendingChat = computed(() => currentChat.value?.id === PENDING_CHAT_ID)

  // The chat's model left the catalog; the next reply goes to the selected model instead.
  const retiredModel = computed(() => {
    const model = currentChat.value?.chatModel
    if (!model?.id || !chatModels.value.length) return null
    return chatModels.value.some((m) => m.id === model.id) ? null : model
  })

  function selectModel(modelId: string) {
    selectedModelId.value = modelId
    localStorage.setItem(MODEL_STORAGE_KEY, modelId)
  }

  /** The model new chats start with — the user's last explicit pick. */
  function preferredModelId(): string {
    const stored = localStorage.getItem(MODEL_STORAGE_KEY) || ''
    if (stored && chatModels.value.some((m) => m.id === stored)) return stored
    return chatModels.value[0]?.id || ''
  }

  /** Extract the API's message so the user sees why it failed, not a generic line. */
  function extractErrorMessage(e: unknown): string {
    const msg = (e as { msg?: unknown })?.msg
    if (typeof msg === 'string' && msg.trim()) return msg
    return 'Failed to get a response from MemoryfulAI. Please try again.'
  }

  async function fetchChatModels() {
    try {
      const res = await chatModelsApi.getChatModels()
      if (res.code === 200 && res.data) {
        chatModels.value = res.data
        if (!selectedModelId.value || !res.data.some((m) => m.id === selectedModelId.value)) {
          selectModel(res.data[0]?.id || '')
        }
      }
    } catch (e) {
      handleApiError(e)
    }
  }

  async function fetchChats() {
    isLoadingChats.value = true
    await withLoading(async () => {
      const res = await aiApi.getChats()
      if (res.code === 200 && res.data) {
        chats.value = res.data
        return true
      }
      return false
    })
    isLoadingChats.value = false
  }

  async function openChat(id: string) {
    if (!isSidebarDocked()) isSidebarOpen.value = false
    if (currentChat.value?.id === id) return
    isLoadingChat.value = true
    sendError.value = ''
    try {
      const [res] = await Promise.all([
        aiApi.getChat(id),
        chatModels.value.length ? null : fetchChatModels(),
      ])
      if (res.code === 200 && res.data) {
        currentChat.value = res.data
        // The picker follows the chat, unless its model was retired. Not persisted: that
        // stays the new-chat default.
        const chatModelId = res.data.chatModel?.id || res.data.modelId
        selectedModelId.value = chatModels.value.some((m) => m.id === chatModelId)
          ? chatModelId
          : preferredModelId()
      }
    } catch (e) {
      if (isCanceledRequest(e)) return
      handleApiError(e)
      uiStore.showToast('Could not load that chat', 'error')
    } finally {
      isLoadingChat.value = false
    }
  }

  function startNewChat() {
    if (!isSidebarDocked()) isSidebarOpen.value = false
    currentChat.value = null
    sendError.value = ''
    // Back to the user's own default, rather than inheriting the model of
    // whichever chat happened to be open.
    selectedModelId.value = preferredModelId()
  }

  async function sendMessage(content: string) {
    const trimmed = content.trim()
    if (!trimmed || isSending.value || aiUsageStore.isOverBudget) return false
    isSending.value = true
    sendError.value = ''

    // Timestamped locally so it renders immediately; the server's value replaces
    // it when the stream starts.
    const userMessage: ChatMessage = {
      role: 'user',
      parts: [{ type: 'text', text: trimmed }],
      createdAt: new Date().toISOString(),
    }
    const isNewChat = !currentChat.value

    if (currentChat.value) {
      currentChat.value.messages.push(userMessage)
    } else {
      currentChat.value = {
        id: PENDING_CHAT_ID,
        title: 'New chat',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        userId: '',
        modelId: selectedModelId.value,
        chatModel: selectedModel.value ?? { id: '', label: 'Auto', name: 'auto' },
        messages: [userMessage],
      }
    }

    // Read both back out of the array so we mutate Vue's reactive proxies rather
    // than the raw objects we pushed.
    const sent = currentChat.value!.messages[currentChat.value!.messages.length - 1]
    currentChat.value!.messages.push({ role: 'assistant', parts: [], streaming: true })
    const reply = currentChat.value!.messages[currentChat.value!.messages.length - 1]

    let streamError = ''
    let saved = false

    try {
      await aiApi.streamCompletion(
        {
          chatId: isNewChat ? null : currentChat.value!.id,
          modelId: selectedModelId.value || null,
          content: trimmed,
        },
        {
          onStart: ({ chatId, title, createdAt }) => {
            if (!currentChat.value) return
            currentChat.value.id = chatId
            currentChat.value.title = title
            if (createdAt) sent.createdAt = createdAt
          },
          onToken: (text) => {
            const last = reply.parts[reply.parts.length - 1]
            if (last?.type === 'text') last.text += text
            else reply.parts.push({ type: 'text', text })
          },
          onToolCall: ({ id, name, args }) => {
            reply.parts.push({ type: 'tool', id, name, args, failed: false, running: true })
          },
          onToolResult: ({ id, failed, result }) => {
            const tool = findTool(reply.parts, id)
            if (tool) Object.assign(tool, { running: false, failed, result })
          },
          onDone: ({ chatId, title, parts, status, createdAt }) => {
            saved = true
            if (!currentChat.value) return
            currentChat.value.id = chatId
            currentChat.value.title = title
            if (selectedModel.value) {
              currentChat.value.modelId = selectedModel.value.id
              currentChat.value.chatModel = selectedModel.value
            }
            // The saved parts, so a reload shows exactly this, plus the results they don't hold.
            const streamed = reply.parts
            reply.parts = parts.map((part) =>
              part.type === 'tool'
                ? { ...part, result: findTool(streamed, part.id)?.result }
                : part,
            )
            reply.status = status
            if (createdAt) reply.createdAt = createdAt
          },
          onError: (message) => {
            streamError = message
          },
        },
      )

      if (streamError) {
        // A saved failed reply says so in its own bubble.
        if (reply.status === 'failed') {
          reply.stopReason = streamError
          // The budget may be what stopped it, and that locks the input.
          void aiUsageStore.fetchUsage()
        } else {
          sendError.value = streamError
        }
        uiStore.showToast(streamError, 'error')
      }

      // Nothing came back at all — treat it as a failure rather than leaving an
      // empty bubble sitting in the chat. A new chat is only stored once `done` arrives.
      if ((!reply.parts.length && reply.status !== 'failed') || (isNewChat && !saved)) {
        if (!streamError) {
          sendError.value = 'MemoryfulAI returned an empty response. Please try again.'
          uiStore.showToast(sendError.value, 'error')
        }
        currentChat.value?.messages.pop()
        currentChat.value?.messages.pop()
        if (isNewChat) currentChat.value = null
        return false
      }

      if (isNewChat) {
        // Refresh the sidebar in the background: awaiting it here kept the
        // typing indicator on screen for a second after the reply rendered.
        void fetchChats()
      }
      return !streamError
    } catch (e) {
      if (isCanceledRequest(e)) return false
      handleApiError(e)
      sendError.value = extractErrorMessage(e)
      uiStore.showToast(sendError.value, 'error')
      if ((e as { code?: unknown })?.code === 429) void aiUsageStore.fetchUsage()
      // roll back the placeholder and the optimistic user message so it can be retried
      currentChat.value?.messages.pop()
      currentChat.value?.messages.pop()
      // A failed first message never became a real chat, so drop back to the
      // welcome view; the error banner explains why.
      if (isNewChat) currentChat.value = null
      return false
    } finally {
      reply.streaming = false
      isSending.value = false
    }
  }

  async function renameChat(id: string, title: string) {
    try {
      await aiApi.renameChat(id, title)
      const item = chats.value.find((c) => c.id === id)
      if (item) item.title = title
      if (currentChat.value?.id === id) currentChat.value.title = title
    } catch (e) {
      if (isCanceledRequest(e)) return
      handleApiError(e)
      uiStore.showToast('Failed to rename chat', 'error')
    }
  }

  async function deleteChat(id: string) {
    try {
      await aiApi.deleteChat(id)
      chats.value = chats.value.filter((c) => c.id !== id)
      if (currentChat.value?.id === id) currentChat.value = null
    } catch (e) {
      if (isCanceledRequest(e)) return
      handleApiError(e)
      uiStore.showToast('Failed to delete chat', 'error')
    }
  }

  function open() {
    isOpen.value = true
    if (!chatModels.value.length) fetchChatModels()
    if (!chats.value.length) fetchChats()
  }

  function close() {
    isOpen.value = false
  }

  function toggle() {
    if (isOpen.value) close()
    else open()
  }

  function toggleSidebar() {
    isSidebarOpen.value = !isSidebarOpen.value
  }

  const draft = ref('')

  /** Context carried alongside the draft: shown as a chip, sent as a prefix. */
  const attachment = ref<ChatAttachment | null>(null)

  function attach(next: ChatAttachment) {
    attachment.value = next
  }

  function clearAttachment() {
    attachment.value = null
  }

  // The rename editor lives on the sidebar row, so the header asks for it rather than
  // owning a second one. Bumped per request so renaming the same chat twice re-triggers.
  const renameRequest = ref<{ id: string; seq: number } | null>(null)

  function requestRename(id: string) {
    isSidebarOpen.value = true
    renameRequest.value = { id, seq: (renameRequest.value?.seq ?? 0) + 1 }
  }

  return {
    draft,
    attachment,
    attach,
    clearAttachment,
    renameRequest,
    requestRename,
    isOpen,
    isSidebarOpen,
    chatModels,
    selectedModelId,
    selectedModel,
    chats,
    filteredChats,
    isLoadingChats,
    searchQuery,
    currentChat,
    isLoadingChat,
    isSending,
    sendError,
    isPendingChat,
    retiredModel,
    selectModel,
    fetchChatModels,
    fetchChats,
    openChat,
    startNewChat,
    sendMessage,
    renameChat,
    deleteChat,
    open,
    close,
    toggle,
    toggleSidebar,
  }
})

export default useAiChatStore
