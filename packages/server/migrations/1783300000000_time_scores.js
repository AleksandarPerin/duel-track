'use strict';

// Scores of matches that time cut short: whoever won the most games wins the
// match, equal wins are a draw (MTR 2.1), and an unfinished game is a drawn
// one (MTR 2.4). So 1-0, 1-0-1, 2-0-1, 2-1-1 and the draws 1-1-0 and 0-0-1
// join 2-0, 2-1 and 1-1-1.
const replace = (check) => `
  ALTER TABLE results DROP CONSTRAINT valid_game_total;
  ALTER TABLE results ADD CONSTRAINT valid_game_total CHECK (${check});
`;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(replace(`
    (outcome IN ('intentional_draw', 'double_loss')
       AND player1_game_wins = 0 AND player2_game_wins = 0 AND games_drawn = 0)
    OR (outcome = 'player1_win' AND player1_game_wins > player2_game_wins AND player2_game_wins < 2)
    OR (outcome = 'player2_win' AND player2_game_wins > player1_game_wins AND player1_game_wins < 2)
    OR (outcome = 'draw' AND player1_game_wins = player2_game_wins AND player1_game_wins < 2
       AND player1_game_wins + games_drawn > 0)
  `));
};

/**
 * Fails while such results are stored: they would have to be changed first.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = async (pgm) => {
  pgm.sql(replace(`
    (outcome IN ('intentional_draw', 'double_loss')
       AND player1_game_wins = 0 AND player2_game_wins = 0 AND games_drawn = 0)
    OR (outcome = 'player1_win' AND player1_game_wins = 2 AND player2_game_wins IN (0, 1) AND games_drawn = 0)
    OR (outcome = 'player2_win' AND player2_game_wins = 2 AND player1_game_wins IN (0, 1) AND games_drawn = 0)
    OR (outcome = 'draw' AND player1_game_wins = 1 AND player2_game_wins = 1 AND games_drawn = 1)
  `));
};
