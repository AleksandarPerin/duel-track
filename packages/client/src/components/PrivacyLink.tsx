import { Link } from 'react-router-dom';

export const UNOFFICIAL_NOTICE =
  'DuelTrack is an unofficial fan project, not approved or endorsed by Wizards of the Coast.';

// Next to every form that asks for a name (PRD Appendix B.2).
export function PrivacyLink() {
  return (
    <>
      <p className="auth-card__footnote auth-card__switch">
        <Link to="/privacy">Privacy</Link>: what DuelTrack stores about you.
      </p>
      <p className="auth-card__footnote auth-card__unofficial">{UNOFFICIAL_NOTICE}</p>
    </>
  );
}
