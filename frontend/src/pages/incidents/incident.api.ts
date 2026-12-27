
import { config } from '../../config';
import type {
  CreateIncidentResponse,
  Incident,
  IncidentEvent,
  IncidentEventsResponse,
  IncidentListResponse,
  JoinIncidentResponse,
  PrivateMessage,
} from './incident.types';

async function incidentFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    token?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${config.apiUrl}/api/incidents${path}`, {
    method: options.method ?? 'GET',
    headers,
    body:
      options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error ?? `Request failed (${response.status})`);
  }

  return result as T;
}

export function listIncidents() {
  return incidentFetch<IncidentListResponse>('');
}

export function createIncident(input: {
  title: string;
  description: string;
  ownerName: string;
}) {
  return incidentFetch<CreateIncidentResponse>('', {
    method: 'POST',
    body: input,
  });
}

export function joinIncident(input: {
  invitationToken: string;
  name: string;
}) {
  return incidentFetch<JoinIncidentResponse>('/join', {
    method: 'POST',
    body: input,
  });
}

export function getIncident(id: string) {
  return incidentFetch<{ incident: Incident }>(`/${id}`);
}

export function getIncidentEvents(id: string, participantToken: string) {
  return incidentFetch<IncidentEventsResponse>(`/${id}/events`, {
    token: participantToken,
  });
}

export function sendIncidentMessage(
  id: string,
  participantToken: string,
  message: string,
) {
  return incidentFetch<{ event: IncidentEvent }>(`/${id}/messages`, {
    method: 'POST',
    token: participantToken,
    body: { message },
  });
}

export function addIncidentObservation(
  id: string,
  participantToken: string,
  description: string,
  category: string,
) {
  return incidentFetch<{ event: IncidentEvent }>(`/${id}/observations`, {
    method: 'POST',
    token: participantToken,
    body: { description, category },
  });
}

export function addIncidentMarker(
  id: string,
  participantToken: string,
  latitude: number,
  longitude: number,
  label: string,
) {
  return incidentFetch<{ event: IncidentEvent }>(`/${id}/markers`, {
    method: 'POST',
    token: participantToken,
    body: { latitude, longitude, label },
  });
}

export function closeIncident(id: string, ownerToken: string) {
  return incidentFetch<{ incident: Incident }>(`/${id}/close`, {
    method: 'POST',
    body: { ownerToken },
  });
}

export function getPrivateMessages(
  id: string,
  participantToken: string,
  otherParticipantId: string,
) {
  return incidentFetch<{ messages: PrivateMessage[] }>(
    `/${id}/private-messages/${encodeURIComponent(otherParticipantId)}`,
    { token: participantToken },
  );
}
