import { Link } from 'react-router-dom';

// Next to every form that asks for a name (PRD Appendix B.2).
export function PrivacyLink() {
  return (
    <p className="auth-card__footnote auth-card__switch">
      <Link to="/privacy">Privacy</Link>: what DuelTrack stores about you.
    </p>
  );
}
