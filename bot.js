// Adaptive bot AI for single-player hand cricket.
//
// Learns from the player's choices during the current match. A smoothed
// frequency model learns preferences; a first-order Markov model learns
// what tends to follow the player's previous number. No external service,
// model download, or additional dependency is required.

function weightedPick(weights) {
  const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (!total) return 1 + Math.floor(Math.random() * 6);
  let roll = Math.random() * total;
  for (const [number, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return Number(number);
  }
  return Number(entries[entries.length - 1][0]);
}

const NUMBERS = [1, 2, 3, 4, 5, 6];
const BATTER_WEIGHTS = { 1: 3, 2: 2.4, 3: 1.4, 4: 2.2, 5: 1, 6: 1.8 };
const GUESS_WEIGHTS = { 1: 2.4, 2: 2, 3: 1.5, 4: 1.9, 5: 1.2, 6: 1.6 };

function normalize(weights) {
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  return Object.fromEntries(NUMBERS.map((n) => [n, (weights[n] || 0) / total]));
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

// Laplace-style smoothing ensures unseen choices remain possible. Recent
// observations receive slightly more weight than older ones.
function frequencyModel(history, prior = 1) {
  const weights = Object.fromEntries(NUMBERS.map((n) => [n, prior]));
  history.forEach((n, index) => {
    if (!NUMBERS.includes(n)) return;
    const age = history.length - index - 1;
    weights[n] += 0.72 + 0.28 * Math.exp(-age / 7);
  });
  return normalize(weights);
}

// Estimate P(next choice | the player's most recent choice).
function transitionModel(history, previous) {
  const weights = Object.fromEntries(NUMBERS.map((n) => [n, 1]));
  let observations = 0;
  for (let i = 1; i < history.length; i += 1) {
    if (history[i - 1] !== previous || !NUMBERS.includes(history[i])) continue;
    const age = history.length - i - 1;
    weights[history[i]] += 0.65 + 0.35 * Math.exp(-age / 5);
    observations += 1;
  }
  return { probabilities: normalize(weights), observations };
}

function predictNextMove(history = []) {
  const valid = history.filter((n) => NUMBERS.includes(n));
  const frequency = frequencyModel(valid);
  if (!valid.length) return { probabilities: frequency, confidence: 0, samples: 0 };

  const transition = transitionModel(valid, valid[valid.length - 1]);
  const transitionStrength = Math.min(0.78, transition.observations / (transition.observations + 2));
  const probabilities = {};
  for (const n of NUMBERS) {
    probabilities[n] = frequency[n] * (1 - transitionStrength) +
      transition.probabilities[n] * transitionStrength;
  }
  const sorted = Object.values(probabilities).sort((a, b) => b - a);
  return { probabilities: normalize(probabilities), confidence: sorted[0] - sorted[1], samples: valid.length };
}

function blendWithPrior(prediction, prior, strength) {
  const base = normalize(prior);
  const result = {};
  for (const n of NUMBERS) result[n] = base[n] * (1 - strength) + prediction[n] * strength;
  return normalize(result);
}

function botBallPick(difficulty, batting, oppHistory = []) {
  const history = oppHistory.slice(-40).filter((n) => NUMBERS.includes(n));
  const prior = batting ? BATTER_WEIGHTS : GUESS_WEIGHTS;

  if (difficulty === "easy") return weightedPick(prior);

  const model = predictNextMove(history);
  if (difficulty === "medium") {
    const learned = blendWithPrior(model.probabilities, prior, history.length < 4 ? 0.2 : 0.58);
    return weightedPick(learned);
  }

  // Ruthless uses the learned distribution more aggressively, but never
  // becomes deterministic. As a batter, it weighs runs against wicket risk.
  if (history.length >= 3) {
    if (batting) {
      const expectedValue = {};
      for (const n of NUMBERS) {
        expectedValue[n] = n * (1 - model.probabilities[n]) - 5.5 * model.probabilities[n];
      }
      const best = Math.max(...Object.values(expectedValue));
      const weights = Object.fromEntries(NUMBERS.map((n) => [
        n, Math.max(0.04, Math.exp((expectedValue[n] - best) / 2.2)),
      ]));
      return weightedPick(weights);
    }
    return weightedPick(blendWithPrior(model.probabilities, prior, history.length < 6 ? 0.62 : 0.86));
  }

  return weightedPick(blendWithPrior(model.probabilities, prior, 0.35));
}

module.exports = { botTossCall, botTossNumber, botBatBowlChoice, botBallPick, predictNextMove };
