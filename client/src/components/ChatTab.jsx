import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';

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
        <span className="tag">Moderated · Rate-limited</span>
      </div>

      <div className="chat-log">
        {messages.length === 0 ? (
          <div className="empty-state">No chat messages yet. Say hello to the stadium!</div>
        ) : (
          messages.map((m) => (
            <div className="chat-msg" key={m.id}>
              <div className="chat-msg-head">
                <span className={`chat-name ${m.role === 'admin' ? 'admin' : ''}`}>
                  {m.name} {m.role === 'admin' && '· ADMIN'}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: 'var(--text-dim)', fontFamily: 'var(--mono)', fontSize: 10 }}>
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {session?.user?.role === 'admin' && (
                    <button
                      className="btn btn-danger btn-sm"
                      style={{ padding: '2px 6px', fontSize: 10 }}
                      onClick={() => handleDelete(m.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
              <div className="chat-text">{m.text}</div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form className="input-row" onSubmit={handleSend}>
        <input
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={session ? 'Cheer your team… (no links or abuse)' : 'Sign in to join fan chat…'}
          maxLength={240}
        />
        <button className="btn btn-primary" type="submit" disabled={sending || (session && !text.trim())}>
          {!session ? 'Sign in' : sending ? '…' : 'Send'}
        </button>
      </form>

      {error && <div className="alert err">{error}</div>}
    </div>
  );
}
