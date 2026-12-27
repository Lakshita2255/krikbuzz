import { useState } from 'react';
import { apiRequest } from '../api.js';

const SUGGESTIONS = [
  "What's the current score?",
  'Who is the top scorer?',
  'Who is the top bowler?',
  'What is the target and required rate?',
  'How many sixes and fours?',
  'Give me a match summary',
  'Who will win the 2030 World Cup?',
];

export default function AskTab({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);

  const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

  function startVoiceInput() {
    if (!SpeechRec || listening) return;
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListening(true);
      setError(null);
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript || '';
        setQuestion(transcript);
        if (transcript.trim()) ask(transcript);
      };
      rec.onerror = () => setError('Could not capture voice. Please try typing or check mic permission.');
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
    }
  }

  async function ask(q) {
    const clean = (q ?? question).trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: { question: clean },
      });
      setHistory((prev) => [{ id: Date.now(), question: clean, ...res }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  }

  return (
    <div className="card ai-card">
      <div className="section-head">
        <h2 className="section-title">Ask the Match</h2>
        <span className="tag grounded">Zero hallucination</span>
      </div>
      <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        Every stat is fetched from live database queries — never invented by the model. Out-of-scope questions are refused safely.
      </p>

      <div className="suggest-row">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            className="suggest-chip"
            disabled={loading}
            onClick={() => ask(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <form
        className="input-row"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <input
          className="input"
          aria-label="Ask a question about the match"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, wickets, over 3…"
        />
        {SpeechRec && (
          <button
            className={`btn btn-icon ${listening ? 'btn-danger' : ''}`}
            type="button"
            onClick={startVoiceInput}
            aria-label="Ask by voice"
            title="Voice Ask the match"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          </button>
        )}
        <button className="btn btn-primary" type="submit" disabled={loading || !question.trim()}>
          {loading ? '…' : 'Ask'}
        </button>
      </form>

      {error && <div className="alert err" aria-live="polite">{error}</div>}

      {history.length === 0 ? (
        <div className="empty-state">Tap any quick prompt above or ask your own question.</div>
      ) : (
        <div className="qa-list">
          {history.map((item) => (
            <div className="qa-item" key={item.id}>
              <div className="qa-q">{item.question}</div>
              <div className="qa-a">{item.answer}</div>
              <div className="qa-meta">
                {item.refused ? (
                  <span className="tag refused">Refused · out of scope</span>
                ) : (
                  <span className="tag grounded">Source: {item.sourceQuery}</span>
                )}
                <span className="tag">intent: {item.intent}</span>
                {'speechSynthesis' in window && (
                  <button
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '2px 8px', fontSize: 11, marginLeft: 'auto' }}
                    onClick={() => speak(item.answer)}
                  >
                    Listen
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
