import { computeScoreboard, formatOvers, ballRuns, isLegalBall } from './scoring.js';

// Deterministic, punchy commentary templates used for instant playback and quota fallback
function templateCommentary(ball, score) {
  const overStr = `${ball.over}.${ball.ball}`;
  const bowler = ball.bowler ?? 'The bowler';
  const batter = ball.batter ?? 'The batter';

  if (ball.wicket) {
    const how = ball.dismissal ?? 'out';
    const lines = [
      `WICKET! ${batter} is ${how}! Huge strike from ${bowler} at ${overStr}. ${score.team} ${score.runs}/${score.wickets}.`,
      `GOT HIM! ${bowler} breaks through — ${batter} departs (${how}). The crowd at Harbour Oval erupts!`,
      `OUT! Big moment in the match: ${batter} walks back (${how}) off ${bowler}.`,
    ];
    return lines[ball.seq % lines.length];
  }
  if (ball.extra === 'wide') {
    return `Wide ball from ${bowler}, drifts down the leg side. Extra run gifted (${score.runs}/${score.wickets}).`;
  }
  if (ball.extra === 'no-ball') {
    return ball.runs > 0
      ? `NO-BALL and punished! ${batter} collects ${ball.runs} plus the free extra off ${bowler}.`
      : `NO-BALL! Overstepped by ${bowler}. Free hit energy builds!`;
  }
  if (ball.extra === 'bye' || ball.extra === 'leg-bye') {
    const kind = ball.extra === 'bye' ? 'bye' : 'leg-bye';
    return `${ball.extraRuns ?? 1} ${kind}${ball.extraRuns > 1 ? 's' : ''} sneaked past the keeper as the batters hustle through.`;
  }
  if (ball.runs === 6) {
    const lines = [
      `MASSIVE SIX! ${batter} launches ${bowler} high over the ropes! Clean strike!`,
      `INTO THE STANDS! ${batter} picks the length early and dispatches it for six!`,
      `BOOM! Six runs! That sailed miles into the night sky off ${batter}'s bat.`,
    ];
    return lines[ball.seq % lines.length];
  }
  if (ball.runs === 4) {
    const lines = [
      `FOUR! Crisp timing from ${batter}, pierces the gap cleanly off ${bowler}.`,
      `CRACKING SHOT! ${batter} finds the boundary rope with ease — four runs!`,
      `RACING AWAY FOR FOUR! Lovely placement by ${batter} to relieve the pressure.`,
    ];
    return lines[ball.seq % lines.length];
  }
  if (ball.runs === 2) {
    return `Good running between the wickets! ${batter} pushes ${bowler} into the deep and comes back for two.`;
  }
  if (ball.runs === 1) {
    return `Sensible single from ${batter}, rotates strike against ${bowler}.`;
  }
  const dots = [
    `Dot ball. Tight line and length from ${bowler}, keeping ${batter} honest.`,
    `No run! Good pressure delivery by ${bowler} right on the money.`,
    `Defended solidly by ${batter}. ${bowler} wins that exchange.`,
  ];
  return dots[ball.seq % dots.length];
}

// Optional external LLM call (Groq or Gemini). Returns string or null on failure/unset.
async function callLlm(prompt, { maxTokens = 120 } = {}) {
  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    if (groqKey) {
      const model = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.choices?.[0]?.message?.content?.trim() || null;
    }

    if (geminiKey) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens },
          }),
          signal: controller.signal,
        },
      );
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function llmProviderName() {
  if (process.env.GROQ_API_KEY) return `groq:${process.env.GROQ_MODEL || 'llama-3.1-8b-instant'}`;
  if (process.env.GEMINI_API_KEY) return `gemini:${process.env.GEMINI_MODEL || 'gemini-2.0-flash'}`;
  return 'template-fallback';
}

// Instant template commentary exported so the live feed NEVER blocks on LLM latency
export function getInstantCommentary(ball, score) {
  return templateCommentary(ball, score);
}

// Generate & cache commentary for a ball (keyed by script slot so looping never burns quota)
export async function generateCommentary(db, ball, score, scriptIndex) {
  const key = `ball:${ball.innings}:${ball.over}:${ball.ball}:${ball.extra ?? 'reg'}:${ball.runs}:${ball.wicket ? 1 : 0}:${scriptIndex ?? 0}`;
  const isKeyMoment = ball.wicket || ball.runs === 6 || ball.runs === 4;

  if (db) {
    const cached = await db.collection('commentaryCache').findOne({ key });
    if (cached) return { text: cached.text, source: cached.source };
  }

  let text = templateCommentary(ball, score);
  let source = 'template';

  // Only spend LLM calls on key moments (wickets, boundaries) and cache forever
  if (isKeyMoment && (process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY)) {
    const prompt =
      `Write ONE exciting cricket commentary sentence (max 22 words, no hashtags, no invented stats) for this ball: ` +
      `Innings ${ball.innings}, Over ${ball.over}.${ball.ball}, ${ball.bowler} to ${ball.batter}, ` +
      `${ball.wicket ? `WICKET (${ball.dismissal})` : `${ball.runs} runs${ball.extra ? ` (${ball.extra})` : ''}`}. ` +
      `Score is now ${score.team} ${score.runs}/${score.wickets} in ${score.overs} overs.`;
    const aiText = await callLlm(prompt, { maxTokens: 60 });
    if (aiText && aiText.length <= 220) {
      text = aiText.replace(/^["']|["']$/g, '').trim();
      source = llmProviderName();
    }
  }

  if (db) {
    await db.collection('commentaryCache').updateOne(
      { key },
      { $setOnInsert: { key, text, source, createdAt: new Date() } },
      { upsert: true },
    );
  }
  return { text, source };
}

// Strict intent parser: maps user question -> known safe query + parameters.
// Returns null if no supported match-stats query fits (so we REFUSE instead of hallucinating).
const ALLOWED_INTENTS = new Set([
  'score',
  'run_rate',
  'target',
  'last_over',
  'specific_over',
  'wickets',
  'top_batter',
  'top_bowler',
  'boundaries',
  'extras',
  'player_stats',
  'summary',
  'leaderboard',
]);

export function parseQuestionIntent(question, knownPlayers = []) {
  if (typeof question !== 'string') return null;
  const q = question.toLowerCase().trim();
  if (q.length < 3 || q.length > 300) return null;

  // Reject clearly out-of-scope / future / trivia questions early
  if (/(world cup|ipl \d{4}|20\d{2} winner|weather|joke|recipe|write code|prime minister|stock|bitcoin|who will win the tournament|predict the winner|salary|net worth)/i.test(q)) {
    return null;
  }

  // Specific over: e.g. "what happened in over 5" or "runs in 3rd over"
  const ovMatch = q.match(/(?:over\s+(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+over)/);
  if (ovMatch) {
    const ovNum = Number(ovMatch[1] ?? ovMatch[2]);
    if (ovNum >= 1 && ovNum <= 20) return { intent: 'specific_over', over: ovNum - 1 };
  }

  // Named player lookup
  for (const name of knownPlayers) {
    const parts = name.toLowerCase().split(/\s+/);
    const lastName = parts[parts.length - 1];
    if (q.includes(name.toLowerCase()) || (lastName.length >= 4 && new RegExp(`\\b${lastName}\\b`, 'i').test(q))) {
      return { intent: 'player_stats', player: name };
    }
  }

  if (/\b(leaderboard|top predictor|who is winning predictions|prediction rank|points table)\b/.test(q)) {
    return { intent: 'leaderboard' };
  }
  if (/\b(summary|overview|recap|story so far|how is the match going|match status)\b/.test(q)) {
    return { intent: 'summary' };
  }
  if (/\b(last over|previous over|recent over|this over|current over)\b/.test(q)) {
    return { intent: 'last_over' };
  }
  if (/\b(target|need|required|equation|chase|chasing|runs left|balls left|rrr)\b/.test(q)) {
    return { intent: 'target' };
  }
  if (/\b(run rate|crr|scoring rate|economy)\b/.test(q)) {
    return { intent: 'run_rate' };
  }
  if (/\b(top batter|top scorer|highest scorer|most runs|leading scorer|orange cap|best batter|best batsman|top batsman|leading run)\b/.test(q)) {
    return { intent: 'top_batter' };
  }
  if (/\b(top bowler|most wickets|leading wicket|purple cap|best bowler|highest wicket)\b/.test(q)) {
    return { intent: 'top_bowler' };
  }
  if (/\b(wicket|wickets|out|dismissed|fall of wickets|fow)\b/.test(q)) {
    return { intent: 'wickets' };
  }
  if (/\b(six|sixes|four|fours|boundar|boundaries)\b/.test(q)) {
    return { intent: 'boundaries' };
  }
  if (/\b(extra|extras|wide|wides|no.?ball|no.?balls|bye|byes)\b/.test(q)) {
    return { intent: 'extras' };
  }
  if (/\b(score|runs|overs|who is batting|what's the score|current score)\b/.test(q)) {
    return { intent: 'score' };
  }

  return null;
}

// Optional LLM-assisted intent classifier (LLM ONLY outputs JSON intent, never stats!)
async function classifyWithLlm(question, knownPlayers) {
  if (!process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) return null;
  const prompt =
    `Classify this cricket fan question into JSON ONLY: {"intent": "<one of: ${[...ALLOWED_INTENTS].join(', ')}, unsupported>", "over": null, "player": null}.\n` +
    `Known players: ${knownPlayers.join(', ')}.\n` +
    `If the question asks about anything outside this live match's recorded stats (trivia, future tournaments, off-topic), return {"intent":"unsupported"}.\n` +
    `Question: "${question.replace(/"/g, '')}"`;
  const raw = await callLlm(prompt, { maxTokens: 60 });
  if (!raw) return null;
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!ALLOWED_INTENTS.has(parsed.intent)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// G2: 3 grounded innings highlights computed strictly from recorded ball data
export function buildInningsHighlights(inn) {
  if (!inn || inn.overs === '0.0') return [];
  const highlights = [];
  const topBat = [...inn.battingCard].sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)[0];
  const topBowl = [...inn.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];

  highlights.push(
    `${inn.teamName} finished on ${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate}) with ${inn.fours} fours and ${inn.sixes} sixes.`,
  );
  if (topBat) {
    highlights.push(
      `Batting highlight: ${topBat.name} led with ${topBat.runs} off ${topBat.balls} balls (SR ${topBat.strikeRate}, ${topBat.fours}x4, ${topBat.sixes}x6).`,
    );
  } else {
    highlights.push(`Extras contributed ${inn.extras.total} runs (${inn.extras.wides}w, ${inn.extras.noBalls}nb).`);
  }
  if (topBowl) {
    highlights.push(
      `Bowling highlight: ${topBowl.name} returned ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (Econ ${topBowl.economy}).`,
    );
  } else {
    highlights.push(`${inn.fallOfWickets.length} wickets fell in the innings.`);
  }
  return highlights.slice(0, 3);
}

export function buildInningsSummary(sb) {
  const inn1 = sb.inningsSummary[1];
  const inn2 = sb.inningsSummary[2];
  const lines = [];

  if (sb.totalBalls === 0) {
    return `${sb.title} at ${sb.venue} is about to begin.`;
  }

  const top1 = [...inn1.battingCard].sort((a, b) => b.runs - a.runs)[0];
  const bowl1 = [...inn1.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  let s1 = `${inn1.teamName} posted ${inn1.runs}/${inn1.wickets} in ${inn1.overs} overs (RR ${inn1.runRate}, ${inn1.fours} fours, ${inn1.sixes} sixes)`;
  if (top1) s1 += `, led by ${top1.name} (${top1.runs} off ${top1.balls})`;
  if (bowl1 && bowl1.wickets > 0) s1 += `. ${bowl1.name} led with ${bowl1.wickets}/${bowl1.runs}`;
  lines.push(`${s1}.`);

  if (inn2.overs !== '0.0' || sb.activeInnings === 2) {
    const top2 = [...inn2.battingCard].sort((a, b) => b.runs - a.runs)[0];
    const bowl2 = [...inn2.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    let s2 = `${inn2.teamName} are ${inn2.runs}/${inn2.wickets} in ${inn2.overs} overs (RR ${inn2.runRate})`;
    if (top2) s2 += `, with ${top2.name} on ${top2.runs} (${top2.balls})`;
    if (bowl2 && bowl2.wickets > 0) s2 += `; ${bowl2.name} has ${bowl2.wickets}/${bowl2.runs}`;
    lines.push(`${s2}.`);
  }

  if (sb.equation) lines.push(sb.equation);
  return lines.join(' ');
}

export async function answerMatchQuestion({ db, matchId, cycle, balls, question, leaderboard = [] }) {
  const sb = computeScoreboard(balls, { matchId, cycle });
  const inn = sb.inningsSummary[sb.activeInnings];
  const allBatters = [...sb.inningsSummary[1].battingCard, ...sb.inningsSummary[2].battingCard];
  const allBowlers = [...sb.inningsSummary[1].bowlingCard, ...sb.inningsSummary[2].bowlingCard];
  const knownPlayers = [...new Set([...allBatters.map((b) => b.name), ...allBowlers.map((b) => b.name)])];

  let parsed = parseQuestionIntent(question, knownPlayers);
  if (!parsed) {
    parsed = await classifyWithLlm(question, knownPlayers);
  }

  if (!parsed || !ALLOWED_INTENTS.has(parsed.intent)) {
    return {
      grounded: false,
      refused: true,
      intent: 'unsupported',
      sourceQuery: null,
      answer:
        "I can only answer questions about verified stats from this live match (score, run rate, target, overs, wickets, boundaries, extras, player stats, match summary, or prediction leaderboard).",
      data: null,
    };
  }

  const intent = parsed.intent;
  if (balls.length === 0 && intent !== 'leaderboard') {
    return {
      grounded: true,
      refused: false,
      intent,
      sourceQuery: 'balls(matchId, cycle)',
      answer: 'No balls have been bowled yet in the current match cycle. Check back in a moment!',
      data: { totalBalls: 0 },
    };
  }

  switch (intent) {
    case 'score': {
      const text = `${sb.teamName} are ${sb.runs}/${sb.wickets} in ${sb.overs} overs (CRR ${sb.runRate})${sb.equation ? `. ${sb.equation}` : ''}.`;
      return { grounded: true, refused: false, intent, sourceQuery: 'scoreboard.current', answer: text, data: { runs: sb.runs, wickets: sb.wickets, overs: sb.overs, runRate: sb.runRate } };
    }
    case 'run_rate': {
      const rrrText = sb.requiredRunRate !== null ? ` Required run rate is ${sb.requiredRunRate}.` : '';
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'scoreboard.runRate',
        answer: `Current run rate for ${sb.team} is ${sb.runRate} (${sb.runs}/${sb.wickets} in ${sb.overs} overs).${rrrText}`,
        data: { runRate: sb.runRate, requiredRunRate: sb.requiredRunRate },
      };
    }
    case 'target': {
      if (sb.target === null) {
        return {
          grounded: true,
          refused: false,
          intent,
          sourceQuery: 'scoreboard.target',
          answer: `We are still in the 1st innings (${sb.team} ${sb.runs}/${sb.wickets} in ${sb.overs} overs), so no target is set yet.`,
          data: { target: null },
        };
      }
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'scoreboard.equation',
        answer: `Target is ${sb.target}. ${sb.equation}${sb.requiredRunRate ? ` (RRR ${sb.requiredRunRate})` : ''}.`,
        data: { target: sb.target, equation: sb.equation, requiredRunRate: sb.requiredRunRate },
      };
    }
    case 'last_over': {
      const targetOver = sb.currentOver;
      const ovBalls = balls.filter((b) => b.innings === sb.activeInnings && b.over === targetOver);
      const useOver = ovBalls.length > 0 ? targetOver : Math.max(0, targetOver - 1);
      const list = balls.filter((b) => b.innings === sb.activeInnings && b.over === useOver);
      const total = list.reduce((s, b) => s + ballRuns(b), 0);
      const wkts = list.filter((b) => b.wicket).length;
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: `balls(innings=${sb.activeInnings}, over=${useOver})`,
        answer: `Over ${useOver + 1} (${sb.team}): ${total} run${total === 1 ? '' : 's'} and ${wkts} wicket${wkts === 1 ? '' : 's'} across ${list.filter(isLegalBall).length} legal balls (${list.length} deliveries).`,
        data: { over: useOver + 1, runs: total, wickets: wkts },
      };
    }
    case 'specific_over': {
      const ov = Number(parsed.over);
      const list = balls.filter((b) => b.innings === sb.activeInnings && b.over === ov);
      if (list.length === 0) {
        return {
          grounded: true,
          refused: false,
          intent,
          sourceQuery: `balls(innings=${sb.activeInnings}, over=${ov})`,
          answer: `Over ${ov + 1} has not been bowled yet in innings ${sb.activeInnings}.`,
          data: { over: ov + 1, bowled: false },
        };
      }
      const total = list.reduce((s, b) => s + ballRuns(b), 0);
      const wkts = list.filter((b) => b.wicket).length;
      const bowler = list[0].bowler;
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: `balls(innings=${sb.activeInnings}, over=${ov})`,
        answer: `In Over ${ov + 1} (bowled by ${bowler}), ${sb.team} scored ${total} run${total === 1 ? '' : 's'} and lost ${wkts} wicket${wkts === 1 ? '' : 's'}.`,
        data: { over: ov + 1, bowler, runs: total, wickets: wkts },
      };
    }
    case 'wickets': {
      const fow = inn.fallOfWickets;
      if (fow.length === 0) {
        return {
          grounded: true,
          refused: false,
          intent,
          sourceQuery: `balls(innings=${sb.activeInnings}, wicket=true)`,
          answer: `No wickets have fallen yet in ${sb.team}'s innings (${sb.runs}/0 in ${sb.overs} overs).`,
          data: { wickets: 0 },
        };
      }
      const recent = fow.slice(-3).map((w) => `${w.batter} (${w.score}, ${w.over} ov, ${w.dismissal})`).join('; ');
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: `balls(innings=${sb.activeInnings}, wicket=true)`,
        answer: `${fow.length} wicket${fow.length === 1 ? '' : 's'} have fallen in ${sb.team}'s innings. Latest: ${recent}.`,
        data: { wickets: fow.length, latest: fow.slice(-3) },
      };
    }
    case 'top_batter': {
      const sorted = [...allBatters].sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate);
      const top = sorted[0];
      if (!top) {
        return { grounded: true, refused: false, intent, sourceQuery: 'battingCard', answer: 'No batting stats recorded yet.', data: null };
      }
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'battingCard.sort(runs desc)',
        answer: `Top batter so far is ${top.name} with ${top.runs} runs off ${top.balls} balls (SR ${top.strikeRate}, ${top.fours} fours, ${top.sixes} sixes).`,
        data: top,
      };
    }
    case 'top_bowler': {
      const sorted = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy);
      const top = sorted[0];
      if (!top) {
        return { grounded: true, refused: false, intent, sourceQuery: 'bowlingCard', answer: 'No bowling stats recorded yet.', data: null };
      }
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'bowlingCard.sort(wickets desc)',
        answer: `Leading bowler is ${top.name} with ${top.wickets}/${top.runs} in ${top.overs} overs (Econ ${top.economy}).`,
        data: top,
      };
    }
    case 'boundaries': {
      const fours = sb.inningsSummary[1].fours + sb.inningsSummary[2].fours;
      const sixes = sb.inningsSummary[1].sixes + sb.inningsSummary[2].sixes;
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'inningsSummary.boundaries',
        answer: `Total boundaries in the match: ${fours} fours and ${sixes} sixes (${fours + sixes} total). In the current innings, ${sb.team} have ${inn.fours} fours and ${inn.sixes} sixes.`,
        data: { matchFours: fours, matchSixes: sixes, currentInningsFours: inn.fours, currentInningsSixes: inn.sixes },
      };
    }
    case 'extras': {
      const ex = inn.extras;
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: `inningsSummary[${sb.activeInnings}].extras`,
        answer: `${sb.team} extras so far: ${ex.total} total (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes).`,
        data: ex,
      };
    }
    case 'player_stats': {
      const pName = parsed.player;
      const bat = allBatters.find((b) => b.name.toLowerCase() === String(pName).toLowerCase());
      const bowl = allBowlers.find((b) => b.name.toLowerCase() === String(pName).toLowerCase());
      const parts = [];
      if (bat) parts.push(`Batting: ${bat.runs} (${bat.balls}b, SR ${bat.strikeRate}, ${bat.fours}x4, ${bat.sixes}x6${bat.out ? `, ${bat.dismissal}` : ', not out'})`);
      if (bowl && bowl.legalBalls > 0) parts.push(`Bowling: ${bowl.wickets}/${bowl.runs} in ${bowl.overs} ov (Econ ${bowl.economy})`);
      if (parts.length === 0) {
        return { grounded: true, refused: false, intent, sourceQuery: 'playerStats', answer: `${pName} has not recorded stats yet in this match cycle.`, data: null };
      }
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: `playerStats(${pName})`,
        answer: `${pName} — ${parts.join(' | ')}.`,
        data: { player: pName, batting: bat ?? null, bowling: bowl ?? null },
      };
    }
    case 'summary': {
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'inningsSummary',
        answer: buildInningsSummary(sb),
        data: { score: `${sb.runs}/${sb.wickets}`, overs: sb.overs, equation: sb.equation },
      };
    }
    case 'leaderboard': {
      if (!leaderboard || leaderboard.length === 0) {
        return {
          grounded: true,
          refused: false,
          intent,
          sourceQuery: 'predictions.aggregate',
          answer: 'No scored predictions on the leaderboard yet. Place a prediction for the next over to get on the board!',
          data: { leaders: [] },
        };
      }
      const top3 = leaderboard.slice(0, 3).map((r, i) => `#${i + 1} ${r.name} (${r.points} pts)`).join(', ');
      return {
        grounded: true,
        refused: false,
        intent,
        sourceQuery: 'predictions.aggregate',
        answer: `Current prediction leaders: ${top3}.`,
        data: { leaders: leaderboard.slice(0, 3) },
      };
    }
    default:
      return {
        grounded: false,
        refused: true,
        intent: 'unsupported',
        sourceQuery: null,
        answer: "I can't answer that from the live match database.",
        data: null,
      };
  }
}

export { formatOvers };
