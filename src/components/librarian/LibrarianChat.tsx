import { useIsCoarsePointer } from '@/hooks/use-mobile'
import { useState, useRef, useCallback, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ChatEvent } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Send, Loader2 } from 'lucide-react'
import { EmptyHint } from '@/components/ui/prose-text'
import {
  AssistantMessageView,
  type AssistantMessage,
  type ChatMessage,
} from '@/components/chat/ChatMessageParts'
import {
  useImageAttachments,
  AttachmentTray,
  AttachImageButton,
  MessageImages,
} from '@/components/chat/image-attachments'

interface LibrarianChatProps {
  storyId: string
  conversationId?: string | null
  initialInput?: string
}

export function LibrarianChat({ storyId, conversationId, initialInput }: LibrarianChatProps) {
  const queryClient = useQueryClient()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const initialInputAppliedRef = useRef<string | null>(null)
  const prevConversationIdRef = useRef<string | null | undefined>(undefined)
  const attachments = useImageAttachments({ storyId, role: 'librarian.chat' })

  // Reset state when conversationId changes
  useEffect(() => {
    if (prevConversationIdRef.current !== conversationId) {
      prevConversationIdRef.current = conversationId
      setMessages([])
      setLoaded(false)
      setError(null)
    }
  }, [conversationId])

  // Apply initial input when it changes or when component becomes visible
  useEffect(() => {
    if (initialInput && initialInput !== initialInputAppliedRef.current) {
      setInput(initialInput)
      initialInputAppliedRef.current = initialInput
      // Focus the textarea after setting input
      setTimeout(() => {
        textareaRef.current?.focus()
      }, 0)
    }
  })

  // Query key depends on whether we're in a conversation or legacy chat
  const historyQueryKey = conversationId
    ? ['librarian-conversation-history', storyId, conversationId]
    : ['librarian-chat-history', storyId]

  // Load persisted chat history on mount
  const { data: chatHistory } = useQuery({
    queryKey: historyQueryKey,
    queryFn: () => conversationId
      ? api.librarian.getConversationHistory(storyId, conversationId)
      : api.librarian.getChatHistory(storyId),
    staleTime: Infinity,
  })

  useEffect(() => {
    if (chatHistory && !loaded && !isStreaming) {
      if (chatHistory.messages.length > 0) {
        setMessages(chatHistory.messages.map((m, i) => {
          if (m.role === 'assistant') {
            return {
              role: 'assistant' as const,
              content: m.content,
              ...(m.reasoning ? { reasoning: m.reasoning } : {}),
              ...(m.toolCalls ? {
                toolCalls: m.toolCalls.map((tc, j) => ({
                  id: `history-${i}-${j}`,
                  toolName: tc.toolName,
                  args: tc.args ?? {},
                  ...(tc.result !== undefined ? { result: tc.result } : {}),
                  ...(tc.error !== undefined ? { error: tc.error } : {}),
                })),
              } : {}),
            }
          }
          return { role: 'user' as const, content: m.content, ...(m.images?.length ? { images: m.images } : {}) }
        }))
      }
      setLoaded(true)
    }
  }, [chatHistory, loaded, isStreaming])

  const isNearBottomRef = useRef(true)

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  // Track whether user is near the bottom of the scroll area
  useEffect(() => {
    const scrollArea = messagesEndRef.current?.closest('[data-radix-scroll-area-viewport]')
    if (!scrollArea) return
    const handleScroll = () => {
      const threshold = 80
      isNearBottomRef.current = scrollArea.scrollHeight - scrollArea.scrollTop - scrollArea.clientHeight < threshold
    }
    scrollArea.addEventListener('scroll', handleScroll, { passive: true })
    return () => scrollArea.removeEventListener('scroll', handleScroll)
  }, [])

  // Auto-scroll only when already near the bottom
  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom()
    }
  }, [messages, scrollToBottom])

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 400) + 'px'
  }, [input])

  const handleSend = useCallback(async () => {
    const text = input.trim()
    const images = attachments.readyIds
    if ((!text && images.length === 0) || isStreaming || attachments.isUploading) return

    setInput('')
    setError(null)
    attachments.clear()

    const userMessage: ChatMessage = { role: 'user', content: text, ...(images.length ? { images } : {}) }
    const updatedMessages = [...messages, userMessage]
    setMessages(updatedMessages)

    // Add placeholder assistant message for streaming
    const emptyAssistant: AssistantMessage = { role: 'assistant', content: '' }
    setMessages([...updatedMessages, emptyAssistant])
    setIsStreaming(true)

    try {
      // Text plus a record of the tool calls behind each assistant turn, so the
      // model sees what actually happened rather than only what it said.
      const apiMessages = updatedMessages.map(m => m.role === 'assistant' && m.toolCalls
        ? {
            role: m.role,
            content: m.content,
            toolCalls: m.toolCalls.map(tc => ({
              toolName: tc.toolName,
              args: tc.args,
              ...(tc.result !== undefined ? { result: tc.result } : {}),
              ...(tc.error !== undefined ? { error: tc.error } : {}),
            })),
          }
        : m.role === 'user' && m.images?.length
          ? { role: m.role, content: m.content, images: m.images }
          : { role: m.role, content: m.content })

      const stream = conversationId
        ? await api.librarian.conversationChat(storyId, conversationId, apiMessages)
        : await api.librarian.chat(storyId, apiMessages)
      const reader = stream.getReader()

      let currentAssistant: AssistantMessage = { role: 'assistant', content: '' }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        const event: ChatEvent = value

        switch (event.type) {
          case 'text':
            currentAssistant = { ...currentAssistant, content: currentAssistant.content + (event.text ?? '') }
            break
          case 'reasoning':
            currentAssistant = {
              ...currentAssistant,
              reasoning: (currentAssistant.reasoning ?? '') + (event.text ?? ''),
            }
            break
          case 'tool-call': {
            const existingCalls = currentAssistant.toolCalls ?? []
            currentAssistant = {
              ...currentAssistant,
              toolCalls: [...existingCalls, { id: event.id, toolName: event.toolName, args: event.args ?? {} }],
            }
            break
          }
          case 'tool-result': {
            const calls = currentAssistant.toolCalls ?? []
            currentAssistant = {
              ...currentAssistant,
              toolCalls: calls.map(tc =>
                tc.id === event.id ? { ...tc, result: event.result } : tc
              ),
            }
            break
          }
          case 'tool-error': {
            const calls = currentAssistant.toolCalls ?? []
            const known = calls.some(tc => tc.id === event.id)
            currentAssistant = {
              ...currentAssistant,
              toolCalls: known
                ? calls.map(tc => tc.id === event.id ? { ...tc, error: event.error } : tc)
                : [...calls, { id: event.id, toolName: event.toolName, args: event.args ?? {}, error: event.error }],
            }
            break
          }
          case 'error':
            setError(event.error)
            break
          case 'finish':
            // Stream done
            break
        }

        setMessages([...updatedMessages, currentAssistant])
      }

      // Always record what the tools did, even when the model wrote nothing.
      if (!currentAssistant.toolCalls) currentAssistant = { ...currentAssistant, toolCalls: [] }
      setMessages([...updatedMessages, currentAssistant])

      // Invalidate fragment queries so sidebar lists update
      await queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
      await queryClient.invalidateQueries({ queryKey: historyQueryKey })
      // Also invalidate conversation list so titles/timestamps refresh
      if (conversationId) {
        await queryClient.invalidateQueries({ queryKey: ['librarian-conversations', storyId] })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chat failed')
      // Remove the empty assistant message on error
      setMessages(updatedMessages)
    } finally {
      setIsStreaming(false)
      textareaRef.current?.focus()
    }
  }, [input, isStreaming, messages, storyId, conversationId, queryClient, historyQueryKey, attachments])

  // Touch keyboards have no Shift+Enter: Enter makes a new line, the button sends.
  const isCoarsePointer = useIsCoarsePointer()
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !isCoarsePointer) {
      e.preventDefault()
      handleSend()
    }
  }, [handleSend, isCoarsePointer])

  return (
    <div className="flex flex-col h-full" data-component-id="librarian-chat-root">
      {/* Messages area */}
      <ScrollArea className="flex-1 min-h-0" data-component-id="librarian-chat-scroll">
        <div className="p-3 space-y-3">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-center" data-component-id="librarian-chat-empty">
              <EmptyHint className="max-w-[240px]">
                Ask the librarian to make changes across your story — update characters, adjust guidelines, or reshape knowledge.
              </EmptyHint>
            </div>
          )}

          {messages.map((msg, i) => (
            <div
              key={`${msg.role}-${i}`}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-xs ${
                  msg.role === 'user'
                    ? 'bg-primary/10 text-foreground'
                    : 'bg-card/50 border border-border/30 text-foreground/80'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <AssistantMessageView
                    msg={msg}
                    streaming={isStreaming && i === messages.length - 1}
                  />
                ) : (
                  <>
                    <MessageImages storyId={storyId} ids={msg.images} className={msg.content ? 'mb-1.5' : ''} />
                    {msg.content && <div className="break-words whitespace-pre-wrap">{msg.content}</div>}
                  </>
                )}
              </div>
            </div>
          ))}

          {error && (
            <div className="text-xs text-destructive bg-destructive/5 rounded-md p-2">
              {error}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>

      {/* Input area */}
      <div
        className="border-t border-border/30 p-3 space-y-2"
        onDragOver={attachments.handleDragOver}
        onDrop={attachments.handleDrop}
      >
        <AttachmentTray attachments={attachments} />
        <div className="flex gap-2 items-end">
          <AttachImageButton attachments={attachments} disabled={isStreaming} />
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={attachments.handlePaste}
            placeholder="Ask the librarian..."
            disabled={isStreaming}
            className="min-h-[40px] max-h-[400px] resize-none text-xs bg-transparent placeholder:italic placeholder:text-muted-foreground flex-1"
            rows={1}
            data-component-id="librarian-chat-input"
          />
          <Button
            size="icon"
            className="size-8 shrink-0"
            disabled={(!input.trim() && attachments.readyIds.length === 0) || isStreaming || attachments.isUploading}
            onClick={handleSend}
            data-component-id="librarian-chat-send"
          >
            {isStreaming ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Send className="size-3.5" />
            )}
          </Button>
        </div>

        {!isCoarsePointer && (
          <p className="text-[0.625rem] text-muted-foreground text-center">
            Enter to send, Shift+Enter for newline
          </p>
        )}
      </div>
    </div>
  )
}
