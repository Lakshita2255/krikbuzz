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
      <section className="card scoreboard" aria-label="Live Scoreboard">
        <div className="empty-state">Connecting to live match centre…</div>
      </section>
    );
  }

  const inn1 = scoreboard.inningsSummary?.[1];
  const inn2 = scoreboard.inningsSummary?.[2];
  const isInn2 = scoreboard.activeInnings === 2;

  return (
    <section className="card scoreboard" aria-label="Live Scoreboard">
      <div className="sb-top">
        <div className="sb-match-title">
          <span className="team-vs">
            {scoreboard.title}
          </span>
          <span className="sb-venue">· {scoreboard.venue}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className="meta-pill">{scoreboard.format}</span>
          <span className="meta-pill">Cycle #{scoreboard.cycle}</span>
          <span className="meta-pill">Seq #{scoreboard.lastSeq}</span>
        </div>
      </div>

      <div className="sb-main">
        <div className="sb-score-block">
          <div className={`team-badge ${isInn2 ? 't2' : 't1'}`}>
            {scoreboard.team}
          </div>
          <div className="sb-score-text">
            <span className="sb-team-name">{scoreboard.teamName}</span>
            <div className="sb-digits">
              <span className="score-big">
                {scoreboard.runs}/{scoreboard.wickets}
              </span>
              <span className="overs-big">({scoreboard.overs} ov)</span>
            </div>
          </div>
        </div>

        <div className="sb-stats">
          <div className="stat-tile">
            <span className="stat-label">CRR</span>
            <span className="stat-value">{scoreboard.runRate.toFixed ? scoreboard.runRate.toFixed(2) : scoreboard.runRate}</span>
          </div>
          {scoreboard.target !== null && (
            <div className="stat-tile">
              <span className="stat-label">Target</span>
              <span className="stat-value">{scoreboard.target}</span>
            </div>
          )}
          {scoreboard.requiredRunRate !== null && (
            <div className="stat-tile">
              <span className="stat-label">RRR</span>
              <span className="stat-value" style={{ color: 'var(--amber)' }}>
                {scoreboard.requiredRunRate.toFixed ? scoreboard.requiredRunRate.toFixed(2) : scoreboard.requiredRunRate}
              </span>
            </div>
          )}
        </div>
      </div>

      {scoreboard.equation && (
        <div className="sb-equation">
          <span>{scoreboard.equation}</span>
          {scoreboard.lastBall && (
            <span className="matchup-pill">
              {scoreboard.lastBall.batter} vs {scoreboard.lastBall.bowler}
            </span>
          )}
        </div>
      )}

      <div className="sb-footer">
        <div className="over-strip">
          <span className="over-label">Over {scoreboard.currentOver + 1}</span>
          {scoreboard.currentOverBalls?.length > 0 ? (
            scoreboard.currentOverBalls.map((b) => (
              <span key={b.seq} className={pillClass(b)} title={`Ball #${b.seq}`}>
                {b.label}
              </span>
            ))
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Next over starting…</span>
          )}
        </div>

        <div className="innings-scores">
          {inn1 && (
            <span className="inn-chip">
              {inn1.team}
              <strong>{inn1.runs}/{inn1.wickets}</strong> ({inn1.overs})
            </span>
          )}
          {inn2 && (inn2.overs !== '0.0' || isInn2) && (
            <span className="inn-chip">
              {inn2.team}
              <strong>{inn2.runs}/{inn2.wickets}</strong> ({inn2.overs})
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
