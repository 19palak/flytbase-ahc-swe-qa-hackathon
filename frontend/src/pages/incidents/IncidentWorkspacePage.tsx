import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { config } from '../../config';
import { socketClient, type SocketStatus } from '../../socket/socket-client';

import {
  addIncidentMarker,
  addIncidentObservation,
  closeIncident,
  getIncident,
  getIncidentEvents,
  getPrivateMessages,
} from './incident.api';

import type {
  Incident,
  IncidentEvent,
  Participant,
  PrivateMessage,
} from './incident.types';

import { DEVICES_TOPIC } from '@cockpit/protocol';
import type { DeviceInfo } from '@cockpit/protocol';
import { apiFetch } from '../../api/client';
import { useDeviceSubscriptions } from '../../hooks/useDeviceSubscriptions';
import { useTelemetryStore } from '../../store/telemetry.store';
import { IncidentDroneTelemetry } from './IncidentDroneTelemetry';
import type { IncidentMapMarker } from '../../components/CesiumMap';

const CesiumMap = lazy(() =>
  import('../../components/CesiumMap').then((module) => ({
    default: module.CesiumMap,
  })),
);

interface Credentials {
  ownerToken?: string;
  participantToken: string;
  invitationToken?: string;
  participantId?: string;
  participantName: string;
}

export function IncidentWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const devices = useTelemetryStore((state) => state.devices);
  const setDevices = useTelemetryStore((state) => state.setDevices);
  const telemetryData = useTelemetryStore((state) => state.data);

  useDeviceSubscriptions(devices, config.orgId);

  const [incident, setIncident] = useState<Incident | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [events, setEvents] = useState<IncidentEvent[]>([]);

  const [message, setMessage] = useState('');
  const [observation, setObservation] = useState('');
  const [observationCategory, setObservationCategory] = useState('General');

  // Private messaging state
  const [selectedParticipantId, setSelectedParticipantId] = useState('');
  const [privateMessages, setPrivateMessages] = useState<PrivateMessage[]>([]);
  const [privateMessage, setPrivateMessage] = useState('');

  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [socketStatus, setSocketStatus] =
    useState<SocketStatus>('disconnected');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);

  const isCommander = Boolean(credentials?.ownerToken);

  useEffect(() => {
  if (
    !id ||
    !credentials?.participantToken ||
    !selectedParticipantId
  ) {
    setPrivateMessages([]);
    return;
  }

  let cancelled = false;

  getPrivateMessages(
    id,
    credentials.participantToken,
    selectedParticipantId,
  )
    .then(({ messages }) => {
      if (!cancelled) {
        setPrivateMessages(messages);
      }
    })
    .catch((err) => {
      if (!cancelled) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load private messages',
        );
      }
    });

  return () => {
    cancelled = true;
  };
}, [id, credentials, selectedParticipantId]);

  const addEvent = useCallback((event: IncidentEvent) => {
  setEvents((current) => {
    if (current.some((item) => item.id === event.id)) return current;

    return [...current, event].sort(
      (a, b) => a.timestamp - b.timestamp,
    );
  });

  if (event.type === 'incident-closed') {
    setIncident((current) =>
      current ? { ...current, status: 'closed' } : current,
    );
  }
}, []);

  const handleMapClick = useCallback(
    async (latitude: number, longitude: number) => {
      if (
        !id ||
        !credentials?.participantToken ||
        incident?.status !== 'active'
      ) {
        return;
      }

      const label = window.prompt(
        'Enter a label for this incident marker:',
        'Incident marker',
      );

      if (label === null) return;

      try {
        setError('');

        const result = await addIncidentMarker(
          id,
          credentials.participantToken,
          latitude,
          longitude,
          label.trim() || 'Incident marker',
        );

        addEvent(result.event);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to add map marker',
        );
      }
    },
    [id, credentials, incident, addEvent],
  );

  const incidentMarkers: IncidentMapMarker[] = events
    .filter((event) => event.type === 'map-marker-added')
    .map((event) => ({
      id: event.id,
      latitude: Number(event.data.latitude),
      longitude: Number(event.data.longitude),
      label: String(event.data.label ?? 'Incident marker'),
    }))
    .filter(
      (marker) =>
        Number.isFinite(marker.latitude) &&
        Number.isFinite(marker.longitude),
    );


  useEffect(() => {
    if (!id) {
      navigate('/incidents');
      return;
    }

    const stored = sessionStorage.getItem(`incident:${id}`);

    if (!stored) {
      navigate('/incidents');
      return;
    }

    let parsed: Credentials;

    try {
      parsed = JSON.parse(stored) as Credentials;
    } catch {
      navigate('/incidents');
      return;
    }

    if (!parsed.participantToken) {
      navigate('/incidents');
      return;
    }

    setCredentials(parsed);

    let cancelled = false;

    async function loadWorkspace() {
      try {
        const [incidentResult, eventResult] = await Promise.all([
          getIncident(id!),
          getIncidentEvents(id!, parsed.participantToken),
        ]);

        if (cancelled) return;

        setIncident(incidentResult.incident);
        setParticipants(incidentResult.incident.participants);
        setEvents(eventResult.events);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to load incident',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadWorkspace();

    const unsubscribers = [
      socketClient.onEvent('incident:joined', (payload) => {
        const data = payload as {
          participants?: Participant[];
        };

        if (data.participants) setParticipants(data.participants);
      }),

      socketClient.onEvent('incident:participant-joined', (payload) => {
        const data = payload as { participant: Participant };

        if (data.participant) {
          setParticipants((current) => {
            if (current.some((p) => p.id === data.participant.id)) {
              return current;
            }
            return [...current, data.participant];
          });
        }
      }),

      socketClient.onEvent('incident:participant-left', (payload) => {
        const data = payload as { participantId: string };

        setParticipants((current) =>
          current.filter((p) => p.id !== data.participantId),
        );
      }),

      socketClient.onEvent('incident:new-message', (payload) => {
        addEvent(payload as IncidentEvent);
      }),

      socketClient.onEvent('incident:private-message', (payload) => {
  const incoming = payload as PrivateMessage;

  if (
    incoming.senderId !== parsed.participantId &&
    incoming.recipientId !== parsed.participantId
  ) {
    return;
  }

  setPrivateMessages((current) => {
    if (current.some((item) => item.id === incoming.id)) {
      return current;
    }

    return [...current, incoming].sort(
      (a, b) => a.timestamp - b.timestamp,
    );
  });
}),

      socketClient.onEvent('incident:new-event', (payload) => {
        addEvent(payload as IncidentEvent);
      }),



      socketClient.onEvent('incident:error', (payload) => {
        const data = payload as { message?: string };
        setError(data.message ?? 'Incident connection error');
      }),
    ];

    const unsubscribeStatus = socketClient.onStatus((status) => {
      setSocketStatus(status);

      if (status === 'connected') {
        socketClient.emitEvent('incident:join', {
          incidentId: id,
          participantToken: parsed.participantToken,
        });
      }
    });
    const unsubscribeDevices = socketClient.subscribe(DEVICES_TOPIC, (payload) => {
  if (Array.isArray(payload)) {
    setDevices(payload as DeviceInfo[]);
  }
});

apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
  .then((res) => {
    if (useTelemetryStore.getState().devices.length === 0) {
      setDevices(res.devices);
    }
  })
  .catch(() => undefined);
    socketClient.connect(config.apiUrl, config.orgId);

    return () => {
      cancelled = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      unsubscribeStatus();
      unsubscribeDevices();

      if (socketClient.status === 'connected') {
        socketClient.emitEvent('incident:leave', {
          incidentId: id,
        });
      }

      socketClient.disconnect();
    };
  }, [id, navigate, addEvent]);

  function handleSendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!message.trim()) return;

    try {
      socketClient.emitEvent('incident:send-message', {
        message: message.trim(),
      });
      setMessage('');
      setError('');
    } catch {
      setError('Unable to send message. Check your connection.');
    }
  }

  function handleSendPrivateMessage(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !selectedParticipantId ||
      !privateMessage.trim() ||
      !credentials?.participantId ||
      incident?.status !== 'active'
    ) {
      return;
    }

    try {
      socketClient.emitEvent('incident:send-private-message', {
        recipientId: selectedParticipantId,
        message: privateMessage.trim(),
      });

      setPrivateMessage('');
      setError('');
    } catch {
      setError('Unable to send private message. Check your connection.');
    }
  }

    async function handleAddObservation(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!id || !credentials?.participantToken || !observation.trim()) {
      return;
    }

    try {
      setError('');

      const result = await addIncidentObservation(
        id,
        credentials.participantToken,
        observation.trim(),
        observationCategory,
      );

      addEvent(result.event);
      setObservation('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to add observation',
      );
    }
  }

  async function handleCloseIncident() {
    if (!id || !credentials?.ownerToken) return;

    const confirmed = window.confirm(
      'Are you sure you want to close this incident? This action cannot be undone.',
    );

    if (!confirmed) return;

    try {
      setClosing(true);
      const result = await closeIncident(id, credentials.ownerToken);
      setIncident(result.incident);
      setError('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to close incident',
      );
    } finally {
      setClosing(false);
    }
  }

  async function copyInvitationLink() {
  if (!credentials?.invitationToken) {
    setError('Invitation token is unavailable. Please recreate the incident.');
    return;
  }

  const link = `${window.location.origin}/incidents?invite=${encodeURIComponent(
    credentials.invitationToken
  )}`;

  try {
    await navigator.clipboard.writeText(link);
    window.alert('Invitation link copied successfully!');
  } catch {
    setError('Unable to copy invitation link. Please copy it manually.');
  }
}

  if (loading) {
    return <div className="incidents-page">Loading incident workspace...</div>;
  }

  if (!incident) {
    return (
      <div className="incidents-page">
        <p>{error || 'Incident could not be loaded.'}</p>
        <button className="btn" onClick={() => navigate('/incidents')}>
          Back to incidents
        </button>
      </div>
    );
  }

  return (
    <div className="incident-workspace">
      <header className="workspace-header">
        <div>
          <button
            className="btn btn-small"
            onClick={() => navigate('/incidents')}
          >
            ← Incidents
          </button>
          <h1>{incident.title}</h1>
          <p>{incident.description || 'No description provided'}</p>
        </div>

        <div className="workspace-header-actions">
          <span className={`pill ${incident.status === 'active' ? 'pill-open' : 'pill-closed'}`}>
            {incident.status.toUpperCase()}
          </span>

          <span className="workspace-connection">
            {socketStatus === 'connected' ? '● Live' : `● ${socketStatus}`}
          </span>

          <button className="btn" onClick={copyInvitationLink}>
            Copy invite link
          </button>

          {isCommander && incident.status === 'active' && (
            <button
              className="btn btn-danger"
              onClick={handleCloseIncident}
              disabled={closing}
            >
              {closing ? 'Closing...' : 'Close incident'}
            </button>
          )}
        </div>
      </header>

      {error && <div className="incident-error">{error}</div>}

      <div className="workspace-layout">
        <main className="workspace-main">
          <section className="panel workspace-panel">
            <h2>Incident overview</h2>
            <div className="workspace-details">
              <div>
                <span>Incident ID</span>
                <strong>{incident.id}</strong>
              </div>
              <div>
                <span>Created</span>
                <strong>{new Date(incident.createdAt).toLocaleString()}</strong>
              </div>
              <div>
                <span>Your role</span>
                <strong>{isCommander ? 'Commander' : 'Responder'}</strong>
              </div>
            </div>
          </section>

          <section className="panel workspace-panel">
            <h2>Activity timeline</h2>

            <div className="workspace-timeline">
              {events.length === 0 ? (
                <p className="workspace-muted">No activity recorded yet.</p>
              ) : (
                events.map((item) => (
                  <article className="timeline-item" key={item.id}>
                    <div className="timeline-dot" />
                    <div>
                      <strong>{item.actorName}</strong>
                      <p>
                        {item.type === 'message'
                          ? String(item.data.message ?? '')
                          : item.type === 'map-marker-added'
                            ? `Added marker: ${String(item.data.label ?? 'Incident marker')} (${Number(item.data.latitude).toFixed(5)}, ${Number(item.data.longitude).toFixed(5)})`
                            : item.type === 'observation'
                              ? `[${String(item.data.category ?? 'General')}] ${String(item.data.description ?? '')}`
                              : item.type.replaceAll('-', ' ')}
                      </p>
                      <time>
                        {new Date(item.timestamp).toLocaleString()}
                      </time>
                    </div>
                  </article>
                ))
              )}
            </div>
          </section>

          <IncidentDroneTelemetry
            devices={devices}
            data={telemetryData}
          />

          <section className="workspace-panel">
            <h2>Live Drone Map</h2>
            <div style={{ height: '480px', width: '100%', position: 'relative' }}>
              <Suspense fallback={<div className="map-loading">Loading map…</div>}>
                <CesiumMap
                  incidentMarkers={incidentMarkers}
                  onMapClick={
                    incident?.status === 'active' ? handleMapClick : undefined
                  }
                />
              </Suspense>
            </div>
          </section>

          <section className="panel workspace-panel">
            <h2>Incident communication</h2>

            <div className="workspace-chat">
              {events
                .filter((item) => item.type === 'message')
                .map((item) => (
                  <div className="chat-message" key={item.id}>
                    <strong>{item.actorName}</strong>
                    <p>{String(item.data.message ?? '')}</p>
                    <time>
                      {new Date(item.timestamp).toLocaleTimeString()}
                    </time>
                  </div>
                ))}

              {events.filter((item) => item.type === 'message').length === 0 && (
                <p className="workspace-muted">No messages yet. Start the conversation.</p>
              )}
            </div>

            {incident.status === 'active' && (
              <form className="workspace-chat-form" onSubmit={handleSendMessage}>
                <input
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Type an incident update..."
                  maxLength={2000}
                />
                <button className="btn btn-primary" type="submit">
                  Send
                </button>
              </form>
            )}

            {incident.status === 'closed' && (
              <p className="workspace-muted">
                This incident is closed. Communication is read-only.
              </p>
            )}
          </section>

                    <section className="panel workspace-panel">
            <h2>Incident observations</h2>

            {incident.status === 'active' ? (
              <form
                className="workspace-chat-form"
                onSubmit={handleAddObservation}
              >
                <select
                  value={observationCategory}
                  onChange={(event) =>
                    setObservationCategory(event.target.value)
                  }
                >
                  <option value="General">General</option>
                  <option value="Safety">Safety</option>
                  <option value="Drone">Drone</option>
                  <option value="Environment">Environment</option>
                  <option value="Emergency">Emergency</option>
                </select>

                <input
                  value={observation}
                  onChange={(event) => setObservation(event.target.value)}
                  placeholder="Describe an incident observation..."
                  maxLength={2000}
                />

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={!observation.trim()}
                >
                  Add observation
                </button>
              </form>
            ) : (
              <p className="workspace-muted">
                This incident is closed. Observations are read-only.
              </p>
            )}
          </section>
        </main>

        <aside className="workspace-sidebar">
  {/* Participants */}
  <section className="panel workspace-panel">
    <h2>Participants ({participants.length})</h2>

    {participants.map((participant) => (
      <div className="workspace-participant" key={participant.id}>
        <div className="participant-avatar">
          {participant.name.charAt(0).toUpperCase()}
        </div>

        <div>
          <strong>{participant.name}</strong>
          <span>{participant.role}</span>
        </div>
      </div>
    ))}
  </section>

  {/* Private Messages */}
  <section className="panel workspace-panel">
    <h2>Private Messages</h2>

    <div className="form-group">
      <label htmlFor="private-recipient">
        Select participant
      </label>

      <select
        id="private-recipient"
        value={selectedParticipantId}
        onChange={(event) => {
          setSelectedParticipantId(event.target.value);
          setPrivateMessages([]);
        }}
      >
        <option value="">Choose a participant</option>

        {participants
          .filter(
            (participant) =>
              participant.id !== credentials?.participantId,
          )
          .map((participant) => (
            <option key={participant.id} value={participant.id}>
              {participant.name} ({participant.role})
            </option>
          ))}
      </select>
    </div>

    {selectedParticipantId ? (
      <>
        <div className="private-message-list">
          {privateMessages.length === 0 ? (
            <p>No private messages yet. Start a conversation.</p>
          ) : (
            privateMessages.map((item) => (
              <div className="private-message-item" key={item.id}>
                <strong>
                  {item.senderId === credentials?.participantId
                    ? 'You'
                    : item.senderName}
                </strong>

                <p>{item.message}</p>

                <small>
                  {new Date(item.timestamp).toLocaleString()}
                </small>
              </div>
            ))
          )}
        </div>

        {incident?.status === 'active' ? (
          <form
            className="private-message-form"
            onSubmit={handleSendPrivateMessage}
          >
            <textarea
              value={privateMessage}
              onChange={(event) =>
                setPrivateMessage(event.target.value)
              }
              placeholder="Write a private message..."
              rows={3}
              maxLength={2000}
              required
            />

            <button
              type="submit"
              disabled={!privateMessage.trim()}
            >
              Send Private Message
            </button>
          </form>
        ) : (
          <p>This incident is closed. Messaging is disabled.</p>
        )}
      </>
    ) : (
      <p>Select a participant to start a private conversation.</p>
    )}
  </section>
</aside>
      </div>
    </div>
  );
}
