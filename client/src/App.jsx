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

export default function App() {
  const [tab, setTab] = useState('live');
  const [session, setSession] = useState(() => getSavedSession());
  const [authOpen, setAuthOpen] = useState(false);

  const [scoreboard, setScoreboard] = useState(() => loadOfflineSnapshot().scoreboard);
  const [balls, setBalls] = useState(() => loadOfflineSnapshot().balls);
  const [summary, setSummary] = useState('');
  const [highlights, setHighlights] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [connState, setConnState] = useState('reconnecting'); // 'live' | 'reconnecting' | 'offline'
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
      // ignore notification errors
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
    if (!ball.wicket && ball.runs < 4) return; // keep audio punchy: speak key events
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(ball.commentary);
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch {
      // ignore speech errors
    }
  }, []);

  const mergeBall = useCallback((incoming, { speak = false } = {}) => {
    if (!incoming || typeof incoming.seq !== 'number') return;
    if (seenSeqsRef.current.has(incoming.seq)) return;
    seenSeqsRef.current.add(incoming.seq);
    if (incoming.seq > lastSeqRef.current) lastSeqRef.current = incoming.seq;

    setBalls((prev) => {
      const next = [incoming, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 60);
      return next;
    });
    if (incoming.scoreboard) {
      setScoreboard(incoming.scoreboard);
    }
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
      // keep previous summary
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
      const maxSeq = list.reduce((m, b) => Math.max(m, b.seq), sb.lastSeq || 0);
      lastSeqRef.current = maxSeq;
      const descending = [...list].sort((a, b) => b.seq - a.seq);
      setBalls(descending);
      setChatMessages(chatRes.messages || []);
      setSummary(sumRes.summary || '');
      setHighlights(Array.isArray(sumRes.highlights) ? sumRes.highlights : []);
      saveOfflineSnapshot(sb, descending);
    } catch {
      // Fall back to cached offline snapshot already loaded
    }
  }, []);

  // Persist offline snapshot whenever scoreboard or balls update
  useEffect(() => {
    if (scoreboard) saveOfflineSnapshot(scoreboard, balls);
  }, [scoreboard, balls]);

  // Browser online/offline status listener (for PWA offline scorecard UX)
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

  // Validate saved JWT session if present
  useEffect(() => {
    if (!session?.token) return;
    apiRequest('/api/auth/me', { token: session.token }).catch(() => {
      clearSession();
      setSession(null);
    });
  }, [session?.token]);

  // Load initial REST state + maintain reconnecting WebSocket with ?since= catch-up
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
          if (msg.scoreboard.lastSeq > lastSeqRef.current) {
            lastSeqRef.current = msg.scoreboard.lastSeq;
          }
        } else if (msg.type === 'ball') {
          mergeBall(msg, { speak: !msg.replayed });
          if (msg.wicket || msg.runs >= 4 || (msg.ball === 6 && msg.legal)) {
            refreshSummary();
          }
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
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-99), msg.message];
          });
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

      ws.onerror = () => {
        ws.close();
      };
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
      const data = await apiRequest(`/api/matches/${MATCH_ID}/admin/status`, {
        token: session.token,
      });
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
    connState === 'live' ? `LIVE · #${lastSeqRef.current}` : connState === 'reconnecting' ? 'SYNCING' : 'OFFLINE';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">K</div>
          <div className="brand-text">
            <span className="brand-title">Krikbuzz Live</span>
            <span className="brand-sub">Match Centre · AI</span>
          </div>
        </div>

        <div className="topbar-right">
          {typeof Notification !== 'undefined' && (
            <button
              className={`btn btn-sm ${alertsEnabled ? 'btn-primary' : ''}`}
              onClick={toggleWicketAlerts}
              aria-label="Toggle wicket push notifications"
              title="Wicket push notifications"
            >
              {alertsEnabled ? 'Alerts ON' : 'Alerts'}
            </button>
          )}
          <span className={`conn-pill ${connState}`} aria-live="polite" title="WebSocket feed status and latest ball sequence">
            <span className="dot" />
            {connLabel}
          </span>
          {session ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className={`pill-role ${session.user.role}`}>{session.user.role}</span>
              <button className="btn btn-sm" onClick={handleLogout}>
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
          Offline mode — showing your last saved scorecard snapshot. Live feed will auto-resume when back online.
        </div>
      )}

      <ScoreboardCard scoreboard={scoreboard} />

      {session?.user?.role === 'admin' && (
        <section className="card admin-bar" aria-label="Admin Simulator Controls">
          <div style={{ fontSize: 12 }}>
            <strong style={{ color: '#e9d5ff' }}>Admin Controls</strong>
            {adminStatus && (
              <span style={{ color: 'var(--text-muted)', marginLeft: 8, fontFamily: 'var(--mono)' }}>
                {adminStatus.paused ? 'PAUSED' : 'RUNNING'} · clients:{adminStatus.hub?.totalClients ?? 0} · bus:{adminStatus.hub?.busMode ?? 'memory'}
              </span>
            )}
          </div>
          <div className="admin-actions">
            <button className="btn btn-sm" disabled={adminBusy} onClick={() => adminAction({ count: 1 })}>
              +1 Ball
            </button>
            <button className="btn btn-sm" disabled={adminBusy} onClick={() => adminAction({ count: 6 })}>
              +1 Over
            </button>
            <button
              className="btn btn-sm"
              disabled={adminBusy}
              onClick={() => adminAction({ action: adminStatus?.paused ? 'resume' : 'pause' })}
            >
              {adminStatus?.paused ? 'Resume' : 'Pause'}
            </button>
            <button className="btn btn-danger btn-sm" disabled={adminBusy} onClick={() => adminAction({ action: 'restart' })}>
              New Cycle
            </button>
          </div>
        </section>
      )}

      <nav className="tabs" role="tablist" aria-label="Match Centre Sections">
        <button role="tab" aria-selected={tab === 'live'} className={`tab-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>
          <span>Live</span>
        </button>
        <button role="tab" aria-selected={tab === 'predict'} className={`tab-btn ${tab === 'predict' ? 'active' : ''}`} onClick={() => setTab('predict')}>
          <span>Predict</span>
        </button>
        <button role="tab" aria-selected={tab === 'chat'} className={`tab-btn ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>
          <span>Chat</span>
        </button>
        <button role="tab" aria-selected={tab === 'ask'} className={`tab-btn ${tab === 'ask' ? 'active' : ''}`} onClick={() => setTab('ask')}>
          <span>Ask AI</span>
        </button>
      </nav>

      <main>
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

      {authOpen && (
        <AuthModal
          onClose={() => setAuthOpen(false)}
          onSuccess={(newSession) => {
            setSession(newSession);
          }}
        />
      )}
    </div>
  );
}
