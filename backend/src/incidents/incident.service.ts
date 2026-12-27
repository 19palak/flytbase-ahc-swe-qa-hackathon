
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from 'node:crypto';

import type {
  Incident,
  CreateIncidentInput,
  Participant,
  IncidentEvent,
  IncidentEventType,
  PrivateMessage,
} from './incident.types.js';

import {
  IncidentDatabase,
  type IncidentRecord,
} from './incident.database.js';

export class IncidentService {
  private incidents = new Map<string, Incident>();
  private ownerTokenHashes = new Map<string, string>();
  private participantTokenHashes = new Map<string, string>();
  private events = new Map<string, IncidentEvent[]>();
  private privateMessages = new Map<string, PrivateMessage[]>();

  constructor(
    private readonly database: IncidentDatabase = new IncidentDatabase(),
  ) {
    // Restore previously saved incidents.
    for (const record of this.database.loadAll()) {
      const { incident } = record;

      this.incidents.set(incident.id, incident);
      this.ownerTokenHashes.set(
        incident.id,
        record.ownerTokenHash,
      );

      for (const [participantId, hash] of Object.entries(
        record.participantTokenHashes,
      )) {
        this.participantTokenHashes.set(participantId, hash);
      }

      this.events.set(incident.id, record.events);
      this.privateMessages.set(incident.id, record.privateMessages);
    }
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private verifyToken(token: string, expectedHash: string): boolean {
    const actual = Buffer.from(this.hashToken(token), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');

    return (
      actual.length === expected.length &&
      timingSafeEqual(actual, expected)
    );
  }

  private persist(incidentId: string): void {
    const incident = this.incidents.get(incidentId);
    const ownerTokenHash = this.ownerTokenHashes.get(incidentId);

    if (!incident || !ownerTokenHash) return;

    const participantTokenHashes: Record<string, string> = {};

    for (const participant of incident.participants) {
      const hash = this.participantTokenHashes.get(participant.id);

      if (hash) {
        participantTokenHashes[participant.id] = hash;
      }
    }

    const record: IncidentRecord = {
      incident,
      ownerTokenHash,
      participantTokenHashes,
      events: this.events.get(incidentId) ?? [],
      privateMessages: this.privateMessages.get(incidentId) ?? [],
    };

    this.database.save(record);
  }

  private recordEvent(
    incidentId: string,
    type: IncidentEventType,
    actor: Participant | null,
    data: Record<string, unknown> = {},
  ): IncidentEvent {
    const event: IncidentEvent = {
      id: randomUUID(),
      incidentId,
      type,
      actorId: actor?.id ?? null,
      actorName: actor?.name ?? 'System',
      timestamp: Date.now(),
      data,
    };

    const incidentEvents = this.events.get(incidentId) ?? [];
    incidentEvents.push(event);
    this.events.set(incidentId, incidentEvents);

    this.persist(incidentId);

    return event;
  }

  create(input: CreateIncidentInput) {
    const title = input.title?.trim();
    const ownerName = input.ownerName?.trim();

    if (!title) throw new Error('Incident title is required');
    if (!ownerName) throw new Error('Owner name is required');

    const ownerId = randomUUID();
    const ownerToken = randomBytes(32).toString('hex');
    const participantToken = randomBytes(32).toString('hex');

    const owner: Participant = {
      id: ownerId,
      name: ownerName,
      joinedAt: Date.now(),
      role: 'commander',
    };

    const incident: Incident = {
      id: randomUUID(),
      title,
      description: input.description?.trim() ?? '',
      status: 'active',
      invitationToken: randomBytes(32).toString('hex'),
      createdAt: Date.now(),
      closedAt: null,
      ownerId,
      participants: [owner],
    };

    this.incidents.set(incident.id, incident);

    this.ownerTokenHashes.set(
      incident.id,
      this.hashToken(ownerToken),
    );

    this.participantTokenHashes.set(
      ownerId,
      this.hashToken(participantToken),
    );

    this.events.set(incident.id, []);
    this.privateMessages.set(incident.id, []);

    this.recordEvent(
      incident.id,
      'incident-created',
      owner,
      {
        title: incident.title,
        description: incident.description,
      },
    );

    return { incident, ownerToken, participantToken };
  }

  getById(id: string): Incident | undefined {
    return this.incidents.get(id);
  }

  getByToken(token: string): Incident | undefined {
    return [...this.incidents.values()].find(
      (incident) => incident.invitationToken === token,
    );
  }

  join(token: string, name: string) {
    const incident = this.getByToken(token);

    if (!incident) throw new Error('Invalid invitation link');

    if (incident.status === 'closed') {
      throw new Error('This incident has been closed');
    }

    const participantName = name?.trim();

    if (!participantName) {
      throw new Error('Participant name is required');
    }

    const participant: Participant = {
      id: randomUUID(),
      name: participantName,
      joinedAt: Date.now(),
      role: 'responder',
    };

    const participantToken = randomBytes(32).toString('hex');

    incident.participants.push(participant);

    this.participantTokenHashes.set(
      participant.id,
      this.hashToken(participantToken),
    );

    this.recordEvent(
      incident.id,
      'participant-joined',
      participant,
    );

    return { incident, participantToken, participant };
  }

  authenticateParticipant(
    incidentId: string,
    participantToken: string,
  ): Participant | undefined {
    const incident = this.getById(incidentId);

    if (!incident || incident.status !== 'active') return undefined;

    for (const participant of incident.participants) {
      const expectedHash = this.participantTokenHashes.get(participant.id);

      if (
        expectedHash &&
        this.verifyToken(participantToken, expectedHash)
      ) {
        return participant;
      }
    }

    return undefined;
  }

  close(id: string, ownerToken: string): Incident {
    const incident = this.getById(id);

    if (!incident) throw new Error('Incident not found');

    if (incident.status === 'closed') {
      throw new Error('Incident is already closed');
    }

    const expectedHash = this.ownerTokenHashes.get(id);

    if (!expectedHash || !this.verifyToken(ownerToken, expectedHash)) {
      throw new Error('Only the incident owner can close it');
    }

    incident.status = 'closed';
    incident.closedAt = Date.now();

    const owner = incident.participants.find(
      (participant) => participant.id === incident.ownerId,
    ) ?? null;

    this.recordEvent(
      incident.id,
      'incident-closed',
      owner,
    );

    return incident;
  }

  addEvent(
    incidentId: string,
    type: IncidentEventType,
    actor: Participant | null,
    data: Record<string, unknown> = {},
  ): IncidentEvent {
    const incident = this.getById(incidentId);

    if (!incident) throw new Error('Incident not found');

    if (incident.status === 'closed') {
      throw new Error('Cannot add events to a closed incident');
    }

    return this.recordEvent(incidentId, type, actor, data);
  }

  getEvents(incidentId: string): IncidentEvent[] {
    return [...(this.events.get(incidentId) ?? [])];
  }

  addPrivateMessage(
    incidentId: string,
    sender: Participant,
    recipientId: string,
    message: string,
  ): PrivateMessage {
    const incident = this.getById(incidentId);

    if (!incident || incident.status !== 'active') {
      throw new Error('Incident is unavailable');
    }

    const senderExists = incident.participants.some(
      (participant) => participant.id === sender.id,
    );

    const recipient = incident.participants.find(
      (participant) => participant.id === recipientId,
    );

    if (!senderExists || !recipient) {
      throw new Error('Invalid conversation participants');
    }

    const trimmedMessage = message.trim();

    if (!trimmedMessage || trimmedMessage.length > 2000) {
      throw new Error('Message must contain 1–2000 characters');
    }

    const privateMessage: PrivateMessage = {
      id: randomUUID(),
      incidentId,
      senderId: sender.id,
      senderName: sender.name,
      recipientId: recipient.id,
      recipientName: recipient.name,
      message: trimmedMessage,
      timestamp: Date.now(),
    };

    const messages = this.privateMessages.get(incidentId) ?? [];
    messages.push(privateMessage);
    this.privateMessages.set(incidentId, messages);

    this.persist(incidentId);

    return privateMessage;
  }

  getPrivateMessages(
    incidentId: string,
    participantId: string,
    otherParticipantId: string,
  ): PrivateMessage[] {
    const incident = this.getById(incidentId);

    if (!incident) {
      throw new Error('Incident not found');
    }

    const validIds = incident.participants.map(
      (participant) => participant.id,
    );

    if (
      !validIds.includes(participantId) ||
      !validIds.includes(otherParticipantId) ||
      participantId === otherParticipantId
    ) {
      throw new Error('Invalid conversation participants');
    }

    return (this.privateMessages.get(incidentId) ?? []).filter(
      (item) =>
        (item.senderId === participantId &&
          item.recipientId === otherParticipantId) ||
        (item.senderId === otherParticipantId &&
          item.recipientId === participantId),
    );
  }

  list(): Incident[] {
    return [...this.incidents.values()];
  }
}
