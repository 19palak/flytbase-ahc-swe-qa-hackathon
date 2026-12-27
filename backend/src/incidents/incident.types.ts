export type IncidentStatus = 'active' | 'closed';

export interface Participant {
  id: string;
  name: string;
  joinedAt: number;
  role: 'commander' | 'responder';
}

export type IncidentEventType =
  | 'incident-created'
  | 'participant-joined'
  | 'participant-left'
  | 'message'
  | 'observation'
  | 'map-marker-added'
  | 'incident-closed';

export interface IncidentEvent {
  id: string;
  incidentId: string;
  type: IncidentEventType;
  actorId: string | null;
  actorName: string;
  timestamp: number;
  data: Record<string, unknown>;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  status: IncidentStatus;
  invitationToken: string;
  createdAt: number;
  closedAt: number | null;
  ownerId: string;
  participants: Participant[];
}

export interface CreateIncidentInput {
  title: string;
  description?: string;
  ownerName: string;
}

export interface JoinIncidentInput {
  invitationToken: string;
  name: string;
}

export interface PrivateMessage {
  id: string;
  incidentId: string;
  senderId: string;
  senderName: string;
  recipientId: string;
  recipientName: string;
  message: string;
  timestamp: number;
}