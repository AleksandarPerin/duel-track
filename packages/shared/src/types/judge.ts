export interface TournamentJudge {
  tournament_id: string;
  user_id: string;
  assigned_by: string;
  created_at: string;
}

// Joined view used in API responses
export interface TournamentJudgeView extends TournamentJudge {
  display_name: string;
  email: string;
  // A player or waiting sign-up without an account uses this address: maybe the
  // same person, who could then enter their own results.
  email_matches_player: boolean;
}
