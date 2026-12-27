import { useEffect, useRef, useState, useCallback } from 'react';
import {
  apiRequest,
  buildWsUrl,
  clearSession,
  getSavedSession,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './api.js';
import ScoreboardCard from './components/ScoreboardCard.jsx';
import LiveTab from './components/LiveTab.jsx';
import PredictTab from './components/PredictTab.jsx';
import ChatTab from './components/ChatTab.jsx';
import AskTab from './components/AskTab.jsx';
import AuthModal from './components/AuthModal.jsx';

const MATCH_ID = 'demo';

const ICONS = {
  live: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
    </svg>
  ),
  predict: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </svg>
  ),
  chat: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  ),
  ask: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
    </svg>
  ),
  bell: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  ),
};

export default function App() {
  const [tab, setTab] = useState('live');
  const [session, setSession] = useState(() => getSavedSession());
  const [authOpen, setAuthOpen] = useState(false);

  const [scoreboard, setScoreboard] = useState(() => loadOfflineSnapshot().scoreboard);
  const [balls, setBalls] = useState(() => loadOfflineSnapshot().balls);
  const [summary, setSummary] = useState('');
  const [highlights, setHighlights] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [connState, setConnState] = useState('reconnecting');
  const [isBrowserOffline, setIsBrowserOffline] = useState(() => !navigator.onLine);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [latestScoreEvent, setLatestScoreEvent] = useState(0);
  const [adminStatus, setAdminStatus] = useState(null);
  const [adminBusy, setAdminBusy] = useState(false);

  const lastSeqRef = useRef(0);
  const seenSeqsRef = useRef(new Set());
  const wsRef = useRef(null);
  const voiceRef = useRef(false);
  const alertsRef = useRef(false);
  voiceRef.current = voiceEnabled;
  alertsRef.current = alertsEnabled;

  const notifyWicket = useCallback((ball) => {
    if (!alertsRef.current || !ball?.wicket) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      new Notification(`WICKET! ${ball.battingTeam || ''} ${ball.score ? `${ball.score.runs}/${ball.score.wickets}` : ''}`, {
        body: ball.commentary || `${ball.batter} is out (${ball.dismissal || 'out'})!`,
        icon: '/icon.svg',
      });
    } catch {
      // ignore
    }
  }, []);

  async function toggleWicketAlerts() {
    if (typeof Notification === 'undefined') return;
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setAlertsEnabled(perm === 'granted');
  }

  const speakBall = useCallback((ball) => {
    if (!voiceRef.current || !('speechSynthesis' in window) || !ball?.commentary) return;
    if (!ball.wicket && ball.runs < 4) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(ball.commentary);
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch {
      // ignore
    }
  }, []);

  const mergeBall = useCallback((incoming, { speak = false } = {}) => {
    if (!incoming || typeof incoming.seq !== 'number') return;
    if (seenSeqsRef.current.has(incoming.seq)) return;
    seenSeqsRef.current.add(incoming.seq);
    if (incoming.seq > lastSeqRef.current) lastSeqRef.current = incoming.seq;

    setBalls((prev) => [incoming, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 60));
    if (incoming.scoreboard) setScoreboard(incoming.scoreboard);
    if (speak) {
      speakBall(incoming);
      notifyWicket(incoming);
    }
  }, [speakBall, notifyWicket]);

  const refreshSummary = useCallback(async () => {
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}/summary`);
      if (data?.summary) setSummary(data.summary);
      if (Array.isArray(data?.highlights)) setHighlights(data.highlights);
    } catch {
      // ignore
    }
  }, []);

  const loadInitialState = useCallback(async () => {
    try {
      const [sb, ballRes, chatRes, sumRes] = await Promise.all([
        apiRequest(`/api/matches/${MATCH_ID}/scoreboard`),
        apiRequest(`/api/matches/${MATCH_ID}/balls?limit=40`),
        apiRequest(`/api/matches/${MATCH_ID}/chat?limit=50`),
        apiRequest(`/api/matches/${MATCH_ID}/summary`),
      ]);
      setScoreboard(sb);
      const list = Array.isArray(ballRes.balls) ? ballRes.balls : [];
      seenSeqsRef.current = new Set(list.map((b) => b.seq));
      lastSeqRef.current = list.reduce((m, b) => Math.max(m, b.seq), sb.lastSeq || 0);
      const descending = [...list].sort((a, b) => b.seq - a.seq);
      setBalls(descending);
      setChatMessages(chatRes.messages || []);
      setSummary(sumRes.summary || '');
      setHighlights(Array.isArray(sumRes.highlights) ? sumRes.highlights : []);
      saveOfflineSnapshot(sb, descending);
    } catch {
      // offline fallback remains loaded
    }
  }, []);

  useEffect(() => {
    if (scoreboard) saveOfflineSnapshot(scoreboard, balls);
  }, [scoreboard, balls]);

  useEffect(() => {
    const onOnline = () => setIsBrowserOffline(false);
    const onOffline = () => {
      setIsBrowserOffline(true);
      setConnState('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!session?.token) return;
    apiRequest('/api/auth/me', { token: session.token }).catch(() => {
      clearSession();
      setSession(null);
    });
  }, [session?.token]);

  useEffect(() => {
    let cancelled = false;
    let reconnectTimer = null;
    let attempt = 0;

    async function connect() {
      if (cancelled) return;
      if (!navigator.onLine) {
        setConnState('offline');
        reconnectTimer = setTimeout(connect, 3000);
        return;
      }

      setConnState('reconnecting');
      const since = lastSeqRef.current;
      const ws = new WebSocket(buildWsUrl(MATCH_ID, since > 0 ? since : undefined));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setConnState('live');
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'welcome' && msg.scoreboard) {
          setScoreboard(msg.scoreboard);
          if (msg.scoreboard.lastSeq > lastSeqRef.current) lastSeqRef.current = msg.scoreboard.lastSeq;
        } else if (msg.type === 'ball') {
          mergeBall(msg, { speak: !msg.replayed });
          if (msg.wicket || msg.runs >= 4 || (msg.ball === 6 && msg.legal)) refreshSummary();
        } else if (msg.type === 'commentary' && typeof msg.seq === 'number') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? { ...b, commentary: msg.commentary, commentarySource: msg.commentarySource }
                : b,
            ),
          );
        } else if (msg.type === 'innings_summary') {
          if (msg.summary) setSummary(msg.summary);
          if (Array.isArray(msg.highlights)) setHighlights(msg.highlights);
        } else if (msg.type === 'cycle_reset') {
          seenSeqsRef.current.clear();
          setBalls([]);
          if (msg.scoreboard) setScoreboard(msg.scoreboard);
          refreshSummary();
        } else if (msg.type === 'chat' && msg.message) {
          setChatMessages((prev) => (prev.some((m) => m.id === msg.message.id) ? prev : [...prev.slice(-99), msg.message]));
        } else if (msg.type === 'chat_deleted' && msg.id) {
          setChatMessages((prev) => prev.filter((m) => m.id !== msg.id));
        } else if (msg.type === 'predictions_scored') {
          setLatestScoreEvent((n) => n + 1);
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setConnState(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(10000, 1000 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => ws.close();
    }

    loadInitialState().finally(() => {
      if (!cancelled) connect();
    });

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, [loadInitialState, mergeBall, refreshSummary]);

  const loadAdminStatus = useCallback(async () => {
    if (session?.user?.role !== 'admin') {
      setAdminStatus(null);
      return;
    }
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}/admin/status`, { token: session.token });
      setAdminStatus(data);
    } catch {
      // ignore
    }
  }, [session?.token, session?.user?.role]);

  useEffect(() => {
    loadAdminStatus();
  }, [loadAdminStatus, latestScoreEvent]);

  async function adminAction(payload) {
    if (!session?.token) return;
    setAdminBusy(true);
    try {
      await apiRequest(`/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST',
        token: session.token,
        body: payload,
      });
      await loadAdminStatus();
      await refreshSummary();
    } catch {
      // ignore
    } finally {
      setAdminBusy(false);
    }
  }

  function handleLogout() {
    clearSession();
    setSession(null);
  }

  const connLabel =
    connState === 'live' ? `LIVE` : connState === 'reconnecting' ? 'SYNC' : 'OFFLINE';

  const activeInnStats = scoreboard?.inningsSummary?.[scoreboard?.activeInnings];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M5.5 7.5c4 3 9 6 13 9" strokeDasharray="3 2.5" />
            </svg>
          </div>
          <div className="brand-text">
            <span className="brand-title">Krikbuzz Live</span>
            <span className="brand-sub">AI Match Centre</span>
          </div>
        </div>

        <div className="topbar-right">
          <span className={`conn-pill ${connState}`} aria-live="polite" title={`Feed seq #${lastSeqRef.current}`}>
            <span className="dot" />
            {connLabel}
            <span className="hide-sm"> · #{lastSeqRef.current}</span>
          </span>

          {typeof Notification !== 'undefined' && (
            <button
              className={`btn btn-icon ${alertsEnabled ? 'active' : ''}`}
              onClick={toggleWicketAlerts}
              aria-label="Toggle wicket push notifications"
              title={alertsEnabled ? 'Wicket alerts ON' : 'Enable wicket alerts'}
            >
              {ICONS.bell}
            </button>
          )}

          {session ? (
            <div className="user-chip">
              <span className={`tag ${session.user.role === 'admin' ? 'purple' : 'grounded'}`}>
                {session.user.role}
              </span>
              <button className="btn btn-sm btn-ghost" onClick={handleLogout}>
                Logout
              </button>
            </div>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setAuthOpen(true)}>
              Sign in
            </button>
          )}
        </div>
      </header>

      {isBrowserOffline && (
        <div className="offline-banner">
          Offline mode — showing your saved scorecard snapshot. Live feed resumes automatically when back online.
        </div>
      )}

      <ScoreboardCard scoreboard={scoreboard} />

      {session?.user?.role === 'admin' && (
        <section className="admin-bar" aria-label="Admin Simulator Controls">
          <div className="admin-info">
            <span className="tag purple">ADMIN</span>
            {adminStatus && (
              <span style={{ color: 'var(--text-secondary)', fontFamily: 'var(--mono)' }}>
                {adminStatus.paused ? 'PAUSED' : 'RUNNING'} · {adminStatus.hub?.totalClients ?? 0} clients · bus: {adminStatus.hub?.busMode ?? 'memory'}
              </span>
            )}
          </div>
          <div className="admin-actions">
            <button className="btn btn-sm" disabled={adminBusy} onClick={() => adminAction({ count: 1 })}>+1 Ball</button>
            <button className="btn btn-sm" disabled={adminBusy} onClick={() => adminAction({ count: 6 })}>+1 Over</button>
            <button className="btn btn-sm" disabled={adminBusy} onClick={() => adminAction({ action: adminStatus?.paused ? 'resume' : 'pause' })}>
              {adminStatus?.paused ? 'Resume' : 'Pause'}
            </button>
            <button className="btn btn-danger btn-sm" disabled={adminBusy} onClick={() => adminAction({ action: 'restart' })}>
              New Cycle
            </button>
          </div>
        </section>
      )}

      <nav className="tabs" role="tablist" aria-label="Match Centre Sections">
        {[
          { key: 'live', label: 'Live' },
          { key: 'predict', label: 'Predict' },
          { key: 'chat', label: 'Chat' },
          { key: 'ask', label: 'Ask AI' },
        ].map((item) => (
          <button
            key={item.key}
            role="tab"
            aria-selected={tab === item.key}
            className={`tab-btn ${tab === item.key ? 'active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {ICONS[item.key]}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="workspace-grid">
        <main className="main-col">
          {tab === 'live' && (
            <LiveTab
              scoreboard={scoreboard}
              balls={balls}
              summary={summary}
              highlights={highlights}
              voiceEnabled={voiceEnabled}
              onToggleVoice={() => setVoiceEnabled((v) => !v)}
            />
          )}
          {tab === 'predict' && (
            <PredictTab
              matchId={MATCH_ID}
              scoreboard={scoreboard}
              session={session}
              onOpenAuth={() => setAuthOpen(true)}
              latestScoreEvent={latestScoreEvent}
            />
          )}
          {tab === 'chat' && (
            <ChatTab
              matchId={MATCH_ID}
              messages={chatMessages}
              session={session}
              onOpenAuth={() => setAuthOpen(true)}
            />
          )}
          {tab === 'ask' && <AskTab matchId={MATCH_ID} />}
        </main>

        <aside className="side-rail" aria-label="Match Summary Sidebar">
          <div className="card ai-card">
            <div className="section-head" style={{ marginBottom: 10 }}>
              <h2 className="section-title">AI Match Pulse</h2>
              <span className="tag grounded">Live DB</span>
            </div>
            <p className="ai-text">
              {summary || 'Live insights update automatically as every delivery lands.'}
            </p>
            {highlights.length > 0 && (
              <ul className="highlights-list">
                {highlights.slice(0, 3).map((h, i) => (
                  <li key={i}>
                    <span className="hl-dot" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {activeInnStats && (
            <div className="card">
              <div className="section-head" style={{ marginBottom: 10 }}>
                <h2 className="section-title">Innings Snapshot</h2>
                <span className="tag">{activeInnStats.team}</span>
              </div>
              <div className="rail-link-list">
                <div className="rail-stat-row">
                  <span style={{ color: 'var(--text-secondary)' }}>Boundaries (4s / 6s)</span>
                  <strong style={{ fontFamily: 'var(--mono)' }}>
                    {activeInnStats.fours} / {activeInnStats.sixes}
                  </strong>
                </div>
                <div className="rail-stat-row">
                  <span style={{ color: 'var(--text-secondary)' }}>Extras</span>
                  <strong style={{ fontFamily: 'var(--mono)' }}>{activeInnStats.extras?.total ?? 0}</strong>
                </div>
                <div className="rail-stat-row">
                  <span style={{ color: 'var(--text-secondary)' }}>Run Rate</span>
                  <strong style={{ fontFamily: 'var(--mono)', color: 'var(--accent-bright)' }}>
                    {activeInnStats.runRate}
                  </strong>
                </div>
              </div>
            </div>
          )}

          <div className="card">
            <div className="section-head" style={{ marginBottom: 10 }}>
              <h2 className="section-title">Quick Actions</h2>
            </div>
            <div className="rail-link-list">
              <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => setTab('predict')}>
                <span>Predict next over</span>
                <span className="tag grounded">+10</span>
              </button>
              <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => setTab('ask')}>
                <span>Ask the match</span>
                <span className="tag">AI</span>
              </button>
              <button className="btn" style={{ justifyContent: 'space-between' }} onClick={() => setTab('chat')}>
                <span>Fan chat</span>
                <span className="tag">{chatMessages.length}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      {authOpen && (
        <AuthModal
          onClose={() => setAuthOpen(false)}
          onSuccess={(newSession) => setSession(newSession)}
        />
      )}
    </div>
  );
}
