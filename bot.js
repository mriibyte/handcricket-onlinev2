// Online-learning bot for singleplayer Hand Cricket Arena.
// Learns opponent tendencies from completed balls using recency-weighted
// Bayesian frequency estimates plus a first-order Markov transition model.
// It only sees completed previous moves, never the opponent's current pick.

const NUMBERS = [1, 2, 3, 4, 5, 6];

function weightedPick(weights) {
  const entries = Object.entries(weights).filter(([, weight]) => Number(weight) > 0);
  const total = entries.reduce((sum, [, weight]) => sum + Number(weight), 0);
  if (!total) return 1 + Math.floor(Math.random() * 6);
  let roll = Math.random() * total;
  for (const [number, weight] of entries) {
    roll -= Number(weight);
    if (roll <= 0) return Number(number);
  }
  return Number(entries[entries.length - 1][0]);
}

const BATTER_WEIGHTS = { 1: 3, 2: 2.4, 3: 1.4, 4: 2.2, 5: 1, 6: 1.8 };
const GUESS_WEIGHTS = { 1: 2.4, 2: 2, 3: 1.5, 4: 1.9, 5: 1.2, 6: 1.6 };

function normalize(weights) {
  const total = NUMBERS.reduce((sum, n) => sum + (weights[n] || 0), 0) || 1;
  return Object.fromEntries(NUMBERS.map((n) => [n, (weights[n] || 0) / total]));
}

function historyForRole(history, role) {
  return (Array.isArray(history) ? history : [])
    .map((entry) => typeof entry === "number" ? { num: entry, role: null } : entry)
    .filter((entry) => entry && Number.isInteger(Number(entry.num)) && Number(entry.num) >= 1 && Number(entry.num) <= 6)
    .filter((entry) => !entry.role || entry.role === role)
    .slice(-24)
    .map((entry) => ({ num: Number(entry.num), role: entry.role || role }));
}

function predictOpponent(history, opponentRole) {
  const prior = normalize(opponentRole === "batting" ? BATTER_WEIGHTS : GUESS_WEIGHTS);
  const moves = historyForRole(history, opponentRole);
  const frequency = Object.fromEntries(NUMBERS.map((n) => [n, prior[n] * 2.5]));

  moves.forEach((move, index) => {
    const recencyWeight = Math.pow(0.82, moves.length - index - 1);
    frequency[move.num] += recencyWeight;
  });

  const frequencyDistribution = normalize(frequency);
  const transitions = Object.fromEntries(NUMBERS.map((n) => [n, prior[n] * 1.5]));
  for (let i = 1; i < moves.length; i++) {
    const recencyWeight = Math.pow(0.82, moves.length - i - 1);
    if (moves[i - 1].num === moves[moves.length - 1].num) {
      transitions[moves[i].num] += recencyWeight;
    }
  }
  const transitionDistribution = normalize(transitions);
  const learned = Object.fromEntries(NUMBERS.map((n) => [
    n,
    moves.length >= 3
      ? frequencyDistribution[n] * 0.65 + transitionDistribution[n] * 0.35
      : frequencyDistribution[n],
  ]));

  const confidence = Math.min(0.88, moves.length / (moves.length + 5));
  const probabilities = normalize(Object.fromEntries(NUMBERS.map((n) => [
    n,
    prior[n] * (1 - confidence) + learned[n] * confidence,
  ])));

  return { probabilities, samples: moves.length, confidence };
}

function strategicPick(prediction, batting, difficulty) {
  const p = prediction.probabilities;
  const utilities = {};

  if (batting) {
    for (const n of NUMBERS) utilities[n] = n * (1 - p[n]) - 4.5 * p[n];
  } else {
    for (const n of NUMBERS) {
      const expectedRuns = NUMBERS.reduce((sum, batterNum) => sum + (batterNum === n ? 0 : batterNum * p[batterNum]), 0);
      utilities[n] = 8 * p[n] - 0.55 * expectedRuns;
    }
  }

  const temperature = difficulty === "hard" ? 0.55 : difficulty === "medium" ? 1.0 : 1.5;
  const maxUtility = Math.max(...Object.values(utilities));
  const weights = Object.fromEntries(NUMBERS.map((n) => [
    n,
    Math.exp((utilities[n] - maxUtility) / temperature) + 0.015,
  ]));
  return weightedPick(weights);
}

function botTossCall() {
  return Math.random() < 0.5 ? "e" : "o";
}

function botTossNumber() {
  return 1 + Math.floor(Math.random() * 10);
}

function botBatBowlChoice() {
  return Math.random() < 0.65 ? "bat" : "bowl";
}

function botBallPick(difficulty, batting, oppHistory = []) {
  const level = ["easy", "medium", "hard"].includes(difficulty) ? difficulty : "medium";
  const baseWeights = batting ? BATTER_WEIGHTS : GUESS_WEIGHTS;
  const adaptationChance = level === "easy" ? 0.18 : level === "medium" ? 0.58 : 0.9;
  if (Math.random() > adaptationChance) return weightedPick(baseWeights);

  const opponentRole = batting ? "bowling" : "batting";
  return strategicPick(predictOpponent(oppHistory, opponentRole), batting, level);
}

module.exports = { botTossCall, botTossNumber, botBatBowlChoice, botBallPick, predictOpponent };
