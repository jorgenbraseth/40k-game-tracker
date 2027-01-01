// Hand-authored to match supabase/migrations exactly. Once a real Supabase
// project exists, regenerate with:
//   supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
// and diff against this file before overwriting.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type GameStatus = 'lobby' | 'active' | 'complete' | 'abandoned'
export type GameOutcome = 'seat_1' | 'seat_2' | 'draw'
export type SecondaryRole = 'attacker' | 'defender'
export type PlayerRole = 'attacker' | 'defender'
export type TurnOrder = 'first' | 'second'
export type LayoutVariant = 'A' | 'B' | 'C'
export type SecondaryMode = 'fixed' | 'tactical'
/** Why a drawn Tactical secondary was discarded (secondary_draws.discard_reason). */
export type SecondaryDiscardReason = 'not_achievable' | 'for_cp' | 'new_orders'
// The theme *is* the crest now (see 20260922000000_collapse_theme_and_logo.sql) -- one value
// drives both the color palette (index.css) and the logo (theme.ts's THEMES), so there's no
// separate `Logo` type any more. 'grimdark' is the default, generic look; the rest are one per
// faction. Each also has an independent light/dark variant -- see ColorMode.
export type Theme =
  | 'grimdark'
  | 'votann'
  | 'tyranid'
  | 'tau'
  | 'orks'
  | 'chaos'
  | 'sororitas'
  | 'greyknights'
  | 'mechanicus'
  | 'thousandsons'
  | 'darkangels'
  | 'worldeaters'
  | 'spacewolves'
  | 'necrons'
  | 'chaosknight'
export type FeedbackKind = 'bug' | 'idea' | 'other'
export type FeedbackStatus = 'new' | 'planned' | 'done' | 'dismissed'
export type ColorMode = 'light' | 'dark' | 'system'

export interface Database {
  public: {
    Tables: {
      rulesets: {
        Row: {
          id: string
          name: string
          edition: number
          is_current: boolean
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['rulesets']['Row']> & { name: string; edition: number }
        Update: Partial<Database['public']['Tables']['rulesets']['Row']>
        Relationships: []
      }
      mission_packs: {
        Row: {
          id: string
          ruleset_id: string
          name: string
          valid_from: string
          valid_to: string | null
          is_current: boolean
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['mission_packs']['Row']> & {
          ruleset_id: string
          name: string
          valid_from: string
        }
        Update: Partial<Database['public']['Tables']['mission_packs']['Row']>
        Relationships: []
      }
      missions: {
        Row: {
          id: string
          mission_pack_id: string
          name: string
          max_primary_vp: number
          force_disposition_id: string | null
          opponent_force_disposition_id: string | null
          layout_a_image_path: string | null
          layout_b_image_path: string | null
          layout_c_image_path: string | null
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['missions']['Row']> & {
          mission_pack_id: string
          name: string
        }
        Update: Partial<Database['public']['Tables']['missions']['Row']>
        Relationships: []
      }
      force_dispositions: {
        Row: {
          id: string
          ruleset_id: string
          name: string
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['force_dispositions']['Row']> & {
          ruleset_id: string
          name: string
        }
        Update: Partial<Database['public']['Tables']['force_dispositions']['Row']>
        Relationships: []
      }
      deployments: {
        Row: {
          id: string
          mission_pack_id: string
          name: string
          image_path: string | null
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['deployments']['Row']> & {
          mission_pack_id: string
          name: string
        }
        Update: Partial<Database['public']['Tables']['deployments']['Row']>
        Relationships: []
      }
      secondary_objectives: {
        Row: {
          id: string
          mission_pack_id: string
          name: string
          role: SecondaryRole | null
          max_vp: number
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['secondary_objectives']['Row']> & {
          mission_pack_id: string
          name: string
        }
        Update: Partial<Database['public']['Tables']['secondary_objectives']['Row']>
        Relationships: []
      }
      factions: {
        Row: {
          id: string
          ruleset_id: string
          name: string
          parent_faction_id: string | null
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['factions']['Row']> & {
          ruleset_id: string
          name: string
        }
        Update: Partial<Database['public']['Tables']['factions']['Row']>
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          display_name: string
          avatar_url: string | null
          theme: Theme
          color_mode: ColorMode
          created_at: string
        }
        Insert: {
          id: string
          display_name: string
          avatar_url?: string | null
          theme?: Theme
          color_mode?: ColorMode
          created_at?: string
        }
        Update: Partial<Database['public']['Tables']['profiles']['Row']>
        Relationships: []
      }
      games: {
        Row: {
          id: string
          join_code: string
          status: GameStatus
          mission_pack_id: string
          deployment_id: string | null
          points_limit: number
          total_rounds: number
          current_round: number
          created_by: string | null
          created_at: string
          started_at: string | null
          ended_at: string | null
          outcome: GameOutcome | null
          layout_variant: LayoutVariant | null
          is_retroactive: boolean
        }
        Insert: Partial<Database['public']['Tables']['games']['Row']> & {
          join_code: string
          mission_pack_id: string
          points_limit: number
        }
        Update: Partial<Database['public']['Tables']['games']['Row']>
        Relationships: []
      }
      game_players: {
        Row: {
          id: string
          game_id: string
          user_id: string | null
          seat: 1 | 2
          faction_id: string | null
          army_name: string | null
          army_list_url: string | null
          force_disposition_id: string | null
          mission_id: string | null
          role: PlayerRole | null
          turn_order: TurnOrder | null
          represents_user_id: string | null
          painted_bonus: boolean
          secondary_mode: SecondaryMode | null
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['game_players']['Row']> & {
          game_id: string
          seat: 1 | 2
        }
        Update: Partial<Database['public']['Tables']['game_players']['Row']>
        Relationships: []
      }
      ladders: {
        Row: {
          id: string
          name: string
          created_by: string | null
          created_at: string
          archived_at: string | null
          invite_code: string
          ranking_type: 'elo' | 'glicko2'
        }
        Insert: Partial<Database['public']['Tables']['ladders']['Row']> & { name: string }
        Update: Partial<Database['public']['Tables']['ladders']['Row']>
        Relationships: []
      }
      ladder_members: {
        Row: {
          id: string
          ladder_id: string
          user_id: string
          joined_at: string
        }
        Insert: Partial<Database['public']['Tables']['ladder_members']['Row']> & {
          ladder_id: string
          user_id: string
        }
        Update: Partial<Database['public']['Tables']['ladder_members']['Row']>
        Relationships: []
      }
      game_ladders: {
        Row: {
          game_id: string
          ladder_id: string
          created_at: string
        }
        Insert: { game_id: string; ladder_id: string }
        Update: Partial<Database['public']['Tables']['game_ladders']['Row']>
        Relationships: []
      }
      tournaments: {
        Row: {
          id: string
          name: string
          created_by: string | null
          created_at: string
          points_limit: number
          planned_rounds: number
          pairing_mode: 'swiss' | 'manual'
          current_round: number
          started_at: string | null
          finished_at: string | null
        }
        // Every write except delete goes through an RPC -- clients have no insert/update grant.
        Insert: never
        Update: never
        Relationships: []
      }
      tournament_players: {
        Row: {
          tournament_id: string
          user_id: string
          joined_at: string
          list_submitted_at: string | null
          dropped_at: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      tournament_lists: {
        Row: {
          tournament_id: string
          user_id: string
          faction_id: string
          force_disposition_id: string
          army_name: string | null
          list_text: string | null
          list_url: string | null
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      tournament_pairings: {
        Row: {
          id: string
          tournament_id: string
          round: number
          table_number: number
          player1_id: string | null
          player2_id: string | null
          is_bye: boolean
          game_id: string | null
          result: 'player1' | 'player2' | 'draw' | null
          player1_vp: number | null
          player2_vp: number | null
          ladder_game_id: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      tournament_ladders: {
        Row: {
          tournament_id: string
          ladder_id: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      round_scores: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          battle_round: number
          primary_vp: number
          updated_by: string | null
          updated_at: string
        }
        Insert: Partial<Database['public']['Tables']['round_scores']['Row']> & {
          game_id: string
          game_player_id: string
          battle_round: number
        }
        Update: Partial<Database['public']['Tables']['round_scores']['Row']>
        Relationships: []
      }
      command_points: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          battle_round: number
          cp_gained: number
          cp_spent: number
          updated_by: string | null
          updated_at: string
        }
        Insert: Partial<Database['public']['Tables']['command_points']['Row']> & {
          game_id: string
          game_player_id: string
          battle_round: number
        }
        Update: Partial<Database['public']['Tables']['command_points']['Row']>
        Relationships: []
      }
      secondary_scores: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          battle_round: number
          secondary_objective_id: string
          vp_scored: number
          updated_by: string | null
          updated_at: string
        }
        Insert: Partial<Database['public']['Tables']['secondary_scores']['Row']> & {
          game_id: string
          game_player_id: string
          battle_round: number
          secondary_objective_id: string
        }
        Update: Partial<Database['public']['Tables']['secondary_scores']['Row']>
        Relationships: []
      }
      secondary_draws: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          secondary_objective_id: string
          battle_round: number
          drawn_by: string | null
          drawn_at: string
          discarded_round: number | null
          discard_reason: SecondaryDiscardReason | null
          discarded_by: string | null
          discarded_at: string | null
        }
        Insert: Partial<Database['public']['Tables']['secondary_draws']['Row']> & {
          game_id: string
          game_player_id: string
          secondary_objective_id: string
          battle_round: number
        }
        Update: Partial<Database['public']['Tables']['secondary_draws']['Row']>
        Relationships: []
      }
      game_contests: {
        Row: {
          id: string
          game_id: string
          ladder_id: string
          contested_by: string
          reason: string
          status: 'pending' | 'dismissed' | 'withdrawn' | 'upheld'
          created_at: string
          resolved_at: string | null
          resolved_by: string | null
          resolution_note: string | null
        }
        Insert: Partial<Database['public']['Tables']['game_contests']['Row']>
        Update: Partial<Database['public']['Tables']['game_contests']['Row']>
        Relationships: []
      }
      ladder_game_invalidations: {
        Row: {
          game_id: string
          ladder_id: string
          invalidated_by: string
          reason: string
          invalidated_at: string
        }
        Insert: Partial<Database['public']['Tables']['ladder_game_invalidations']['Row']>
        Update: Partial<Database['public']['Tables']['ladder_game_invalidations']['Row']>
        Relationships: []
      }
      game_player_verifications: {
        Row: {
          game_player_id: string
          game_id: string
          verified_by: string
          verified_at: string
        }
        Insert: Partial<Database['public']['Tables']['game_player_verifications']['Row']> & {
          game_player_id: string
          game_id: string
          verified_by: string
        }
        Update: Partial<Database['public']['Tables']['game_player_verifications']['Row']>
        Relationships: []
      }
      game_unlock_requests: {
        Row: {
          id: string
          game_id: string
          requested_by: string
          status: 'pending' | 'approved' | 'rejected' | 'cancelled'
          created_at: string
          resolved_at: string | null
          resolved_by: string | null
        }
        Insert: Partial<Database['public']['Tables']['game_unlock_requests']['Row']>
        Update: Partial<Database['public']['Tables']['game_unlock_requests']['Row']>
        Relationships: []
      }
      join_attempts: {
        Row: {
          id: string
          user_id: string | null
          code_attempted: string
          success: boolean
          reason: string | null
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['join_attempts']['Row']> & {
          code_attempted: string
          success: boolean
        }
        Update: Partial<Database['public']['Tables']['join_attempts']['Row']>
        Relationships: []
      }
      mission_objective_lines: {
        Row: {
          id: string
          mission_id: string
          window_label: string
          when_label: string | null
          condition_text: string
          vp_value: number
          is_counter: boolean
          is_cumulative_bonus: boolean
          sort_order: number
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['mission_objective_lines']['Row']> & {
          mission_id: string
          window_label: string
          condition_text: string
          vp_value: number
        }
        Update: Partial<Database['public']['Tables']['mission_objective_lines']['Row']>
        Relationships: []
      }
      secondary_objective_lines: {
        Row: {
          id: string
          secondary_objective_id: string
          window_label: string
          when_label: string | null
          condition_text: string
          vp_value: number
          is_counter: boolean
          is_cumulative_bonus: boolean
          mode: SecondaryMode | null
          sort_order: number
          created_at: string
        }
        Insert: Partial<Database['public']['Tables']['secondary_objective_lines']['Row']> & {
          secondary_objective_id: string
          window_label: string
          condition_text: string
          vp_value: number
        }
        Update: Partial<Database['public']['Tables']['secondary_objective_lines']['Row']>
        Relationships: []
      }
      primary_objective_ticks: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          battle_round: number
          mission_objective_line_id: string
          count: number
          updated_by: string | null
          updated_at: string
        }
        Insert: Partial<Database['public']['Tables']['primary_objective_ticks']['Row']> & {
          game_id: string
          game_player_id: string
          battle_round: number
          mission_objective_line_id: string
        }
        Update: Partial<Database['public']['Tables']['primary_objective_ticks']['Row']>
        Relationships: []
      }
      secondary_objective_ticks: {
        Row: {
          id: string
          game_id: string
          game_player_id: string
          battle_round: number
          secondary_objective_line_id: string
          count: number
          updated_by: string | null
          updated_at: string
        }
        Insert: Partial<Database['public']['Tables']['secondary_objective_ticks']['Row']> & {
          game_id: string
          game_player_id: string
          battle_round: number
          secondary_objective_line_id: string
        }
        Update: Partial<Database['public']['Tables']['secondary_objective_ticks']['Row']>
        Relationships: []
      }
      feedback: {
        Row: {
          id: string
          user_id: string
          created_at: string
          kind: FeedbackKind
          message: string
          page: string | null
          app_version: string | null
          platform: string | null
          status: FeedbackStatus
          note: string | null
          updated_at: string
        }
        // Written only through submit_feedback / triage_feedback.
        Insert: Partial<Database['public']['Tables']['feedback']['Row']>
        Update: Partial<Database['public']['Tables']['feedback']['Row']>
        Relationships: []
      }
    }
    Views: {
      game_totals: {
        Row: {
          game_player_id: string
          game_id: string
          seat: 1 | 2
          primary_total: number
          secondary_total: number
          painted_bonus_vp: number
          total_vp: number
        }
        Relationships: []
      }
    }
    Functions: {
      is_game_participant: {
        Args: { p_game_id: string }
        Returns: boolean
      }
      generate_join_code: {
        Args: Record<string, never>
        Returns: string
      }
      create_game: {
        Args: {
          p_points_limit: number
          p_ladder_ids?: string[]
          p_force_disposition_id?: string | null
          p_faction_id?: string | null
          p_army_name?: string | null
        }
        Returns: string
      }
      create_ladder: {
        Args: { p_name: string }
        Returns: string
      }
      join_game_by_code: {
        Args: {
          p_code: string
          p_force_disposition_id?: string | null
          p_faction_id?: string | null
          p_army_name?: string | null
        }
        Returns: string | null
      }
      resolve_game_mission: {
        Args: { p_game_id: string }
        Returns: undefined
      }
      start_game: {
        Args: { p_game_id: string }
        Returns: undefined
      }
      set_role: {
        Args: { p_game_id: string; p_attacker_game_player_id: string | null }
        Returns: undefined
      }
      set_turn_order: {
        Args: { p_game_id: string; p_first_game_player_id: string | null }
        Returns: undefined
      }
      set_game_ladders: {
        Args: { p_game_id: string; p_ladder_ids: string[] }
        Returns: undefined
      }
      get_ladder_invite_code: {
        Args: { p_ladder_id: string }
        Returns: string
      }
      regenerate_ladder_invite_code: {
        Args: { p_ladder_id: string }
        Returns: string
      }
      join_ladder_by_code: {
        Args: { p_ladder_id: string; p_code: string }
        Returns: undefined
      }
      join_ladder_by_invite_code: {
        Args: { p_code: string }
        Returns: string
      }
      log_completed_game: {
        Args: {
          p_points_limit: number
          p_played_at: string
          p_my_vp: number
          p_opponent_vp: number
          p_my_faction_id?: string | null
          p_my_force_disposition_id?: string | null
          p_my_army_name?: string | null
          p_opponent_represents_user_id?: string | null
          p_opponent_faction_id?: string | null
          p_opponent_force_disposition_id?: string | null
          p_opponent_army_name?: string | null
          p_ladder_ids?: string[]
        }
        Returns: string
      }
      is_game_fully_verified: {
        Args: { p_game_id: string }
        Returns: boolean
      }
      is_game_seat_holder: {
        Args: { p_game_id: string }
        Returns: boolean
      }
      is_ladder_admin: {
        Args: { p_ladder_id: string }
        Returns: boolean
      }
      contest_game: {
        Args: { p_game_id: string; p_reason: string }
        Returns: undefined
      }
      withdraw_game_contest: {
        Args: { p_game_id: string }
        Returns: undefined
      }
      dismiss_game_contest: {
        Args: { p_contest_id: string; p_note?: string | null }
        Returns: undefined
      }
      invalidate_ladder_game: {
        Args: { p_game_id: string; p_ladder_id: string; p_reason: string }
        Returns: undefined
      }
      reinstate_ladder_game: {
        Args: { p_game_id: string; p_ladder_id: string }
        Returns: undefined
      }
      is_ladder_admin_for_game: {
        Args: { p_game_id: string }
        Returns: boolean
      }
      request_game_unlock: {
        Args: { p_game_id: string }
        Returns: string
      }
      approve_game_unlock_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      reject_game_unlock_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      cancel_game_unlock_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      create_tournament: {
        Args: { p_name: string }
        Returns: string
      }
      update_tournament: {
        Args: {
          p_tournament_id: string
          p_name: string
          p_points_limit: number
          p_planned_rounds: number
          p_pairing_mode: 'swiss' | 'manual'
        }
        Returns: undefined
      }
      get_tournament_invite_code: {
        Args: { p_tournament_id: string }
        Returns: string
      }
      regenerate_tournament_invite_code: {
        Args: { p_tournament_id: string }
        Returns: string
      }
      join_tournament_by_invite_code: {
        Args: { p_code: string }
        Returns: string
      }
      submit_tournament_list: {
        Args: {
          p_tournament_id: string
          p_faction_id: string
          p_force_disposition_id: string
          p_army_name?: string | null
          p_list_text?: string | null
          p_list_url?: string | null
        }
        Returns: undefined
      }
      withdraw_tournament_player: {
        Args: { p_tournament_id: string; p_user_id: string }
        Returns: undefined
      }
      reinstate_tournament_player: {
        Args: { p_tournament_id: string; p_user_id: string }
        Returns: undefined
      }
      start_tournament: {
        Args: { p_tournament_id: string }
        Returns: undefined
      }
      start_tournament_round: {
        Args: {
          p_tournament_id: string
          p_round: number
          p_pairings: Array<{ player1: string; player2: string | null }>
        }
        Returns: undefined
      }
      cancel_tournament_round: {
        Args: { p_tournament_id: string }
        Returns: undefined
      }
      start_tournament_game: {
        Args: { p_pairing_id: string }
        Returns: string
      }
      report_tournament_result: {
        Args: { p_pairing_id: string; p_player1_vp: number; p_player2_vp: number }
        Returns: undefined
      }
      set_tournament_ladders: {
        Args: { p_tournament_id: string; p_ladder_ids: string[] }
        Returns: undefined
      }
      set_tournament_finished: {
        Args: { p_tournament_id: string; p_finished: boolean }
        Returns: undefined
      }
      is_app_admin: { Args: Record<string, never>; Returns: boolean }
      submit_feedback: {
        Args: { p_kind: FeedbackKind; p_message: string; p_page?: string; p_app_version?: string; p_platform?: string }
        Returns: undefined
      }
      triage_feedback: {
        Args: { p_id: string; p_status: FeedbackStatus; p_note?: string }
        Returns: undefined
      }
      create_feedback_key: { Args: Record<string, never>; Returns: string }
      revoke_feedback_key: { Args: Record<string, never>; Returns: undefined }
      feedback_key_info: {
        Args: Record<string, never>
        Returns: Array<{ created_at: string; last_used_at: string | null }>
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
