import { Link } from 'react-router-dom';
import { UNOFFICIAL_NOTICE } from '../components/PrivacyLink';
import { ThemeButton } from '../components/ThemeButton';
import '../styles/layout.css';

const CONTACT = 'dueltrack1337@gmail.com';
const contact = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

// What people are told about their data (GDPR Art. 13; PRD Appendix B.2).
// Everything here is a promise: the periods are kept by
// server/src/account/account.service.ts and by the settings at Render and
// Brevo named in the README. Change them together.
export function PrivacyPage() {
  return (
    <main className="page">
      <ThemeButton corner />
      <p>
        <Link className="tap-link" to="/">← DuelTrack</Link>
      </p>
      <h1>Privacy</h1>
      <p>Last changed: 28 December 2026</p>
      <p>
        DuelTrack runs Magic tournaments. It is a small private project by Aleksandar Perin, who is responsible for your
        data. Questions, or want something deleted? Write to {contact}.
      </p>
      <p>{UNOFFICIAL_NOTICE}</p>

      <h2>What is stored, and why</h2>
      <ul>
        <li>
          <strong>Players without an account:</strong> the name you or the organizer entered, and an email address if
          one was given. It doesn’t have to be your real name.
        </li>
        <li>
          <strong>People with an account:</strong> your name, your email address and your password in scrambled form
          (nobody can read it). The email address is used to confirm your account and to replace a forgotten password.
          There is no advertising or newsletter.
        </li>
        <li>
          <strong>Tournaments:</strong> your matches, results and standings, and a log of who entered or changed what,
          so that mistakes can be corrected. A correction can include a short reason typed by the organizer or a judge.
        </li>
        <li>
          <strong>Technical logs:</strong> the internet (IP) address of your device and the pages it asked for, to keep
          DuelTrack working and stop misuse.
        </li>
      </ul>
      <p>
        This is needed to run the tournament you take part in and the account you asked for. The logs are kept because
        of our legitimate interest in keeping DuelTrack safe.
      </p>

      <h2>Who can see it</h2>
      <ul>
        <li>Anyone with the link to a tournament can see the players’ names, pairings, results and standings.</li>
        <li>The organizer can also see the email addresses given for that tournament.</li>
        <li>
          An organizer who knows the email address of your account can add you as a judge, and then sees your account’s
          name.
        </li>
        <li>
          Two companies store data for DuelTrack: <strong>Render</strong> (the server and database, in Frankfurt,
          Germany) and <strong>Brevo</strong> (sends the emails). Render is a US company, so some data may be handled in
          the US, under the EU–US Data Privacy Framework or the EU’s standard contract terms.
        </li>
      </ul>
      <p>Your data is never sold, and there are no tracking cookies. The only cookies keep you signed in and
        protect your account.</p>
      <p>
        DuelTrack also keeps a copy of a tournament on the phones of the people running it, so that it works when the
        Wi-Fi drops. The app removes that copy after 3 months.
      </p>
      <p>If you switch between dark and light mode, your choice is kept on your device and is not sent to anyone.</p>

      <h2>How long it is kept</h2>
      <ul>
        <li>Names and email addresses of players without an account: until 3 months after the event.</li>
        <li>Your account: until you delete it. If you never confirm your email address, 7 days.</li>
        <li>Technical logs: 7 days. Records of emails sent: 1 month.</li>
        <li>Database backups: 3 days, so something you delete is gone from those 3 days later.</li>
      </ul>
      <p>Results stay after that, under “Deleted player” instead of your name.</p>

      <h2>Having your data deleted</h2>
      <ul>
        <li>
          <strong>With an account:</strong> sign in, open <Link to="/account">Your account</Link> and choose “Delete my
          account”.
        </li>
        <li>
          <strong>Without an account:</strong> ask the organizer of an event you played in, or write to {contact} with
          the name you gave and the tournament.
        </li>
      </ul>
      <p>
        You can also ask for a copy of your data, ask for it to be corrected, or object to its use. You get an answer
        within one month, and it is free. If you are not happy with the answer, you can complain to the data
        protection authority of your country.
      </p>
    </main>
  );
}
