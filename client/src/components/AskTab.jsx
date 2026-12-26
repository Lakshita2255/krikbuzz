import { useState } from 'react';
import { apiRequest } from '../api.js';

const SUGGESTIONS = [
  "What's the current score?",
  'What is the target and required rate?',
  'Who is the top batter?',
  'Who is the top bowler?',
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
    <div className="card">
      <div className="section-head">
        <h2 className="section-title">Ask the Match (Grounded AI)</h2>
        <span className="tag grounded">Zero hallucination</span>
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--text-muted)' }}>
        Numbers always come from fixed database queries — never invented by the model. Off-topic or
        unrecorded questions are refused.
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
          placeholder="Ask about score, run rate, wickets, top scorer, over 3…"
        />
        {SpeechRec && (
          <button
            className={`btn ${listening ? 'btn-danger' : ''}`}
            type="button"
            onClick={startVoiceInput}
            aria-label="Ask by voice"
            title="Voice Ask the match"
          >
            {listening ? 'Listening…' : 'Mic'}
          </button>
        )}
        <button className="btn btn-primary" type="submit" disabled={loading || !question.trim()}>
          {loading ? 'Checking…' : 'Ask'}
        </button>
      </form>

      {error && <div className="alert err">{error}</div>}

      {history.length === 0 ? (
        <div className="empty-state">Tap a quick question above or type your own!</div>
      ) : (
        history.map((item) => (
          <div className="qa-item" key={item.id}>
            <div className="qa-q">Q: {item.question}</div>
            <div className="qa-a">{item.answer}</div>
            <div className="qa-meta">
              {item.refused ? (
                <span className="tag refused">Refused (out of scope)</span>
              ) : (
                <span className="tag grounded">Grounded: {item.sourceQuery}</span>
              )}
              <span className="tag">intent: {item.intent}</span>
              {'speechSynthesis' in window && (
                <button
                  className="btn btn-sm btn-ghost"
                  style={{ padding: '2px 6px', fontSize: 11 }}
                  onClick={() => speak(item.answer)}
                >
                  Listen
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
