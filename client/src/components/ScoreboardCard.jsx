function pillClass(b) {
  if (b.wicket) return 'ball-pill wicket';
  if (b.extra === 'wide' || b.extra === 'no-ball') return 'ball-pill extra';
  if (b.label === '6' || b.totalRuns === 6) return 'ball-pill six';
  if (b.label === '4' || b.totalRuns === 4) return 'ball-pill four';
  return 'ball-pill';
}

export default function ScoreboardCard({ scoreboard }) {
  if (!scoreboard) {
    return (
      <div className="card scoreboard">
        <div className="empty-state">Loading live match scoreboard…</div>
      </div>
    );
  }

  const inn1 = scoreboard.inningsSummary?.[1];
  const inn2 = scoreboard.inningsSummary?.[2];

  return (
    <section className="card scoreboard" aria-label="Live Scoreboard">
      <div className="match-meta">
        <span>
          <strong>{scoreboard.title}</strong> · {scoreboard.venue}
        </span>
        <span className="match-badge">
          {scoreboard.format} · Cycle #{scoreboard.cycle} · Seq #{scoreboard.lastSeq}
        </span>
      </div>

      <div className="score-row">
        <div className="team-score-block">
          <span className="team-short">{scoreboard.team}</span>
          <span className="score-big">
            {scoreboard.runs}/{scoreboard.wickets}
          </span>
          <span className="overs-big">({scoreboard.overs} ov)</span>
        </div>

        <div className="rate-chips">
          <span className="chip">
            CRR <strong>{scoreboard.runRate}</strong>
          </span>
          {scoreboard.target !== null && (
            <span className="chip">
              TGT <strong>{scoreboard.target}</strong>
            </span>
          )}
          {scoreboard.requiredRunRate !== null && (
            <span className="chip">
              RRR <strong>{scoreboard.requiredRunRate}</strong>
            </span>
          )}
        </div>
      </div>

      {scoreboard.equation && (
        <div className="equation-bar">
          <span>{scoreboard.equation}</span>
          {scoreboard.lastBall && (
            <span className="match-badge">
              {scoreboard.lastBall.batter} · {scoreboard.lastBall.bowler}
            </span>
          )}
        </div>
      )}

      <div className="this-over">
        <span className="this-over-label">Over {scoreboard.currentOver + 1}</span>
        {scoreboard.currentOverBalls?.length > 0 ? (
          scoreboard.currentOverBalls.map((b) => (
            <span key={b.seq} className={pillClass(b)} title={`Seq ${b.seq}`}>
              {b.label}
            </span>
          ))
        ) : (
          <span className="this-over-label" style={{ opacity: 0.7 }}>
            waiting for first delivery…
          </span>
        )}
      </div>

      <div className="innings-mini">
        {inn1 && (
          <span>
            {inn1.team}: <strong>{inn1.runs}/{inn1.wickets}</strong> ({inn1.overs})
          </span>
        )}
        {inn2 && (inn2.overs !== '0.0' || scoreboard.activeInnings === 2) && (
          <span>
            {inn2.team}: <strong>{inn2.runs}/{inn2.wickets}</strong> ({inn2.overs})
          </span>
        )}
      </div>
    </section>
  );
}
