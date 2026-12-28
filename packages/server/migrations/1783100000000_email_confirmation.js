'use strict';

/**
 * Accounts need a confirmed email address before they can sign in.
 *
 * Accounts that exist already were made before this rule and count as
 * confirmed. email_tokens holds the links sent by email, for confirming an
 * address or choosing a new password: only a SHA-256 of each token, so the
 * table is of no use to someone who reads it.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;
    UPDATE users SET email_verified_at = NOW();

    CREATE TABLE email_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose    TEXT NOT NULL CHECK (purpose IN ('confirm-email', 'reset-password')),
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX idx_email_tokens_user ON email_tokens(user_id);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS email_tokens;
    ALTER TABLE users DROP COLUMN IF EXISTS email_verified_at;
  `);
};
