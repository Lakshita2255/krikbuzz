import { useEffect, useState, useCallback } from 'react';
import { apiRequest } from '../api.js';

const BUCKET_OPTIONS = [
  { value: '0-5', label: 'Quiet Over', desc: 'Tight bowling' },
  { value: '6-10', label: 'Balanced Over', desc: 'Steady scoring' },
  { value: '11+', label: 'Big Over', desc: 'Boundaries fly' },
];

export default function PredictTab({ matchId, scoreboard, session, onOpenAuth, latestScoreEvent }) {
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [selected, setSelected] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadData = useCallback(async () => {
    try {
      const lb = await apiRequest(`/api/matches/${matchId}/leaderboard`);
      setLeaderboard(lb.leaderboard || []);
      if (session?.token) {
        const mine = await apiRequest(`/api/matches/${matchId}/predictions/me`, {
          token: session.token,
        });
        setMyPredictions(mine.predictions || []);
      } else {
        setMyPredictions([]);
      }
    } catch {
      // ignore transient error
    }
  }, [matchId, session?.token]);

  useEffect(() => {
    loadData();
  }, [loadData, latestScoreEvent]);

  const nextOver = scoreboard?.nextPredictOver;
  const alreadyPredicted = nextOver
    ? myPredictions.find(
        (p) =>
          p.isCurrentCycle &&
          p.innings === nextOver.innings &&
          p.over === nextOver.over,
      )
    : null;

  async function submitPrediction() {
    if (!session?.token) {
      onOpenAuth();
      return;
    }
    if (!nextOver || !selected) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: session.token,
        body: {
          innings: nextOver.innings,
          over: nextOver.over,
          bucket: selected,
        },
      });
      setFeedback({ type: 'ok', text: `Locked "${selected}" runs for ${nextOver.label}! (+10 exact, +3 adjacent)` });
      setSelected('');
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="card">
        <div className="section-head">
          <h2 className="section-title">
            {nextOver ? `Predict ${nextOver.label} Runs` : 'Predictions Closed'}
          </h2>
          <span className="tag grounded">+10 exact · +3 next</span>
        </div>

        {!nextOver ? (
          <div className="alert warn">
            Final over or match break — predictions reopen at the start of the next cycle.
          </div>
        ) : alreadyPredicted ? (
          <div className="alert ok">
            You locked in <strong>{alreadyPredicted.bucket ?? alreadyPredicted.choice} runs</strong> for{' '}
            {nextOver.label}. Auto-scores when the over completes!
          </div>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              How many runs will <strong>{scoreboard.teamName}</strong> score in{' '}
              <strong>{nextOver.label}</strong> (Innings {nextOver.innings})? Locks automatically when the over starts.
            </p>
            <div className="bucket-grid">
              {BUCKET_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  className={`bucket-btn ${selected === opt.value ? 'selected' : ''}`}
                  onClick={() => setSelected(opt.value)}
                >
                  <div className="bucket-range">{opt.value}</div>
                  <div className="bucket-label">{opt.label}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{opt.desc}</div>
                </button>
              ))}
            </div>
            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary"
                disabled={submitting || !selected}
                onClick={submitPrediction}
              >
                {!session ? 'Sign in to Predict' : submitting ? 'Locking…' : 'Lock Prediction'}
              </button>
            </div>
          </>
        )}

        {feedback && <div className={`alert ${feedback.type}`} aria-live="polite">{feedback.text}</div>}
      </div>

      {session && (
        <div className="card">
          <div className="section-head">
            <h2 className="section-title">Your History</h2>
            <span className="tag">{myPredictions.length} picks</span>
          </div>
          {myPredictions.length === 0 ? (
            <div className="empty-state">No predictions yet. Pick the next over above to earn points!</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Over</th>
                    <th>Pick</th>
                    <th>Actual</th>
                    <th className="num">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {myPredictions.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>I{p.innings} · {p.overLabel}</strong>
                        <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 6 }}>C#{p.cycle}</span>
                      </td>
                      <td style={{ fontFamily: 'var(--mono)' }}>{p.bucket ?? p.choice}</td>
                      <td style={{ fontFamily: 'var(--mono)', color: 'var(--text-secondary)' }}>
                        {p.scored ? `${p.actualRuns} (${p.actualBucket})` : '—'}
                      </td>
                      <td className="num">
                        {!p.scored ? (
                          <span className="status-pending">Pending</span>
                        ) : p.correct ? (
                          <span className="status-won">+{p.points} pts</span>
                        ) : p.adjacent ? (
                          <span className="status-close">+{p.points} close</span>
                        ) : (
                          <span className="status-lost">0 pts</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="section-head">
          <h2 className="section-title">Leaderboard</h2>
          <button className="btn btn-sm" onClick={loadData}>Refresh</button>
        </div>
        {leaderboard.length === 0 ? (
          <div className="empty-state">No predictors on the board yet — claim the #1 spot!</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 42 }}>#</th>
                  <th>Fan</th>
                  <th className="num">Exact</th>
                  <th className="num">Acc</th>
                  <th className="num">Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={row.userId}>
                    <td>
                      <span className={`rank-badge ${row.rank <= 3 ? `r${row.rank}` : ''}`}>
                        {row.rank}
                      </span>
                    </td>
                    <td>
                      <strong>{row.name}</strong>
                      {session?.user?.id === row.userId && (
                        <span className="tag grounded" style={{ marginLeft: 8 }}>You</span>
                      )}
                    </td>
                    <td className="num">{row.correct}/{row.scored}</td>
                    <td className="num">{row.accuracy}%</td>
                    <td className="num"><strong style={{ color: 'var(--accent-bright)' }}>{row.points}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
