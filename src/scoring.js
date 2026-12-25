// Pure cricket rules. No I/O, so every rule is unit-testable.
const TEAMS = [
  { name: 'Chennai Chargers', players: ['A. Raman', 'K. Iyer', 'S. Nair', 'V. Kumar', 'M. Das', 'R. Pillai', 'J. Thomas', 'D. Selvam', 'N. Bose', 'P. Anand', 'T. Hari'] },
  { name: 'Mumbai Mariners', players: ['R. Shah', 'I. Khan', 'H. Patil', 'Y. Mehta', 'G. Singh', 'B. Joshi', 'C. Rao', 'F. Sheikh', 'L. Desai', 'O. Fernandes', 'U. Gill'] },
];
const BOWLERS = [6, 7, 8, 9, 10];
const MAX_OVERS = 20;

const newBatter = () => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: false });

function newInnings(number, teamIndex, target = null) {
  const team = TEAMS[teamIndex];
  return {
    number, team: team.name, teamIndex, target,
    runs: 0, wickets: 0, legalBalls: 0, extras: 0,
    striker: team.players[0], nonStriker: team.players[1], nextBatter: 2,
    bowler: null, freeHit: false, overRuns: 0, complete: false,
    batters: {}, bowlers: {},
  };
}

const newGame = (game = 1) => ({ game, innings: [newInnings(1, 0)], result: null });
const current = (state) => state.innings[state.innings.length - 1];
const overs = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;
const runRate = (runs, legal) => (legal ? Math.round((runs * 600) / legal) / 100 : 0);

/** outcome: { runs, extra: null|'wide'|'noball'|'bye'|'legbye', wicket: null|'bowled'|'caught'|'lbw'|'run out' } */
function applyBall(previous, outcome) {
  const state = structuredClone(previous.result ? newGame(previous.game + 1) : previous);
  let inn = current(state);
  if (inn.complete) {
    inn = newInnings(2, 1, inn.runs + 1);
    state.innings.push(inn);
  }
  const fielding = TEAMS[1 - inn.teamIndex];
  const over = Math.floor(inn.legalBalls / 6) + 1;
  if (!inn.bowler) inn.bowler = fielding.players[BOWLERS[(over - 1) % BOWLERS.length]];

  const extra = outcome.extra || null;
  const runs = outcome.runs || 0; // runs run or hit, excluding the 1-run penalty
  let wicket = outcome.wicket || null;
  if (wicket && wicket !== 'run out' && (inn.freeHit || extra === 'noball' || extra === 'wide')) wicket = null;

  const legal = extra !== 'wide' && extra !== 'noball';
  const penalty = legal ? 0 : 1;
  const total = runs + penalty;
  const offBat = extra === null || extra === 'noball' ? runs : 0;
  const batter = inn.striker;
  const bowler = inn.bowler;
  const bat = (inn.batters[batter] ||= newBatter());
  inn.batters[inn.nonStriker] ||= newBatter();
  const bowl = (inn.bowlers[bowler] ||= { runs: 0, balls: 0, wickets: 0 });

  inn.runs += total;
  inn.overRuns += total;
  inn.extras += total - offBat;
  if (extra !== 'wide') bat.balls += 1;
  bat.runs += offBat;
  if (offBat === 4) bat.fours += 1;
  if (offBat === 6) bat.sixes += 1;
  if (extra !== 'bye' && extra !== 'legbye') bowl.runs += total;
  if (legal) { inn.legalBalls += 1; bowl.balls += 1; }

  const ball = {
    game: state.game, innings: inn.number, over,
    ball: (inn.legalBalls - (legal ? 1 : 0)) % 6 + 1,
    legal, batter, nonStriker: inn.nonStriker, bowler,
    runs: total, batRuns: offBat, extra, wicket, dismissed: null,
  };

  if (runs % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  if (wicket) {
    ball.dismissed = batter; // simplification: on a run out the striker on that ball is out
    bat.out = true;
    inn.wickets += 1;
    if (wicket !== 'run out') bowl.wickets += 1;
    const incoming = TEAMS[inn.teamIndex].players[inn.nextBatter++];
    if (incoming) {
      if (inn.striker === batter) inn.striker = incoming; else inn.nonStriker = incoming;
    }
  }
  inn.freeHit = extra === 'noball' || (inn.freeHit && !legal);

  const overComplete = legal && inn.legalBalls % 6 === 0;
  inn.complete = inn.wickets >= 10 || inn.legalBalls >= MAX_OVERS * 6 || (inn.target !== null && inn.runs >= inn.target);
  const endedOver = overComplete || inn.complete ? { innings: inn.number, over, runs: inn.overRuns } : null;
  if (overComplete) {
    [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
    inn.bowler = null;
  }
  if (endedOver) inn.overRuns = 0;

  if (inn.complete && inn.number === 2) {
    const first = state.innings[0];
    if (inn.runs >= inn.target) state.result = `${inn.team} won by ${10 - inn.wickets} wickets`;
    else if (inn.runs === first.runs) state.result = 'Match tied';
    else state.result = `${first.team} won by ${first.runs - inn.runs} runs`;
  }
  return { state, ball, endedOver, inningsEnded: inn.complete };
}

function scoreboard(state) {
  const inn = current(state);
  return {
    game: state.game, innings: inn.number, battingTeam: inn.team,
    runs: inn.runs, wickets: inn.wickets, overs: overs(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls), target: inn.target,
    striker: inn.striker, nonStriker: inn.nonStriker, result: state.result,
  };
}

const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
const BUCKETS = ['0-5', '6-10', '11+'];
// 10 for the right bucket, 3 for an adjacent one.
function pointsFor(predicted, runs) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/** Has this over had its first delivery (or can it never happen)? */
function isLocked(state, innings, over) {
  if (state.result) return true;
  const inn = current(state);
  if (innings < inn.number) return true;
  if (innings > inn.number) return false;
  if (inn.complete) return true;
  const started = Math.ceil(inn.legalBalls / 6);
  const midOverExtra = inn.legalBalls % 6 === 0 && inn.bowler !== null; // wide/no-ball before first legal ball
  return over <= started + (midOverExtra ? 1 : 0);
}

function randomOutcome(random = Math.random) {
  const r = random() * 100;
  if (r < 30) return { runs: 0 };
  if (r < 60) return { runs: 1 };
  if (r < 68) return { runs: 2 };
  if (r < 69) return { runs: 3 };
  if (r < 80) return { runs: 4 };
  if (r < 86) return { runs: 6 };
  if (r < 91) return { wicket: ['bowled', 'caught', 'caught', 'lbw', 'run out'][Math.floor(random() * 5)] };
  if (r < 95) return { extra: 'wide' };
  if (r < 96.5) return { extra: 'noball', runs: 1 };
  if (r < 98) return { extra: 'bye', runs: 1 };
  return { extra: 'legbye', runs: 1 };
}

module.exports = { TEAMS, MAX_OVERS, BUCKETS, newGame, current, applyBall, scoreboard, pointsFor, bucketOf, isLocked, randomOutcome, overs, runRate };
