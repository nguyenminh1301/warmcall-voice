/**
 * Request and response shapes of the dashboard and public-page HTTP API.
 * Types only: the server and the web app both import this file, so it must not contain runtime code.
 */

/** Why outbound calls are not allowed right now. */
export type SpendPauseReason =
  | 'outbound_disabled'
  | 'start_balance_missing'
  | 'balance_unknown'
  | 'budget_reached';

export interface SpendStatus {
  outboundAllowed: boolean;
  reason: SpendPauseReason | null;
  /** Last known Twilio balance in USD, or null when it could not be read. */
  balanceUsd: number | null;
  /** Start balance minus current balance, or null when either is unknown. */
  spentUsd: number | null;
  /** Spend at which outbound calls stop: budget minus the reserve kept back. */
  stopAtSpentUsd: number;
  /** ISO time of the last balance read attempt, or null before the first one. */
  lastCheckedAt: string | null;
}

export type PersonType = 'resident' | 'guest';
export type CallDirection = 'inbound' | 'outbound';
export type CallChannel = 'phone' | 'browser';
export type WellbeingStatus = 'ok' | 'concern' | 'urgent' | 'unknown';
export type AlertLevel = 'info' | 'warning' | 'urgent';
export type AlertStatus = 'open' | 'resolved';
/** A concern Wren noticed, or a promise to call someone back. */
export type AlertKind = 'concern' | 'callback';
/** Where a transfer to a coordinator stands. */
export type HandoffStatus = 'requested' | 'ringing' | 'connected' | 'unanswered';
/** Why Wren asked for a person; `safety` is the urgent one. */
export type HandoffReasonCode =
  | 'explicit_request'
  | 'safety'
  | 'medical_question'
  | 'out_of_scope'
  | 'repeated_misunderstanding';

export interface PublicConfig {
  phoneNumber: string | null;
  callbacksPaused: boolean;
  turnstileSiteKey: string | null;
  demoResident: { id: number; preferredName: string } | null;
}

export interface CallSummary {
  id: number;
  personId: number | null;
  /** Guests show a first name or "Guest". */
  personName: string;
  personType: PersonType;
  maskedPhone: string | null;
  direction: CallDirection;
  channel: CallChannel;
  status: string;
  wellbeingStatus: WellbeingStatus | null;
  startedAt: string;
  durationS: number | null;
  /** Null for guest calls unless the caller is an admin. */
  summary: string | null;
  turns: number;
  live: boolean;
  /** Set once the call has been transferred, or a transfer was tried. */
  handoffStatus?: HandoffStatus | null;
  handoffReasonCode?: HandoffReasonCode | null;
}

export type LiveCallSummary = CallSummary;

export interface AlertItem {
  id: number;
  level: AlertLevel;
  reason: string;
  quote: string | null;
  status: AlertStatus;
  createdAt: string;
  person: { id: number; preferredName: string; type: PersonType };
  callId: number | null;
  owner: string | null;
  /** Absent means `concern`. */
  kind?: AlertKind;
}

export interface ScheduleItem {
  /** Null for simulated daily defaults. */
  id: number | null;
  personId: number;
  personName: string;
  dueAt: string;
  reason: string;
  source: string;
  status: string;
  simulated: boolean;
}

export interface OverviewResponse {
  stats: {
    callsToday: number;
    answeredRate: number;
    openAlerts: number;
    medianTtftMs: number | null;
    medianTtftProvider: string | null;
  };
  liveCalls: LiveCallSummary[];
  /** Open alerts, newest 5. */
  alerts: AlertItem[];
  /** Next 6 scheduled calls. */
  upcoming: ScheduleItem[];
  /** Last 6 calls. */
  recentCalls: CallSummary[];
  spend: {
    twilioSpentUsd: number | null;
    twilioCeilingUsd: number;
    deepseekTodayUsd: number;
    /** Why outbound calls are paused, or null while they are allowed. */
    outboundPausedReason: SpendPauseReason | null;
  };
}

/** One entry of GET /api/people (guests only for admins). */
export interface PersonListItem {
  id: number;
  preferredName: string;
  fullName: string;
  type: PersonType;
  photo: string | null;
  latestStatus: WellbeingStatus | null;
  nextCallAt: string | null;
}

export interface PersonSummary {
  id: number;
  type: PersonType;
  preferredName: string;
  fullName?: string;
  photo?: string | null;
  maskedPhone?: string | null;
}

export interface PersonMemory {
  profile: Record<string, unknown>;
  rollingSummary: string;
  openItems: string[];
}

export interface PersonNote {
  id: number;
  text: string;
  createdAt: string;
  [key: string]: unknown;
}

/** GET /api/people/:id. Guests: admin only. */
export interface PersonDetailResponse {
  person: PersonSummary;
  memory: PersonMemory;
  notes: PersonNote[];
  nextCalls: ScheduleItem[];
  recentCalls: CallSummary[];
  alerts: AlertItem[];
}

/** PUT /api/people/:id/memory (admin). */
export interface UpdateMemoryRequest {
  rollingSummary?: string;
  openItems?: string[];
}

/** POST /api/people/:id/call-now (admin). 409 with `callbacks_paused` when outbound calls are off. */
export interface CallNowResponse {
  scheduledCallId: number;
}

export type CallStatusFilter = 'live' | 'completed' | 'failed' | 'missed' | (string & {});

/** Query of GET /api/calls. Responds with CallSummary[]. */
export interface CallsQuery {
  status?: CallStatusFilter;
  personId?: number;
  limit?: number;
}

export interface TurnItem {
  idx: number;
  role: 'caller' | 'agent';
  text: string;
  spokenText: string | null;
  interrupted: boolean;
  provider: string | null;
  model: string | null;
  ttftMs: number | null;
  totalMs: number | null;
  hedged: boolean;
  fallback: boolean;
  at: string;
}

export interface ToolItem {
  name: string;
  /** verify_identity input is redacted by the server. */
  input: unknown;
  output: unknown;
  at: string;
}

export interface CallLlmUsage {
  provider: string;
  model: string;
  ttftMs: number | null;
  totalMs: number | null;
  costUsd: number | null;
  hedged: boolean;
  fallback: boolean;
  error: string | null;
}

/** GET /api/calls/:id. Guest calls need admin or `?viewKey=` matching the call. */
export interface CallDetailResponse {
  call: CallSummary;
  turns: TurnItem[];
  tools: ToolItem[];
  checkin: unknown;
  llm: CallLlmUsage[];
}

/** GET /api/alerts?status=open|resolved. */
export interface AlertsQuery {
  status?: AlertStatus;
}

/** POST /api/alerts/:id/assign (admin). */
export interface AssignAlertRequest {
  owner: string;
}

/** GET /api/schedule?days=7. Responds with ScheduleItem[]. */
export interface ScheduleQuery {
  days?: number;
}

export interface ProviderSnapshot {
  id: string;
  model: string;
  classes: string[];
  available: boolean;
  cooldownUntil: string | null;
  medianTtftMs: number | null;
  requestsToday: number;
  rpd: number | null;
  spentTodayUsd: number;
}

export interface RecentLlmRequest {
  at: string;
  provider: string;
  model: string;
  taskClass: string;
  ttftMs: number | null;
  totalMs: number | null;
  hedged: boolean;
  fallback: boolean;
  error: string | null;
}

export interface HourlyTtft {
  hour: string;
  provider: string;
  medianTtftMs: number | null;
  count: number;
}

export interface ModelsResponse {
  providers: ProviderSnapshot[];
  /** Last 50 llm_usage rows. */
  recent: RecentLlmRequest[];
  /** Last 24 hours. */
  hourly: HourlyTtft[];
}

/** GET /api/settings (admin). Effective non-secret configuration, read-only. */
export interface SettingsResponse {
  voice: string;
  transcriptionProvider: string;
  transcriptionModel: string;
  outboundEnabled: boolean;
  hedgeMs: number;
  /** The spend guard's last decision. */
  spend: SpendStatus;
  limits: Record<string, number>;
}

export interface AdminSessionResponse {
  admin: boolean;
}

/** POST /api/admin/session. Sets the `wc_admin` cookie. */
export interface AdminSessionRequest {
  token: string;
}

/** POST /api/guest-voice-token. */
export interface GuestVoiceTokenRequest {
  as?: 'demo-resident';
}

export interface GuestVoiceTokenResponse {
  token: string;
  identity: string;
  /** 32 hex characters, unguessable; grants read access to this guest call. */
  viewKey: string;
}

/** POST /api/callback-request. */
export interface CallbackRequest {
  phone: string;
  firstName?: string;
  turnstileToken?: string;
}

/** Response of POST /api/callback-request; `reason` is set when `ok` is false (for example `callbacks_paused`). */
export interface CallbackResponse {
  ok: boolean;
  reason?: string;
}

export type EventName =
  | 'call.started'
  | 'call.turn'
  | 'call.tool'
  | 'call.interrupt'
  | 'call.ended'
  | 'alert.created'
  | 'handoff.ringing'
  | 'handoff.connected'
  | 'handoff.unanswered';

/** Server-sent events on GET /api/events. Guest call events carry metadata only for public subscribers. */
export interface CallEventBase {
  callId: number;
}

export interface CallStartedEvent extends CallEventBase {
  call: CallSummary;
}

export interface CallTurnEvent extends CallEventBase {
  turn?: TurnItem;
}

export interface CallToolEvent extends CallEventBase {
  tool?: ToolItem;
}

export interface CallInterruptEvent extends CallEventBase {
  idx?: number;
}

export interface CallEndedEvent extends CallEventBase {
  status: string;
}

export interface AlertCreatedEvent extends CallEventBase {
  alert: AlertItem;
}

export interface HandoffRingingEvent extends CallEventBase {
  reason: string;
  reasonCode?: HandoffReasonCode | null;
  summary: string;
}

export interface HandoffConnectedEvent extends CallEventBase {
  /** Seconds from the transfer request to the coordinator answering, when known. */
  secondsToPerson?: number | null;
}

export interface HandoffUnansweredEvent extends CallEventBase {
  reason: string;
}

export interface EventPayloads {
  'call.started': CallStartedEvent;
  'call.turn': CallTurnEvent;
  'call.tool': CallToolEvent;
  'call.interrupt': CallInterruptEvent;
  'call.ended': CallEndedEvent;
  'alert.created': AlertCreatedEvent;
  'handoff.ringing': HandoffRingingEvent;
  'handoff.connected': HandoffConnectedEvent;
  'handoff.unanswered': HandoffUnansweredEvent;
}

export type ServerEvent = {
  [K in EventName]: { event: K; data: EventPayloads[K] };
}[EventName];

export interface ApiErrorBody {
  error: string;
  message?: string;
}

/** POST /api/voice-token (admin). `role: 'coordinator'` returns the softphone token. */
export interface VoiceTokenRequest {
  role?: 'coordinator';
}

export interface VoiceTokenResponse {
  token: string;
  identity: string;
}
