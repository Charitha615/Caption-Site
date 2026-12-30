import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageCircle, RotateCcw, SendHorizontal, X } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { CHAT_MAX_CHARACTERS, supportService, type ChatMessage } from '../../services/supportService';
import { toAppError } from '../../services/errors';
import { useAuthStore } from '../../stores/authStore';
import './supportChat.css';

const WHATSAPP_URL = `https://wa.me/${BRAND.supportWhatsApp}`;
const GREETING = 'හෙලෝ 👋 මොකක්ද උදව්වක් ඕන? සිංහලෙන්, Singlish වලින් හරි English වලින් හරි අහන්න.';
const SUGGESTIONS = ['Captions generate wenne ne', 'Pro ගන්නේ කොහොමද?', 'How do I get a Google API key?'];

/** The full-screen editors need the whole screen; they have their own "Report a problem" button. */
const isEditor = (path: string) => path.startsWith('/video-editor') || /^\/projects\/[^/]+\/editor/.test(path);

/** The conversation lives in this browser tab only, separately for each account. */
const storageKey = (owner: string) => `sinsub_support_chat_${owner}`;

function loadChat(owner: string): ChatMessage[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey(owner)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((m): m is ChatMessage => typeof m?.text === 'string' && (m.role === 'user' || m.role === 'assistant')) : [];
  } catch {
    return [];
  }
}

function saveChat(owner: string, messages: ChatMessage[]) {
  try {
    sessionStorage.setItem(storageKey(owner), JSON.stringify(messages.slice(-60)));
  } catch {
    /* storage unavailable: the chat still works until the page is reloaded */
  }
}

const LINKS = /(https:\/\/[^\s<>()]+[^\s<>().,!?;:'"]|(?<![\w/.])\/(?:billing|profile|settings|support|forgot-password|privacy|guides|video-editor|audio-tools\/acoustic-cover)(?![\w/-]))/g;

/** Message text with web addresses and the app's own pages as links. */
function MessageText({ text, onPageLink }: { text: string; onPageLink: () => void }) {
  return text.split(LINKS).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith('/')
      ? <Link key={i} to={part} onClick={onPageLink}>{part}</Link>
      : <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>;
  });
}

/** Support chat in the corner of every page except the full-screen editors. Answered by our AI assistant. */
export function SupportChat() {
  const { pathname } = useLocation();
  const owner = useAuthStore((s) => s.user?.uuid) ?? 'guest';
  return isEditor(pathname) ? null : <ChatWidget key={owner} owner={owner} />;
}

function ChatWidget({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat(owner));
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => saveChat(owner, messages), [owner, messages]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, messages, waiting, error]);

  const close = () => {
    setOpen(false);
    launcher.current?.focus();
  };

  /** On phones the chat covers the whole screen, so it closes to show the page that was opened. */
  const leaveForPage = () => {
    if (window.innerWidth <= 560) setOpen(false);
  };

  const ask = async (conversation: ChatMessage[]) => {
    setMessages(conversation);
    setError(null);
    setWaiting(true);
    try {
      const reply = await supportService.chat(conversation);
      setMessages([...conversation, { role: 'assistant', text: reply }]);
    } catch (err) {
      const e = toAppError(err);
      setError(e.status === 429 ? 'You have sent a lot of messages. Wait a little and try again.' : 'Could not get an answer just now.');
    } finally {
      setWaiting(false);
    }
  };

  const send = (text: string) => {
    const question = text.trim();
    if (!question || waiting) return;
    setDraft('');
    input.current?.focus();
    void ask([...messages, { role: 'user', text: question }]);
  };

  const unanswered = messages.at(-1)?.role === 'user' && !waiting;

  return (
    <>
      {open && (
        <section
          className="support-chat"
          role="dialog"
          aria-label="Support chat"
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <header className="support-chat-head">
            <div>
              <strong>{BRAND.titleName} Support</strong>
              <small>AI assistant</small>
            </div>
            <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">Talk to a person</a>
            {messages.length > 0 && (
              <button type="button" onClick={() => { setMessages([]); setError(null); }} disabled={waiting} aria-label="Start a new chat" title="Start a new chat">
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={close} aria-label="Close the chat"><X size={18} aria-hidden="true" /></button>
          </header>

          <div className="support-chat-log" ref={log} role="log" aria-live="polite">
            <p className="support-chat-msg is-assistant">{GREETING}</p>
            {messages.map((m, i) => (
              <p key={i} className={`support-chat-msg is-${m.role}`}>
                {m.role === 'assistant' ? <MessageText text={m.text} onPageLink={leaveForPage} /> : m.text}
              </p>
            ))}
            {messages.length === 0 && (
              <div className="support-chat-suggestions">
                {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => send(s)}>{s}</button>)}
              </div>
            )}
            {waiting && (
              <p className="support-chat-msg is-assistant support-chat-typing">
                <span className="sr-only">Typing…</span><i /><i /><i />
              </p>
            )}
            {unanswered && (
              <div className="support-chat-error">
                <span>{error ?? 'This message was not answered.'}</span>
                <button type="button" onClick={() => void ask(messages)}>Try again</button>
                <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp us</a>
              </div>
            )}
          </div>

          <form
            className="support-chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <textarea
              ref={input}
              rows={1}
              value={draft}
              maxLength={CHAT_MAX_CHARACTERS}
              aria-label="Your message"
              placeholder="Type your question…"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter also confirms a word in Sinhala input methods; that must not send.
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(draft);
                }
              }}
            />
            <button type="submit" disabled={!draft.trim() || waiting} aria-label="Send"><SendHorizontal size={18} aria-hidden="true" /></button>
          </form>
        </section>
      )}
      <button
        ref={launcher}
        type="button"
        className={`support-chat-launcher${open ? ' is-open' : ''}`}
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={open ? 'Hide support chat' : 'Open support chat'}
      >
        {open ? <X size={24} aria-hidden="true" /> : <MessageCircle size={24} aria-hidden="true" />}
      </button>
    </>
  );
}
