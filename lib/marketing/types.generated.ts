/**
 * AUTO-GENERADO por scripts/generate-marketing-types.mjs — NO EDITAR A MANO.
 * Fuente: docs/Daniela_v2.sql
 * sha256 del contrato: a54a73d4559db412cfed0ebf3597a17df342a086f31fa089b4451d0b37ab0ae5
 * Regenerar: npm run marketing:types
 */

/* eslint-disable */

export type MktRunsRow = {
  id: number
  dataset: string
  account_id: string
  day: string
  source_tz: string
  currency: string | null
  status: string
  started_at: string
  finished_at: string | null
  row_count: number | null
  error_code: string | null
  limited: boolean
  is_current: boolean
}

export type MktRunsInsert = {
  id?: number
  dataset: string
  account_id: string
  day: string
  source_tz: string
  currency?: string | null
  status?: string
  started_at?: string
  finished_at?: string | null
  row_count?: number | null
  error_code?: string | null
  limited?: boolean
  is_current?: boolean
}

export type MktQualityRow = {
  account_id: string
  dataset: string
  metric: string
  valid_from: string
  valid_to: string | null
  quality: string
  evidence_ref: string
}

export type MktQualityInsert = {
  account_id: string
  dataset: string
  metric: string
  valid_from: string
  valid_to?: string | null
  quality: string
  evidence_ref: string
}

export type MktOutcomesRow = {
  cohort_day: string
  channel: string
  source_group: string
  customer_id: string
  campaign_id: string
  ad_group_id: string
  requests: number
  valid: number | null
  booked: number | null
  attended: number | null
  updated_at: string
}

export type MktOutcomesInsert = {
  cohort_day: string
  channel: string
  source_group: string
  customer_id?: string
  campaign_id?: string
  ad_group_id?: string
  requests: number
  valid?: number | null
  booked?: number | null
  attended?: number | null
  updated_at?: string
}

export type MktGa4TotalsRow = {
  run_id: number
  dataset: string | null
  sessions: number
  active_users: number
  new_users: number
  engaged_sessions: number
  views: number
  key_events: number
}

export type MktGa4TotalsInsert = {
  run_id: number
  sessions: number
  active_users: number
  new_users: number
  engaged_sessions: number
  views: number
  key_events: number
}

export type MktGa4TrafficRow = {
  run_id: number
  dataset: string | null
  source: string
  medium: string
  channel_group: string
  campaign_id: string
  campaign_name: string
  sessions: number
  engaged_sessions: number
  views: number
  key_events: number
  active_users: number
  new_users: number
}

export type MktGa4TrafficInsert = {
  run_id: number
  source: string
  medium: string
  channel_group: string
  campaign_id: string
  campaign_name: string
  sessions: number
  engaged_sessions: number
  views: number
  key_events: number
  active_users: number
  new_users: number
}

export type MktGa4LandingsRow = {
  run_id: number
  dataset: string | null
  landing_path: string
  channel_group: string
  campaign_id: string
  sessions: number
  engaged_sessions: number
  key_events: number
}

export type MktGa4LandingsInsert = {
  run_id: number
  landing_path: string
  channel_group: string
  campaign_id: string
  sessions: number
  engaged_sessions: number
  key_events: number
}

export type MktGa4PagesRow = {
  run_id: number
  dataset: string | null
  page_path: string
  views: number
  active_users: number
}

export type MktGa4PagesInsert = {
  run_id: number
  page_path: string
  views: number
  active_users: number
}

export type MktGa4EventsRow = {
  run_id: number
  dataset: string | null
  event_name: string
  page_path: string
  source: string
  medium: string
  campaign_id: string
  campaign_name: string
  event_channel: string
  event_location: string
  page_context: string
  event_count: number
  total_users: number
  key_events: number
  form_name: string
}

export type MktGa4EventsInsert = {
  run_id: number
  event_name: string
  page_path: string
  source: string
  medium: string
  campaign_id: string
  campaign_name: string
  event_channel: string
  event_location: string
  page_context: string
  event_count: number
  total_users: number
  key_events: number
  form_name?: string
}

export type MktAdsCampaignsRow = {
  run_id: number
  dataset: string | null
  campaign_id: string
  campaign_name: string
  campaign_type: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktAdsCampaignsInsert = {
  run_id: number
  campaign_id: string
  campaign_name: string
  campaign_type: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktAdsGroupsRow = {
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  ad_group_name: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktAdsGroupsInsert = {
  run_id: number
  campaign_id: string
  ad_group_id: string
  ad_group_name: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktAdsKeywordsRow = {
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  criterion_id: string
  keyword_text: string
  match_type: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktAdsKeywordsInsert = {
  run_id: number
  campaign_id: string
  ad_group_id: string
  criterion_id: string
  keyword_text: string
  match_type: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktAdsTermsRow = {
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  term_category: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktAdsTermsInsert = {
  run_id: number
  campaign_id: string
  ad_group_id: string
  term_category: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktAdsActionsRow = {
  run_id: number
  dataset: string | null
  campaign_id: string
  action_resource: string
  action_name: string
  action_category: string
  conversions: number
  all_conversions: number
  conversion_value: number
  all_conversion_value: number
}

export type MktAdsActionsInsert = {
  run_id: number
  campaign_id: string
  action_resource: string
  action_name: string
  action_category: string
  conversions: number
  all_conversions: number
  conversion_value: number
  all_conversion_value: number
}

export type MktVGa4TotalsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  sessions: number
  active_users: number
  new_users: number
  engaged_sessions: number
  views: number
  key_events: number
}

export type MktVGa4TrafficRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  source: string
  medium: string
  channel_group: string
  campaign_id: string
  campaign_name: string
  sessions: number
  engaged_sessions: number
  views: number
  key_events: number
  active_users: number
  new_users: number
}

export type MktVGa4LandingsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  landing_path: string
  channel_group: string
  campaign_id: string
  sessions: number
  engaged_sessions: number
  key_events: number
}

export type MktVGa4PagesRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  page_path: string
  views: number
  active_users: number
}

export type MktVGa4EventsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  event_name: string
  page_path: string
  source: string
  medium: string
  campaign_id: string
  campaign_name: string
  event_channel: string
  event_location: string
  page_context: string
  event_count: number
  total_users: number
  key_events: number
  form_name: string
}

export type MktVAdsCampaignsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  campaign_id: string
  campaign_name: string
  campaign_type: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktVAdsGroupsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  ad_group_name: string
  observed_status: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
  conversion_value: number
}

export type MktVAdsKeywordsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  criterion_id: string
  keyword_text: string
  match_type: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktVAdsTermsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  campaign_id: string
  ad_group_id: string
  term_category: string
  impressions: number
  clicks: number
  cost_micros: number
  conversions: number
  all_conversions: number
}

export type MktVAdsActionsRow = {
  day: string
  account_id: string
  currency: string | null
  limited: boolean
  finished_at: string | null
  run_id: number
  dataset: string | null
  campaign_id: string
  action_resource: string
  action_name: string
  action_category: string
  conversions: number
  all_conversions: number
  conversion_value: number
  all_conversion_value: number
}

export type MktCheckOpenArgs = {
}

export type MktPublishArgs = {
  p_run: number
  p_expected: number
  p_limited?: boolean
}

export type Database = {
  __InternalSupabase: { PostgrestVersion: '12' }
  public: {
    Tables: {
      mkt_runs: { Row: MktRunsRow; Insert: MktRunsInsert; Update: Partial<MktRunsInsert>; Relationships: [] }
      mkt_quality: { Row: MktQualityRow; Insert: MktQualityInsert; Update: Partial<MktQualityInsert>; Relationships: [] }
      mkt_outcomes: { Row: MktOutcomesRow; Insert: MktOutcomesInsert; Update: Partial<MktOutcomesInsert>; Relationships: [] }
      mkt_ga4_totals: { Row: MktGa4TotalsRow; Insert: MktGa4TotalsInsert; Update: Partial<MktGa4TotalsInsert>; Relationships: [] }
      mkt_ga4_traffic: { Row: MktGa4TrafficRow; Insert: MktGa4TrafficInsert; Update: Partial<MktGa4TrafficInsert>; Relationships: [] }
      mkt_ga4_landings: { Row: MktGa4LandingsRow; Insert: MktGa4LandingsInsert; Update: Partial<MktGa4LandingsInsert>; Relationships: [] }
      mkt_ga4_pages: { Row: MktGa4PagesRow; Insert: MktGa4PagesInsert; Update: Partial<MktGa4PagesInsert>; Relationships: [] }
      mkt_ga4_events: { Row: MktGa4EventsRow; Insert: MktGa4EventsInsert; Update: Partial<MktGa4EventsInsert>; Relationships: [] }
      mkt_ads_campaigns: { Row: MktAdsCampaignsRow; Insert: MktAdsCampaignsInsert; Update: Partial<MktAdsCampaignsInsert>; Relationships: [] }
      mkt_ads_groups: { Row: MktAdsGroupsRow; Insert: MktAdsGroupsInsert; Update: Partial<MktAdsGroupsInsert>; Relationships: [] }
      mkt_ads_keywords: { Row: MktAdsKeywordsRow; Insert: MktAdsKeywordsInsert; Update: Partial<MktAdsKeywordsInsert>; Relationships: [] }
      mkt_ads_terms: { Row: MktAdsTermsRow; Insert: MktAdsTermsInsert; Update: Partial<MktAdsTermsInsert>; Relationships: [] }
      mkt_ads_actions: { Row: MktAdsActionsRow; Insert: MktAdsActionsInsert; Update: Partial<MktAdsActionsInsert>; Relationships: [] }
    }
    Views: {
      mkt_v_ga4_totals: { Row: MktVGa4TotalsRow; Relationships: [] }
      mkt_v_ga4_traffic: { Row: MktVGa4TrafficRow; Relationships: [] }
      mkt_v_ga4_landings: { Row: MktVGa4LandingsRow; Relationships: [] }
      mkt_v_ga4_pages: { Row: MktVGa4PagesRow; Relationships: [] }
      mkt_v_ga4_events: { Row: MktVGa4EventsRow; Relationships: [] }
      mkt_v_ads_campaigns: { Row: MktVAdsCampaignsRow; Relationships: [] }
      mkt_v_ads_groups: { Row: MktVAdsGroupsRow; Relationships: [] }
      mkt_v_ads_keywords: { Row: MktVAdsKeywordsRow; Relationships: [] }
      mkt_v_ads_terms: { Row: MktVAdsTermsRow; Relationships: [] }
      mkt_v_ads_actions: { Row: MktVAdsActionsRow; Relationships: [] }
    }
    Functions: {
      mkt_check_open: { Args: MktCheckOpenArgs; Returns: undefined }
      mkt_publish: { Args: MktPublishArgs; Returns: undefined }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}

export const CONTRACT_SHA256 = 'a54a73d4559db412cfed0ebf3597a17df342a086f31fa089b4451d0b37ab0ae5'
export const CONTRACT_DATASETS = [
  'ga4_totals',
  'ga4_traffic',
  'ga4_landings',
  'ga4_pages',
  'ga4_events',
  'ads_campaigns',
  'ads_groups',
  'ads_keywords',
  'ads_terms',
  'ads_actions',
] as const
