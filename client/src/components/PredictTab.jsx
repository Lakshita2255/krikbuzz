import { useEffect, useState, useCallback } from 'react';
import { apiRequest } from '../api.js';

const BUCKET_OPTIONS = [
  { value: '0-5', label: 'Quiet Over' },
  { value: '6-10', label: 'Balanced Over' },
  { value: '11+', label: 'Big Over' },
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
      setFeedback({ type: 'ok', text: `Locked in "${selected}" runs for ${nextOver.label}! (+10 exact, +3 adjacent)` });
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
            {nextOver ? `Predict Runs in ${nextOver.label}` : 'Predictions Closed'}
          </h2>
          <span className="tag grounded">+10 exact · +3 next</span>
        </div>

        {!nextOver ? (
          <div className="alert warn">
            Final over or match break — predictions reopen at the start of the next cycle.
          </div>
        ) : alreadyPredicted ? (
          <div className="alert ok">
            You already predicted <strong>{alreadyPredicted.choice} runs</strong> for{' '}
            {nextOver.label}. Waiting for the over to finish!
          </div>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              Pick how many runs <strong>{scoreboard.team}</strong> will score in{' '}
              <strong>{nextOver.label}</strong> (Innings {nextOver.innings}). Locks as soon as{' '}
              {nextOver.label} begins.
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
                </button>
              ))}
            </div>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                className="btn btn-primary"
                disabled={submitting || !selected}
                onClick={submitPrediction}
              >
                {!session ? 'Sign in to Predict' : submitting ? 'Locking in…' : 'Lock Prediction'}
              </button>
            </div>
          </>
        )}

        {feedback && <div className={`alert ${feedback.type}`}>{feedback.text}</div>}
      </div>

      {session && (
        <div className="card">
          <div className="section-head">
            <h2 className="section-title">Your Predictions</h2>
            <span className="tag">{myPredictions.length} total</span>
          </div>
          {myPredictions.length === 0 ? (
            <div className="empty-state">No predictions placed yet. Pick the next over above!</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Cycle</th>
                    <th>Over</th>
                    <th>Pick</th>
                    <th>Actual</th>
                    <th className="num">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {myPredictions.map((p) => (
                    <tr key={p.id}>
                      <td>#{p.cycle}</td>
                      <td>I{p.innings} · {p.overLabel}</td>
                      <td style={{ fontFamily: 'var(--mono)' }}>{p.choice}</td>
                      <td style={{ fontFamily: 'var(--mono)' }}>
                        {p.scored ? `${p.actualRuns} (${p.actualBucket})` : '—'}
                      </td>
                      <td className="num">
                        {!p.scored ? (
                          <span className="status-pending">Pending</span>
                        ) : p.correct ? (
                          <span className="status-won">+{p.points} pts</span>
                        ) : p.adjacent ? (
                          <span className="status-pending">+{p.points} (close)</span>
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
          <div className="empty-state">No predictions on the board yet — be the first!</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fan</th>
                  <th className="num">W/T</th>
                  <th className="num">Acc</th>
                  <th className="num">Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={row.userId}>
                    <td style={{ fontFamily: 'var(--mono)' }}>{row.rank}</td>
                    <td>
                      <strong>{row.name}</strong>
                      {session?.user?.id === row.userId && (
                        <span className="tag grounded" style={{ marginLeft: 6 }}>You</span>
                      )}
                    </td>
                    <td className="num">{row.correct}/{row.scored}</td>
                    <td className="num">{row.accuracy}%</td>
                    <td className="num"><strong>{row.points}</strong></td>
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
