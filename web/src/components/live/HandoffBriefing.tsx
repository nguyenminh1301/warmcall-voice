import { Link } from 'react-router';
import type { CallDetailResponse, HandoffReasonCode, PersonDetailResponse } from '@shared/api-types';
import { isCallerVerified, lastCallerQuote, reasonCodeInfo, wrenActions } from '../../pages/live/handoff';
import { residentPhoto } from '../../pages/live/format';
import { Avatar } from '../Avatar';
import { StatusPill } from '../StatusPill';
import './live.css';

interface HandoffBriefingProps {
  /** The transferred call; undefined while it loads. */
  detail: CallDetailResponse | undefined;
  /** The person's memory and alerts; undefined while they load or for a guest. */
  person: PersonDetailResponse | undefined;
  reason: string | null;
  reasonCode: HandoffReasonCode | null | undefined;
  summary: string;
}

/**
 * What the coordinator reads before answering: who it is, whether they are verified, why Wren
 * transferred, what is open for them and what Wren already did, with a link to the live transcript.
 */
export function HandoffBriefing({ detail, person, reason, reasonCode, summary }: HandoffBriefingProps) {
  if (detail === undefined) {
    return <p className="handoff-sub">Loading who is calling…</p>;
  }
  const { call } = detail;
  const guest = call.personType === 'guest';
  const verified = isCallerVerified(detail);
  const code = reasonCodeInfo(reasonCode ?? call.handoffReasonCode);
  const quote = lastCallerQuote(detail.turns);
  const actions = wrenActions(detail.tools);
  const openItems = person?.memory.openItems ?? [];
  const concerns = (person?.alerts ?? []).filter((alert) => alert.status === 'open' && alert.callId === call.id && alert.kind !== 'callback');

  return (
    <div className="briefing">
      <div className="briefing-who">
        <Avatar name={call.personName} src={residentPhoto(call.personName, call.personType)} size="lg" />
        <div className="briefing-who-main">
          <h2 id="handoff-title">{call.personName}</h2>
          <p className="handoff-sub">
            {call.direction === 'inbound' ? 'Called in' : 'Wren called'}
            {call.maskedPhone !== null ? ` · number ${call.maskedPhone}` : ''}
          </p>
          <div className="briefing-pills">
            <StatusPill tone={guest ? 'neutral' : verified ? 'success' : 'warning'}>
              {guest ? 'Guest' : verified ? 'Identity confirmed' : 'Identity not confirmed'}
            </StatusPill>
            {code !== null && <StatusPill tone={code.urgent ? 'danger' : 'info'}>{code.urgent ? `Urgent · ${code.label}` : code.label}</StatusPill>}
          </div>
        </div>
      </div>

      <section className="briefing-block" aria-label="Why Wren is transferring">
        <p className="handoff-label">Why Wren is transferring</p>
        <p>{reason ?? 'Wren has not sent a reason yet.'}</p>
        {summary !== '' && <p className="briefing-summary">{summary}</p>}
      </section>

      {quote !== null && (
        <section className="briefing-block" aria-label="Last thing the caller said">
          <p className="handoff-label">Last thing they said</p>
          <p className="briefing-quote">“{quote}”</p>
        </section>
      )}

      {(openItems.length > 0 || concerns.length > 0) && (
        <section className="briefing-block" aria-label="Open items and concerns">
          {concerns.length > 0 && (
            <>
              <p className="handoff-label">Concerns raised on this call</p>
              <ul className="briefing-list">
                {concerns.map((alert) => (
                  <li key={alert.id}>{alert.reason}</li>
                ))}
              </ul>
            </>
          )}
          {openItems.length > 0 && (
            <>
              <p className="handoff-label">Open items</p>
              <ul className="briefing-list">
                {openItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="briefing-block" aria-label="What Wren did">
        <p className="handoff-label">What Wren did</p>
        {actions.length === 0 ? (
          <p>Wren only talked with them so far.</p>
        ) : (
          <ul className="briefing-list">
            {actions.map((action, index) => (
              <li key={`${action}-${String(index)}`}>{action}</li>
            ))}
          </ul>
        )}
      </section>

      <Link className="briefing-link" to={`/app/live/${String(call.id)}`} target="_blank" rel="noreferrer">
        Open the live transcript
      </Link>
    </div>
  );
}
