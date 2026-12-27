import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';

function initials(name = 'F') {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export default function ChatTab({ matchId, messages, session, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!session?.token) {
      onOpenAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    setSending(true);
    setError(null);
    try {
      await apiRequest(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token: session.token,
        body: { text: clean },
      });
      setText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(msgId) {
    if (!session?.token) return;
    try {
      await apiRequest(`/api/matches/${matchId}/chat/${msgId}`, {
        method: 'DELETE',
        token: session.token,
      });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      <div className="section-head">
        <h2 className="section-title">Live Fan Chat</h2>
        <span className="tag">5 msgs / 10s · AI moderated</span>
      </div>

      <div className="chat-log">
        {messages.length === 0 ? (
          <div className="empty-state">Quiet in the stands! Start the conversation.</div>
        ) : (
          messages.map((m) => {
            const mine = session?.user?.id === m.userId;
            return (
              <div className={`chat-row ${mine ? 'mine' : ''}`} key={m.id}>
                <div className={`avatar ${m.role === 'admin' ? 'admin' : ''}`}>
                  {initials(m.name)}
                </div>
                <div className="chat-bubble">
                  <div className="chat-head">
                    <span className={`chat-name ${m.role === 'admin' ? 'admin' : ''}`}>
                      {m.name} {m.role === 'admin' && '· ADMIN'}
                    </span>
                    <span className="chat-time">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {session?.user?.role === 'admin' && (
                      <button
                        className="btn btn-danger btn-sm"
                        style={{ padding: '1px 6px', fontSize: 10, marginLeft: 'auto' }}
                        onClick={() => handleDelete(m.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  <div className="chat-text">{m.text}</div>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <form className="input-row" onSubmit={handleSend}>
        <input
          className="input"
          aria-label="Send a message to fan chat"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={session ? 'Say something about the match…' : 'Sign in to join fan chat…'}
          maxLength={240}
        />
        <button className="btn btn-primary" type="submit" disabled={sending || (session && !text.trim())}>
          {!session ? 'Sign in' : sending ? '…' : 'Send'}
        </button>
      </form>

      {error && <div className="alert err" aria-live="polite">{error}</div>}
    </div>
  );
}
