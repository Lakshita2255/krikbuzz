import { useState } from 'react';

function ballBadgeClass(b) {
  if (b.wicket) return 'ball-pill wicket';
  if (b.extra === 'wide' || b.extra === 'no-ball') return 'ball-pill extra';
  if (b.runs === 6 && !b.extra) return 'ball-pill six';
  if (b.runs === 4 && !b.extra) return 'ball-pill four';
  return 'ball-pill';
}

export default function LiveTab({ scoreboard, balls, summary, highlights = [], voiceEnabled, onToggleVoice }) {
  const [view, setView] = useState('feed'); // 'feed' | 'scorecard'
  const [innTab, setInnTab] = useState(scoreboard?.activeInnings || 1);

  const selectedInn = scoreboard?.inningsSummary?.[innTab] || scoreboard?.inningsSummary?.[1];

  return (
    <>
      {summary && (
        <div className="card ai-box" aria-live="polite">
          <div className="section-head">
            <h2 className="section-title">AI Match Overview</h2>
            <span className="tag grounded">DB-grounded</span>
          </div>
          <p className="ai-text">{summary}</p>
          {highlights.length > 0 && (
            <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.55 }}>
              {highlights.slice(0, 3).map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <div className="section-head">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn btn-sm ${view === 'feed' ? 'btn-primary' : ''}`}
              onClick={() => setView('feed')}
            >
              Ball-by-Ball
            </button>
            <button
              className={`btn btn-sm ${view === 'scorecard' ? 'btn-primary' : ''}`}
              onClick={() => {
                setInnTab(scoreboard?.activeInnings || 1);
                setView('scorecard');
              }}
            >
              Scorecard
            </button>
          </div>
          {'speechSynthesis' in window && (
            <button
              className={`btn btn-sm ${voiceEnabled ? 'btn-primary' : ''}`}
              onClick={onToggleVoice}
              title="Toggle voice commentary readout"
            >
              {voiceEnabled ? 'Voice: ON' : 'Voice: OFF'}
            </button>
          )}
        </div>

        {view === 'feed' ? (
          <div className="ball-list">
            {balls.length === 0 ? (
              <div className="empty-state">No deliveries bowled yet in this cycle.</div>
            ) : (
              balls.map((b) => (
                <div className="ball-item" key={b.seq}>
                  <span className="ball-over">
                    {b.over}.{b.ball}
                  </span>
                  <span className={ballBadgeClass(b)}>{b.label}</span>
                  <div className="ball-desc">
                    <div className="ball-meta-line">
                      <span>
                        <strong>{b.bowler}</strong> to <strong>{b.batter}</strong>
                      </span>
                      <span style={{ fontFamily: 'var(--mono)' }}>
                        #{b.seq} · {b.commentarySource === 'template' ? 'cached' : 'AI'}
                      </span>
                    </div>
                    <div>{b.commentary || `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
              {[1, 2].map((num) => {
                const info = scoreboard?.inningsSummary?.[num];
                if (!info) return null;
                return (
                  <button
                    key={num}
                    className={`btn btn-sm ${innTab === num ? 'btn-primary' : ''}`}
                    onClick={() => setInnTab(num)}
                  >
                    {info.team} ({info.runs}/{info.wickets})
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
                                <span style={{ color: 'var(--text-dim)', marginLeft: 6, fontSize: 11 }}>
                                  {p.dismissal}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--emerald)', marginLeft: 6, fontSize: 11 }}>*</span>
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

                <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '10px 0 14px' }}>
                  Extras: <strong>{selectedInn.extras.total}</strong> (w {selectedInn.extras.wides}, nb{' '}
                  {selectedInn.extras.noBalls}, b {selectedInn.extras.byes}, lb {selectedInn.extras.legByes})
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
