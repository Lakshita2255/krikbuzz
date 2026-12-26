import { MATCH_META } from './matchScript.js';

export function formatOvers(legalBalls) {
  const complete = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${complete}.${rem}`;
}

export function isLegalBall(ball) {
  if (typeof ball.legal === 'boolean') return ball.legal;
  return ball.extra !== 'wide' && ball.extra !== 'no-ball';
}

export function ballRuns(ball) {
  if (typeof ball.totalRuns === 'number') return ball.totalRuns;
  if (typeof ball.extraRuns === 'number') return (ball.runs ?? 0) + ball.extraRuns;
  const extraAdd = ball.extra === 'wide' || ball.extra === 'no-ball' ? 1 : 0;
  return (ball.runs ?? 0) + extraAdd;
}

export function overBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

export function computeInningsStats(balls, innings, maxOvers = MATCH_META.oversPerInnings) {
  const filtered = balls.filter((b) => b.innings === innings);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
  const overRuns = new Map();
  const overLegal = new Map();
  const batters = new Map();
  const bowlers = new Map();
  const fallOfWickets = [];

  for (const b of filtered) {
    const legal = isLegalBall(b);
    const total = ballRuns(b);
    const batRuns = b.extra === 'bye' || b.extra === 'leg-bye' || b.extra === 'wide' ? 0 : (b.runs ?? 0);
    const exRuns = total - batRuns;

    runs += total;
    if (legal) legalBalls += 1;
    if (b.wicket) wickets += 1;
    if (batRuns === 4) fours += 1;
    if (batRuns === 6) sixes += 1;

    if (b.extra === 'wide') {
      extras.wides += exRuns;
      extras.total += exRuns;
    } else if (b.extra === 'no-ball') {
      extras.noBalls += exRuns;
      extras.total += exRuns;
    } else if (b.extra === 'bye') {
      extras.byes += exRuns;
      extras.total += exRuns;
    } else if (b.extra === 'leg-bye') {
      extras.legByes += exRuns;
      extras.total += exRuns;
    }

    overRuns.set(b.over, (overRuns.get(b.over) ?? 0) + total);
    overLegal.set(b.over, (overLegal.get(b.over) ?? 0) + (legal ? 1 : 0));

    if (b.batter) {
      const st = batters.get(b.batter) ?? { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null };
      st.runs += batRuns;
      if (b.extra !== 'wide') st.balls += 1;
      if (batRuns === 4) st.fours += 1;
      if (batRuns === 6) st.sixes += 1;
      if (b.wicket && (b.outBatter ?? b.batter) === b.batter) {
        st.out = true;
        st.dismissal = b.dismissal ?? 'out';
      }
      batters.set(b.batter, st);
    }

    if (b.bowler) {
      const bw = bowlers.get(b.bowler) ?? { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 };
      if (legal) bw.legalBalls += 1;
      // Byes and leg-byes are not debited to the bowler
      if (b.extra !== 'bye' && b.extra !== 'leg-bye') bw.runs += total;
      if (b.wicket && b.dismissal !== 'run out') bw.wickets += 1;
      if (b.extra === 'wide') bw.wides += 1;
      if (b.extra === 'no-ball') bw.noBalls += 1;
      bowlers.set(b.bowler, bw);
    }

    if (b.wicket) {
      fallOfWickets.push({
        wicket: wickets,
        score: `${runs}/${wickets}`,
        over: formatOvers(legalBalls),
        batter: b.outBatter ?? b.batter,
        bowler: b.bowler,
        dismissal: b.dismissal ?? 'out',
        seq: b.seq,
      });
    }
  }

  const overs = formatOvers(legalBalls);
  const runRate = legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0;
  const completedOvers = [];
  for (const [ov, count] of overLegal.entries()) {
    if (count >= 6) {
      completedOvers.push({ over: ov, runs: overRuns.get(ov) ?? 0, bucket: overBucket(overRuns.get(ov) ?? 0) });
    }
  }
  completedOvers.sort((a, b) => a.over - b.over);

  const battingCard = [...batters.values()].map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
  }));

  const bowlingCard = [...bowlers.values()].map((b) => ({
    ...b,
    overs: formatOvers(b.legalBalls),
    economy: b.legalBalls > 0 ? Number(((b.runs / b.legalBalls) * 6).toFixed(2)) : 0,
  }));

  const teamInfo = MATCH_META.teams[innings] ?? { name: `Team ${innings}`, short: `T${innings}`, color: '#10b981' };
  const isComplete = legalBalls >= maxOvers * 6 || wickets >= 10;

  return {
    innings,
    team: teamInfo.short,
    teamName: teamInfo.name,
    color: teamInfo.color,
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    fours,
    sixes,
    extras,
    overRuns: Object.fromEntries([...overRuns.entries()].sort((a, b) => a[0] - b[0])),
    completedOvers,
    battingCard,
    bowlingCard,
    fallOfWickets,
    isComplete,
    currentOver: Math.floor(legalBalls / 6),
    ballInOver: legalBalls % 6,
  };
}

export function computeScoreboard(balls, opts = {}) {
  const maxOvers = opts.maxOvers ?? MATCH_META.oversPerInnings;
  const cycle = opts.cycle ?? 1;
  const matchId = opts.matchId ?? MATCH_META.id;

  const inn1 = computeInningsStats(balls, 1, maxOvers);
  const inn2 = computeInningsStats(balls, 2, maxOvers);
  const hasInn2 = balls.some((b) => b.innings === 2);
  const activeInnings = hasInn2 ? 2 : 1;
  const current = activeInnings === 2 ? inn2 : inn1;
  const target = inn1.isComplete || hasInn2 ? inn1.runs + 1 : null;

  let requiredRunRate = null;
  let equation = null;
  let status = balls.length === 0 ? 'pre-match' : 'live';
  let result = null;

  if (target !== null && activeInnings === 2) {
    const runsNeeded = Math.max(0, target - inn2.runs);
    const ballsRemaining = Math.max(0, maxOvers * 6 - inn2.legalBalls);
    if (inn2.runs >= target) {
      status = 'completed';
      const wktsLeft = 10 - inn2.wickets;
      result = `${inn2.teamName} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`;
      equation = result;
      requiredRunRate = 0;
    } else if (inn2.isComplete) {
      status = 'completed';
      if (inn2.runs === inn1.runs) {
        result = 'Match tied!';
      } else {
        const diff = inn1.runs - inn2.runs;
        result = `${inn1.teamName} won by ${diff} run${diff === 1 ? '' : 's'}`;
      }
      equation = result;
      requiredRunRate = null;
    } else {
      requiredRunRate = ballsRemaining > 0 ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2)) : null;
      equation = `${inn2.team} need ${runsNeeded} run${runsNeeded === 1 ? '' : 's'} in ${ballsRemaining} ball${ballsRemaining === 1 ? '' : 's'}`;
    }
  } else if (activeInnings === 1 && inn1.isComplete) {
    equation = `Innings break • Target ${inn1.runs + 1}`;
  }

  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const recentBalls = balls.slice(-12).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ball: b.ball,
    legal: isLegalBall(b),
    runs: b.runs ?? 0,
    totalRuns: ballRuns(b),
    extra: b.extra ?? null,
    wicket: Boolean(b.wicket),
    label: ballLabel(b),
  }));

  const currentOverBalls = lastBall
    ? balls
        .filter((b) => b.innings === activeInnings && b.over === current.currentOver)
        .map((b) => ({ seq: b.seq, label: ballLabel(b), wicket: Boolean(b.wicket), extra: b.extra ?? null, totalRuns: ballRuns(b) }))
    : [];

  // Open prediction over: next over not yet started (current.currentOver + 1)
  const isPredictionOpen = status === 'live' && current.currentOver + 1 < maxOvers;
  const nextPredictOver = isPredictionOpen
    ? { innings: activeInnings, over: current.currentOver + 1, label: `Over ${current.currentOver + 2}` }
    : null;

  return {
    matchId,
    title: MATCH_META.title,
    shortTitle: MATCH_META.shortTitle,
    venue: MATCH_META.venue,
    format: MATCH_META.format,
    maxOvers,
    cycle,
    status,
    result,
    lastSeq: lastBall?.seq ?? 0,
    totalBalls: balls.length,
    activeInnings,
    innings: current.innings,
    team: current.team,
    teamName: current.teamName,
    runs: current.runs,
    wickets: current.wickets,
    overs: current.overs,
    legalBalls: current.legalBalls,
    runRate: current.runRate,
    target,
    requiredRunRate,
    equation,
    currentOver: current.currentOver,
    currentOverBalls,
    recentBalls,
    nextPredictOver,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          innings: lastBall.innings,
          over: lastBall.over,
          ball: lastBall.ball,
          batter: lastBall.batter,
          bowler: lastBall.bowler,
          runs: lastBall.runs,
          totalRuns: ballRuns(lastBall),
          extra: lastBall.extra,
          wicket: lastBall.wicket,
          label: ballLabel(lastBall),
        }
      : null,
    inningsSummary: {
      1: {
        team: inn1.team,
        teamName: inn1.teamName,
        color: inn1.color,
        runs: inn1.runs,
        wickets: inn1.wickets,
        overs: inn1.overs,
        runRate: inn1.runRate,
        fours: inn1.fours,
        sixes: inn1.sixes,
        extras: inn1.extras,
        battingCard: inn1.battingCard,
        bowlingCard: inn1.bowlingCard,
        fallOfWickets: inn1.fallOfWickets,
      },
      2: {
        team: inn2.team,
        teamName: inn2.teamName,
        color: inn2.color,
        runs: inn2.runs,
        wickets: inn2.wickets,
        overs: inn2.overs,
        runRate: inn2.runRate,
        fours: inn2.fours,
        sixes: inn2.sixes,
        extras: inn2.extras,
        battingCard: inn2.battingCard,
        bowlingCard: inn2.bowlingCard,
        fallOfWickets: inn2.fallOfWickets,
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

export function ballLabel(ball) {
  if (ball.wicket) return 'W';
  if (ball.extra === 'wide') return (ball.totalRuns ?? 1) > 1 ? `${ball.totalRuns}wd` : 'wd';
  if (ball.extra === 'no-ball') return (ball.runs ?? 0) > 0 ? `${ball.runs}nb` : 'nb';
  if (ball.extra === 'bye') return `${ball.extraRuns ?? 1}b`;
  if (ball.extra === 'leg-bye') return `${ball.extraRuns ?? 1}lb`;
  return String(ball.runs ?? 0);
}

export function compactScore(sb) {
  return {
    innings: sb.innings,
    team: sb.team,
    runs: sb.runs,
    wickets: sb.wickets,
    overs: sb.overs,
    runRate: sb.runRate,
    target: sb.target,
    requiredRunRate: sb.requiredRunRate,
    equation: sb.equation,
    status: sb.status,
  };
}
