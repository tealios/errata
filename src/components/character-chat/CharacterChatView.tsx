import { useIsCoarsePointer } from '@/hooks/use-mobile'
import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ChatEvent, type Fragment } from '@/lib/api'
import type { PersonaMode, CharacterChatConversationSummary } from '@/lib/api/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Send, Loader2 } from 'lucide-react'
import { Caption, EmptyHint } from '@/components/ui/prose-text'
import {
  AssistantMessageView,
  type AssistantMessage,
  type ChatMessage,
} from '@/components/chat/ChatMessageParts'
import { CharacterAvatar } from '@/components/shared/CharacterAvatar'
import { ChatConfig } from './ChatConfig'
import {
  useImageAttachments,
  AttachmentTray,
  AttachImageButton,
  MessageImages,
} from '@/components/chat/image-attachments'
import { ConversationList } from './ConversationList'

interface CharacterChatViewProps {
  storyId: string
  initialCharacterId?: string | null
  onClose: () => void
}

export function CharacterChatView({ storyId, initialCharacterId, onClose }: CharacterChatViewProps) {
  const queryClient = useQueryClient()

  // Config state
  const [characterId, setCharacterId] = useState<string | null>(initialCharacterId ?? null)
  const [persona, setPersona] = useState<PersonaMode>({ type: 'stranger' })
  const [storyPointId, setStoryPointId] = useState<string | null>(null)

  // Conversation state
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showConversations, setShowConversations] = useState(false)
  const attachments = useImageAttachments({ storyId, role: 'character-chat.chat' })

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Data queries
  const { data: allFragments } = useQuery({
    queryKey: ['fragments', storyId],
    queryFn: () => api.fragments.list(storyId),
  })

  const { data: proseChain } = useQuery({
    queryKey: ['prose-chain', storyId],
    queryFn: () => api.proseChain.get(storyId),
  })

  const characters = (allFragments ?? []).filter((f) => f.type === 'character')
  const proseFragments = (allFragments ?? []).filter((f) => f.type === 'prose')

  // Build media lookup for character portraits
  const mediaById = useMemo(() => {
    const map = new Map<string, Fragment>()
    for (const f of allFragments ?? []) {
      if (f.type === 'image' || f.type === 'icon') map.set(f.id, f)
    }
    return map
  }, [allFragments])

  // Auto-select first character if none selected
  useEffect(() => {
    if (!characterId && characters.length > 0) {
      setCharacterId(characters[0].id)
    }
  }, [characterId, characters])

  const selectedCharacter = characters.find((c) => c.id === characterId)

  // Scroll to bottom on new messages (only if already near bottom)
  const isNearBottomRef = useRef(true)

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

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

  // Handle character change — reset conversation
  const handleCharacterChange = useCallback((id: string) => {
    setCharacterId(id)
    setConversationId(null)
    setMessages([])
    setError(null)
  }, [])

  // Start new conversation
  const startNewConversation = useCallback(() => {
    setConversationId(null)
    setMessages([])
    setError(null)
    setShowConversations(false)
    textareaRef.current?.focus()
  }, [])

  // Resume a conversation
  const resumeConversation = useCallback(async (conv: CharacterChatConversationSummary) => {
    try {
      const full = await api.characterChat.getConversation(storyId, conv.id)
      setCharacterId(full.characterId)
      setPersona(full.persona)
      setStoryPointId(full.storyPointFragmentId)
      setConversationId(full.id)
      setMessages(full.messages.map((m) => {
        if (m.role === 'assistant') {
          return {
            role: 'assistant' as const,
            content: m.content,
            ...(m.reasoning ? { reasoning: m.reasoning } : {}),
          }
        }
        return { role: 'user' as const, content: m.content, ...(m.images?.length ? { images: m.images } : {}) }
      }))
      setError(null)
      setShowConversations(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversation')
    }
  }, [storyId])

  // Send a message
  const handleSend = useCallback(async () => {
    const text = input.trim()
    const images = attachments.readyIds
    if ((!text && images.length === 0) || isStreaming || !characterId || attachments.isUploading) return

    setInput('')
    setError(null)
    attachments.clear()

    const userMessage: ChatMessage = { role: 'user', content: text, ...(images.length ? { images } : {}) }
    const updatedMessages = [...messages, userMessage]
    setMessages(updatedMessages)

    // Add placeholder assistant message
    const emptyAssistant: AssistantMessage = { role: 'assistant', content: '' }
    setMessages([...updatedMessages, emptyAssistant])
    setIsStreaming(true)

    try {
      // Create conversation on first message if needed
      let activeConvId = conversationId
      if (!activeConvId) {
        const conv = await api.characterChat.createConversation(storyId, {
          characterId,
          persona,
          storyPointFragmentId: storyPointId,
        })
        activeConvId = conv.id
        setConversationId(conv.id)
      }

      const apiMessages = updatedMessages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.role === 'user' && m.images?.length ? { images: m.images } : {}),
      }))

      const stream = await api.characterChat.chat(storyId, activeConvId, apiMessages)
      const reader = stream.getReader()

      let currentAssistant: AssistantMessage = { role: 'assistant', content: '' }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        const event: ChatEvent = value

        switch (event.type) {
          case 'text':
            currentAssistant = {
              ...currentAssistant,
              content: currentAssistant.content + (event.text ?? ''),
            }
            break
          case 'reasoning':
            currentAssistant = {
              ...currentAssistant,
              reasoning: (currentAssistant.reasoning ?? '') + (event.text ?? ''),
            }
            break
          case 'tool-call': {
            const existing = currentAssistant.toolCalls ?? []
            currentAssistant = {
              ...currentAssistant,
              toolCalls: [...existing, { id: event.id, toolName: event.toolName, args: event.args ?? {} }],
            }
            break
          }
          case 'tool-result': {
            const calls = currentAssistant.toolCalls ?? []
            currentAssistant = {
              ...currentAssistant,
              toolCalls: calls.map((tc) =>
                tc.id === event.id ? { ...tc, result: event.result } : tc,
              ),
            }
            break
          }
          case 'finish':
            break
        }

        setMessages([...updatedMessages, currentAssistant])
      }

      setMessages([...updatedMessages, currentAssistant])

      // Invalidate conversation list
      await queryClient.invalidateQueries({ queryKey: ['character-chat-conversations', storyId] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chat failed')
      setMessages(updatedMessages)
    } finally {
      setIsStreaming(false)
      textareaRef.current?.focus()
    }
  }, [input, isStreaming, characterId, messages, conversationId, storyId, persona, storyPointId, queryClient, attachments])

  // Touch keyboards have no Shift+Enter: Enter makes a new line, the button sends.
  const isCoarsePointer = useIsCoarsePointer()
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !isCoarsePointer) {
      e.preventDefault()
      handleSend()
    }
  }, [handleSend, isCoarsePointer])

  return (
    <div className="flex flex-col h-full relative" data-component-id="character-chat-view">
      {/* Config bar */}
      <ChatConfig
        characters={characters}
        selectedCharacterId={characterId}
        onCharacterChange={handleCharacterChange}
        persona={persona}
        onPersonaChange={setPersona}
        proseChain={proseChain ?? null}
        proseFragments={proseFragments}
        storyPointId={storyPointId}
        onStoryPointChange={setStoryPointId}
        onShowConversations={() => setShowConversations(true)}
        onClose={onClose}
        disabled={isStreaming}
        mediaById={mediaById}
      />

      {/* Messages */}
      <ScrollArea className="flex-1 min-h-0" data-component-id="character-chat-scroll">
        <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
          {/* Empty state */}
          {messages.length === 0 && selectedCharacter && (
            <div className="flex flex-col items-center justify-center py-16 text-center gap-4">
              <CharacterAvatar character={selectedCharacter} mediaById={mediaById} size="lg" />
              <div>
                <h3 className="font-display text-xl tracking-tight mb-1">
                  {selectedCharacter.name}
                </h3>
                <Caption className="italic max-w-[280px]">
                  {selectedCharacter.description}
                </Caption>
              </div>
              <p className="text-[0.6875rem] text-muted-foreground max-w-[240px] leading-relaxed">
                Start a conversation. The character will respond in their voice, knowing only the story events up to your selected point.
              </p>
            </div>
          )}

          {/* No character selected */}
          {messages.length === 0 && !selectedCharacter && characters.length > 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <EmptyHint>
                Select a character to begin.
              </EmptyHint>
            </div>
          )}

          {/* No characters in story */}
          {characters.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <EmptyHint className="max-w-[240px]">
                Create character fragments in your story first, then return here to chat with them.
              </EmptyHint>
            </div>
          )}

          {/* Messages */}
          {messages.map((msg, i) => {
            const isFirstAssistantInGroup = msg.role === 'assistant' && (i === 1 || (i > 0 && messages[i - 1]?.role === 'user'))
            return (
              <div
                key={`${msg.role}-${i}`}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} ${
                  isFirstAssistantInGroup ? 'items-start gap-2.5' : msg.role === 'assistant' ? 'pl-[34px]' : ''
                }`}
              >
                {isFirstAssistantInGroup && selectedCharacter && (
                  <CharacterAvatar character={selectedCharacter} mediaById={mediaById} size="sm" />
                )}
                <div
                  className={`max-w-[80%] rounded-xl px-4 py-2.5 text-[0.8125rem] leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-primary/8 text-foreground'
                      : 'bg-card/60 border border-border/20 text-foreground/85'
                  }`}
                >
                  {msg.role === 'assistant' ? (
                    <div>
                      {isFirstAssistantInGroup && (
                        <div className="font-display text-[0.6875rem] text-primary/50 mb-1 tracking-wide">
                          {selectedCharacter?.name}
                        </div>
                      )}
                      <div className="font-prose">
                        <AssistantMessageView
                          msg={msg}
                          streaming={isStreaming && i === messages.length - 1}
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <MessageImages storyId={storyId} ids={msg.images} className={msg.content ? 'mb-2' : ''} />
                      {msg.content && <div className="break-words whitespace-pre-wrap">{msg.content}</div>}
                    </>
                  )}
                </div>
              </div>
            )
          })}

          {error && (
            <div className="text-xs text-destructive bg-destructive/5 rounded-lg p-3">
              {error}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>

      {/* Input */}
      <div className="border-t border-border/20 bg-card/20">
        <div
          className="max-w-2xl mx-auto px-4 py-3"
          onDragOver={attachments.handleDragOver}
          onDrop={attachments.handleDrop}
        >
          <AttachmentTray attachments={attachments} className="mb-2" />
          <div className="flex gap-2 items-end">
            <AttachImageButton attachments={attachments} disabled={isStreaming || !characterId} className="size-9" />
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={attachments.handlePaste}
              placeholder={
                selectedCharacter
                  ? `Say something to ${selectedCharacter.name}...`
                  : 'Select a character first...'
              }
              disabled={isStreaming || !characterId}
              className="min-h-[44px] max-h-[400px] resize-none text-[0.8125rem] bg-transparent
                placeholder:italic placeholder:text-muted-foreground flex-1 border-border/30
                focus-visible:ring-primary/20"
              rows={1}
              data-component-id="character-chat-input"
            />
            <Button
              size="icon"
              className="size-9 shrink-0"
              disabled={(!input.trim() && attachments.readyIds.length === 0) || isStreaming || !characterId || attachments.isUploading}
              onClick={handleSend}
              data-component-id="character-chat-send"
            >
              {isStreaming ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
            </Button>
          </div>

          {!isCoarsePointer && (
            <p className="text-[0.625rem] text-muted-foreground text-center mt-2">
              Enter to send · Shift+Enter for newline
            </p>
          )}
        </div>
      </div>

      {/* Conversation list overlay */}
      {showConversations && (
        <ConversationList
          storyId={storyId}
          characterId={characterId}
          characters={characters}
          mediaById={mediaById}
          onSelect={resumeConversation}
          onNew={startNewConversation}
          onClose={() => setShowConversations(false)}
        />
      )}
    </div>
  )
}
