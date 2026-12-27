import { useState } from 'react';

function ballBadgeClass(b) {
  if (b.wicket) return 'ball-pill wicket';
  if (b.extra === 'wide' || b.extra === 'no-ball') return 'ball-pill extra';
  if (b.runs === 6 && !b.extra) return 'ball-pill six';
  if (b.runs === 4 && !b.extra) return 'ball-pill four';
  return 'ball-pill';
}

function outcomeClass(b) {
  if (b.wicket) return 'outcome-wicket';
  if (b.runs === 6 && !b.extra) return 'outcome-six';
  if (b.runs === 4 && !b.extra) return 'outcome-four';
  return '';
}

export default function LiveTab({ scoreboard, balls, summary, highlights = [], voiceEnabled, onToggleVoice }) {
  const [view, setView] = useState('feed');
  const [innTab, setInnTab] = useState(scoreboard?.activeInnings || 1);

  const selectedInn = scoreboard?.inningsSummary?.[innTab] || scoreboard?.inningsSummary?.[1];

  return (
    <>
      {summary && (
        <div className="card ai-card mobile-only-ai" aria-live="polite">
          <div className="section-head" style={{ marginBottom: 8 }}>
            <h2 className="section-title">AI Match Overview</h2>
            <span className="tag grounded">DB-grounded</span>
          </div>
          <p className="ai-text">{summary}</p>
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
      )}

      <div className="card">
        <div className="section-head">
          <div className="segmented" role="tablist" aria-label="Live View Toggle">
            <button
              role="tab"
              aria-selected={view === 'feed'}
              className={`seg-btn ${view === 'feed' ? 'active' : ''}`}
              onClick={() => setView('feed')}
            >
              Ball-by-Ball
            </button>
            <button
              role="tab"
              aria-selected={view === 'scorecard'}
              className={`seg-btn ${view === 'scorecard' ? 'active' : ''}`}
              onClick={() => {
                setInnTab(scoreboard?.activeInnings || 1);
                setView('scorecard');
              }}
            >
              Full Scorecard
            </button>
          </div>

          {'speechSynthesis' in window && (
            <button
              className={`btn btn-sm ${voiceEnabled ? 'btn-primary' : ''}`}
              onClick={onToggleVoice}
              title="Speak fours, sixes, and wickets aloud"
            >
              {voiceEnabled ? '🔊 Voice ON' : '🔈 Voice'}
            </button>
          )}
        </div>

        {view === 'feed' ? (
          <div className="ball-list">
            {balls.length === 0 ? (
              <div className="empty-state">Waiting for the first delivery of this cycle…</div>
            ) : (
              balls.map((b) => (
                <article className={`ball-item ${outcomeClass(b)}`} key={b.seq}>
                  <span className="ball-over">
                    {b.over}.{b.ball}
                  </span>
                  <span className={ballBadgeClass(b)}>{b.label}</span>
                  <div className="ball-body">
                    <div className="ball-meta">
                      <span>
                        <strong>{b.bowler}</strong> to <strong>{b.batter}</strong>
                      </span>
                      <span className="meta-pill" style={{ padding: '1px 7px', fontSize: 10 }}>
                        #{b.seq} · {b.commentarySource === 'template' ? 'live' : 'AI'}
                      </span>
                    </div>
                    <div className="ball-commentary">
                      {b.commentary || `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`}
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
        ) : (
          <div>
            <div className="segmented" style={{ marginBottom: 14 }}>
              {[1, 2].map((num) => {
                const info = scoreboard?.inningsSummary?.[num];
                if (!info) return null;
                return (
                  <button
                    key={num}
                    className={`seg-btn ${innTab === num ? 'active' : ''}`}
                    onClick={() => setInnTab(num)}
                  >
                    {info.team} · {info.runs}/{info.wickets}
                  </button>
                );
              })}
            </div>

            {selectedInn && (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Batter</th>
                        <th className="num">R</th>
                        <th className="num">B</th>
                        <th className="num">4s</th>
                        <th className="num">6s</th>
                        <th className="num">SR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedInn.battingCard.length === 0 ? (
                        <tr>
                          <td colSpan="6" className="empty-state">
                            Innings has not started yet.
                          </td>
                        </tr>
                      ) : (
                        selectedInn.battingCard.map((p) => (
                          <tr key={p.name}>
                            <td>
                              <strong>{p.name}</strong>
                              {p.out ? (
                                <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>{p.dismissal}</div>
                              ) : (
                                <span style={{ color: 'var(--accent-bright)', marginLeft: 5, fontWeight: 800 }}>*</span>
                              )}
                            </td>
                            <td className="num"><strong>{p.runs}</strong></td>
                            <td className="num">{p.balls}</td>
                            <td className="num">{p.fours}</td>
                            <td className="num">{p.sixes}</td>
                            <td className="num">{p.strikeRate}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="extras-bar">
                  Extras: <strong>{selectedInn.extras.total}</strong>{' '}
                  <span style={{ color: 'var(--text-muted)' }}>
                    (w {selectedInn.extras.wides}, nb {selectedInn.extras.noBalls}, b {selectedInn.extras.byes}, lb {selectedInn.extras.legByes})
                  </span>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Bowler</th>
                        <th className="num">O</th>
                        <th className="num">R</th>
                        <th className="num">W</th>
                        <th className="num">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedInn.bowlingCard.map((bw) => (
                        <tr key={bw.name}>
                          <td><strong>{bw.name}</strong></td>
                          <td className="num">{bw.overs}</td>
                          <td className="num">{bw.runs}</td>
                          <td className="num"><strong>{bw.wickets}</strong></td>
                          <td className="num">{bw.economy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
