'use strict';

/**
 * A deleted account keeps its row, without name, email or password, because
 * results and the activity log refer to it. deleted_at marks such a row.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql('ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;');
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql('ALTER TABLE users DROP COLUMN IF EXISTS deleted_at;');
};
