const assert = require("assert");
const { predictOpponent, botBallPick } = require("./bot");

const repeatedBatting = Array.from({ length: 14 }, () => ({ num: 6, role: "batting" }));
const prediction = predictOpponent(repeatedBatting, "batting");
assert(prediction.probabilities[6] > prediction.probabilities[1], "Repeated batting number should become more likely");
assert(Math.abs(Object.values(prediction.probabilities).reduce((a, b) => a + b, 0) - 1) < 1e-9, "Probabilities must sum to 1");
assert(prediction.samples === 14, "Role-filtered sample count should be correct");

const mixedHistory = [
  { num: 6, role: "batting" },
  { num: 2, role: "bowling" },
  { num: 6, role: "batting" },
  { num: 4, role: "bowling" },
  { num: 6, role: "batting" },
];
assert(predictOpponent(mixedHistory, "batting").samples === 3, "Batting and bowling histories must remain separate");
assert(predictOpponent(mixedHistory, "bowling").samples === 2, "Bowling history must remain separate");

for (const difficulty of ["easy", "medium", "hard"]) {
  for (const batting of [true, false]) {
    for (let i = 0; i < 100; i++) {
      const pick = botBallPick(difficulty, batting, repeatedBatting);
      assert(Number.isInteger(pick) && pick >= 1 && pick <= 6, "Bot must always choose a legal number");
    }
  }
}
console.log("BOT AI TESTS PASSED");
