
import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  createIncident,
  listIncidents,
  joinIncident,
} from './incident.api';
import type { Incident } from './incident.types';


export function IncidentsPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [ownerName, setOwnerName] = useState('');

  const [invitationToken, setInvitationToken] = useState('');
  const [participantName, setParticipantName] = useState('');

  async function loadIncidents() {
    try {
      setLoading(true);
      setError('');

      const result = await listIncidents();
      setIncidents(result.incidents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load incidents');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadIncidents();
  }, []);

  useEffect(() => {
  const params = new URLSearchParams(location.search);
  const inviteToken = params.get('invite');

  if (inviteToken) {
    setInvitationToken(inviteToken);
    setShowJoin(true);
  }
}, [location.search]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    try {
      setError('');

      const result = await createIncident({
        title,
        description,
        ownerName,
      });

      const { incident, ownerToken, participantToken } = result;

      sessionStorage.setItem(
        `incident:${incident.id}`,
        JSON.stringify({
          ownerToken,
          participantToken,
          invitationToken: result.incident.invitationToken,
          participantId: incident.ownerId,
          participantName: ownerName,
        }),
      );

      navigate(`/incidents/${incident.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create incident');
    }
  }

  async function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    try {
      setError('');

      const result = await joinIncident({
        invitationToken,
        name: participantName,
      });

      sessionStorage.setItem(
        `incident:${result.incident.id}`,
        JSON.stringify({
          participantToken: result.participantToken,
          participantId: result.participantId,
          participantName,
        }),
      );

      navigate(`/incidents/${result.incident.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join incident');
    }
  }

  function openIncident(incident: Incident) {
    const credentials = sessionStorage.getItem(`incident:${incident.id}`);

    if (!credentials) {
      setError('You need an invitation link to join this incident.');
      return;
    }

    navigate(`/incidents/${incident.id}`);
  }

  return (
    <div className="incidents-page">
      <header className="incidents-header">
        <div>
          <div className="brand">FlytBase Incident Response</div>
          <p className="muted">Live operations and response coordination</p>
        </div>

        <div className="incident-header-actions">
          <button className="btn" onClick={() => navigate('/')}>
            Drone Cockpit
          </button>
          <button className="btn" onClick={() => setShowJoin(true)}>
            Join Incident
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setShowCreate(true)}
          >
            + Create Incident
          </button>
        </div>
      </header>

      <main className="incidents-content">
        <div className="incident-page-title">
          <div>
            <h1>Incident Command Center</h1>
            <p className="muted">
              Manage active operations and review previous incidents.
            </p>
          </div>

          <button className="btn" onClick={() => void loadIncidents()}>
            Refresh
          </button>
        </div>

        {error && <div className="incident-error">{error}</div>}

        <section className="incident-stats">
          <div className="panel incident-stat">
            <span>All incidents</span>
            <strong>{incidents.length}</strong>
          </div>
          <div className="panel incident-stat">
            <span>Active incidents</span>
            <strong>
              {incidents.filter((item) => item.status === 'active').length}
            </strong>
          </div>
          <div className="panel incident-stat">
            <span>Closed incidents</span>
            <strong>
              {incidents.filter((item) => item.status === 'closed').length}
            </strong>
          </div>
        </section>

        <section className="incident-list-section">
          <div className="panel-title">
            <h2>Incidents</h2>
            <span className="pill">{incidents.length} total</span>
          </div>

          {loading ? (
            <p className="muted">Loading incidents...</p>
          ) : incidents.length === 0 ? (
            <div className="incident-empty panel">
              <h3>No incidents yet</h3>
              <p className="muted">
                Create an incident to start coordinating a response.
              </p>
              <button
                className="btn btn-primary"
                onClick={() => setShowCreate(true)}
              >
                Create your first incident
              </button>
            </div>
          ) : (
            <div className="incident-grid">
              {incidents.map((incident) => (
                <article className="panel incident-card" key={incident.id}>
                  <div className="panel-title">
                    <h3>{incident.title}</h3>
                    <span className={`pill pill-${incident.status}`}>
                      {incident.status}
                    </span>
                  </div>

                  <p className="muted">
                    {incident.description || 'No description provided'}
                  </p>

                  <div className="incident-card-meta">
                    <span>
                      {incident.participants.length} participants
                    </span>
                    <span>
                      {new Date(incident.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <button
                    className="btn btn-small"
                    onClick={() => openIncident(incident)}
                  >
                    Open incident
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>

      {showCreate && (
        <div className="incident-modal-backdrop">
          <form className="panel incident-modal" onSubmit={handleCreate}>
            <h2>Create new incident</h2>

            <label>Incident title</label>
            <input
              required
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Drone emergency response"
            />

            <label>Description</label>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Describe the incident..."
              rows={3}
            />

            <label>Your name</label>
            <input
              required
              value={ownerName}
              onChange={(event) => setOwnerName(event.target.value)}
              placeholder="Enter your name"
            />

            <div className="incident-modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Create incident
              </button>
            </div>
          </form>
        </div>
      )}

      {showJoin && (
        <div className="incident-modal-backdrop">
          <form className="panel incident-modal" onSubmit={handleJoin}>
            <h2>Join an incident</h2>

            <label>Invitation token</label>
            <input
              required
              value={invitationToken}
              onChange={(event) => setInvitationToken(event.target.value)}
              placeholder="Paste invitation token"
            />

            <label>Your name</label>
            <input
              required
              value={participantName}
              onChange={(event) => setParticipantName(event.target.value)}
              placeholder="Enter your name"
            />

            <div className="incident-modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setShowJoin(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Join incident
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
