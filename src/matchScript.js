// Deterministic, thrilling 20-over-per-innings demo match script.
// Looping the exact same script lets us cache AI commentary safely and keep
// demo playback exciting (close finish in the 20th over) without burning LLM quota.

export const MATCH_META = {
  id: 'demo',
  title: 'Coastal Strikers vs Deccan Knights',
  shortTitle: 'CST vs DCK',
  venue: 'Harbour Oval, West Bay',
  format: 'T20',
  oversPerInnings: 20,
  teams: {
    1: {
      name: 'Coastal Strikers',
      short: 'CST',
      color: '#10b981',
      batters: [
        'Aarav Mehta',
        'Rohan Kulkarni',
        'Kabir Deshmukh',
        'Devansh Rao',
        'Nikhil Joshi',
        'Tanmay Nair',
        'Sameer Bhat',
        'Vikram Sawant',
        'Kunal Patil',
        'Arjun Shetty',
        'Pranav Iyer',
      ],
      bowlers: [
        'Harshvardhan Gill',
        'Siddharth Verma',
        'Zaid Qureshi',
        'Raghav Menon',
        'Manav Tiwari',
        'Omkar Joshi',
      ],
    },
    2: {
      name: 'Deccan Knights',
      short: 'DCK',
      color: '#ef4444',
      batters: [
        'Yashwant Reddy',
        'Daniel Brooks',
        'Aditya Kapoor',
        'Raghav Menon',
        'Omkar Joshi',
        'Varun Sinha',
        'Shubham Dubey',
        'Manav Tiwari',
        'Harshvardhan Gill',
        'Zaid Qureshi',
        'Siddharth Verma',
      ],
      bowlers: [
        'Arjun Shetty',
        'Vikram Sawant',
        'Pranav Iyer',
        'Kunal Patil',
        'Nikhil Joshi',
      ],
    },
  },
};

// Simple seeded PRNG (mulberry32) so match script is identical on every server restart
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DISMISSALS = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];

function generateInnings(rng, innings, target = null) {
  const battingTeam = MATCH_META.teams[innings];
  const bowlingTeam = MATCH_META.teams[innings === 1 ? 2 : 1];
  const batters = battingTeam.batters;
  const bowlers = bowlingTeam.bowlers;
  const maxOvers = MATCH_META.oversPerInnings;

  const balls = [];
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;
  let wickets = 0;
  let totalRuns = 0;
  let legalInOver = 0;
  let over = 0;

  // Bowler rotation ensuring no back-to-back overs from same bowler
  const overBowler = (ov) => {
    if (ov < 4) return bowlers[ov % 2];
    if (ov >= 16) return bowlers[ov % 2 === 0 ? 0 : Math.min(2, bowlers.length - 1)];
    return bowlers[2 + ((ov - 4) % Math.max(1, bowlers.length - 2))];
  };

  while (over < maxOvers && wickets < 10) {
    const bowler = overBowler(over);
    const isDeath = over >= 16;
    const isPowerplay = over < 6;

    while (legalInOver < 6 && wickets < 10) {
      if (target !== null && totalRuns >= target) return balls;

      const r = rng();
      let runs = 0;
      let extraRuns = 0;
      let extra = null;
      let wicket = false;
      let dismissal = null;
      let isLegal = true;

      // In final overs of chase, nudge drama slightly toward the target
      const ballsLeft = (maxOvers - over) * 6 - legalInOver;
      const runsNeeded = target !== null ? target - totalRuns : null;
      const reqRate = runsNeeded !== null && ballsLeft > 0 ? (runsNeeded / ballsLeft) * 6 : 8;
      const chaseBoost = target !== null && reqRate > 10 ? 0.08 : target !== null && reqRate < 5.5 ? -0.05 : 0;

      if (r < 0.035) {
        extra = 'wide';
        extraRuns = 1;
        runs = 0;
        isLegal = false;
      } else if (r < 0.052) {
        extra = 'no-ball';
        extraRuns = 1;
        runs = rng() < 0.3 ? 4 : rng() < 0.55 ? 1 : 0;
        isLegal = false;
      } else if (r < 0.068) {
        extra = 'bye';
        extraRuns = rng() < 0.75 ? 1 : 2;
        runs = 0;
      } else if (r < 0.084) {
        extra = 'leg-bye';
        extraRuns = rng() < 0.8 ? 1 : 2;
        runs = 0;
      } else if (r < (isDeath ? 0.145 : 0.125)) {
        wicket = true;
        dismissal = DISMISSALS[Math.floor(rng() * DISMISSALS.length)];
        runs = 0;
      } else {
        const rr = rng() + chaseBoost;
        if (isDeath) {
          if (rr < 0.24) runs = 0;
          else if (rr < 0.52) runs = 1;
          else if (rr < 0.64) runs = 2;
          else if (rr < 0.84) runs = 4;
          else runs = 6;
        } else if (isPowerplay) {
          if (rr < 0.34) runs = 0;
          else if (rr < 0.64) runs = 1;
          else if (rr < 0.74) runs = 2;
          else if (rr < 0.90) runs = 4;
          else runs = 6;
        } else {
          if (rr < 0.36) runs = 0;
          else if (rr < 0.72) runs = 1;
          else if (rr < 0.83) runs = 2;
          else if (rr < 0.93) runs = 4;
          else runs = 6;
        }
      }

      const ballTotal = runs + extraRuns;
      const striker = batters[strikerIdx];
      const ballNumber = isLegal ? legalInOver + 1 : legalInOver + 1;

      balls.push({
        innings,
        over, // 0-indexed (0 = first over, displayed as Over 1 / 0.x)
        ball: ballNumber,
        legal: isLegal,
        battingTeam: battingTeam.short,
        bowlingTeam: bowlingTeam.short,
        batter: striker,
        bowler,
        runs,
        extraRuns,
        totalRuns: ballTotal,
        extra,
        wicket,
        dismissal,
        outBatter: wicket ? striker : null,
      });

      totalRuns += ballTotal;

      if (wicket) {
        wickets += 1;
        if (wickets < 10 && nextBatterIdx < batters.length) {
          strikerIdx = nextBatterIdx++;
        }
      } else {
        const rotatedRuns = extra === 'bye' || extra === 'leg-bye' ? extraRuns : runs;
        if (rotatedRuns % 2 === 1) {
          [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
        }
      }

      if (isLegal) {
        legalInOver += 1;
      }

      if (target !== null && totalRuns >= target) return balls;
    }

    // End of over: rotate strike
    if (wickets < 10) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }
    over += 1;
    legalInOver = 0;
  }

  return balls;
}

export function buildMatchScript(seed = 2026) {
  const rng = mulberry32(seed);
  const firstInnings = generateInnings(rng, 1, null);
  const firstTotal = firstInnings.reduce((sum, b) => sum + b.totalRuns, 0);
  const target = firstTotal + 1;
  const secondInnings = generateInnings(rng, 2, target);

  return {
    meta: MATCH_META,
    firstInningsTotal: firstTotal,
    target,
    balls: [...firstInnings, ...secondInnings],
  };
}

// Precompute once so every import shares the exact same script
export const DEFAULT_SCRIPT = buildMatchScript(2026);
