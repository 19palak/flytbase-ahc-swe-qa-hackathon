import { Router } from 'express';
import type { Request, Response } from 'express';
import type { IncidentService } from './incident.service.js';
import type { IncidentEvent } from './incident.types.js';

export function createIncidentRouter(
  service: IncidentService,
  onIncidentEvent?: (event: IncidentEvent) => void,
) {
  const router = Router();

  const sanitizeIncident = (
    incident: ReturnType<IncidentService['list']>[number],
  ) => {
    const {
      invitationToken,
      ownerId,
      ...safeIncident
    } = incident;

    return safeIncident;
  };

  // Create a new incident.
  router.post('/', (req: Request, res: Response) => {
    try {
      const { title, description, ownerName } = req.body ?? {};

      if (
        typeof title !== 'string' ||
        !title.trim() ||
        typeof ownerName !== 'string' ||
        !ownerName.trim()
      ) {
        return res.status(400).json({
          error: 'Title and owner name are required',
        });
      }

      const result = service.create({
        title,
        description,
        ownerName,
      });

      return res.status(201).json(result);
    } catch {
      return res.status(400).json({
        error: 'Unable to create incident',
      });
    }
  });

  // List incidents without exposing private credentials.
  router.get('/', (_req: Request, res: Response) => {
    const incidents = service.list().map(sanitizeIncident);

    return res.json({ incidents });
  });

  // Join an incident using an invitation token.
  router.post('/join', (req: Request, res: Response) => {
    try {
      const { invitationToken, name } = req.body ?? {};

      if (
        typeof invitationToken !== 'string' ||
        !invitationToken.trim() ||
        typeof name !== 'string' ||
        !name.trim()
      ) {
        return res.status(400).json({
          error: 'Invitation token and name are required',
        });
      }

      const result = service.join(invitationToken, name);

      return res.json({
        incident: sanitizeIncident(result.incident),
        participantToken: result.participantToken,
        participantId: result.participant.id,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to join incident';

      return res.status(400).json({ error: message });
    }
  });

  // Retrieve the activity timeline using participant credentials.
  router.get('/:id/events', (req: Request, res: Response) => {
    const incident = service.getById(req.params.id);

    if (!incident) {
      return res.status(404).json({
        error: 'Incident not found',
      });
    }

    const authorization = req.header('authorization');
    const participantToken = authorization?.startsWith('Bearer ')
      ? authorization.slice(7).trim()
      : '';

    if (!participantToken) {
      return res.status(401).json({
        error: 'Participant token is required',
      });
    }

    const participant = service.authenticateParticipant(
      incident.id,
      participantToken,
    );

    if (!participant) {
      return res.status(403).json({
        error: 'Invalid participant credentials',
      });
    }

    return res.json({
      incidentId: incident.id,
      events: service.getEvents(incident.id),
    });
  });

    // Add a shared map marker to an incident.
  router.post('/:id/markers', (req: Request, res: Response) => {
    const incident = service.getById(req.params.id);

    if (!incident) {
      return res.status(404).json({
        error: 'Incident not found',
      });
    }

    const authorization = req.header('authorization');
    const participantToken = authorization?.startsWith('Bearer ')
      ? authorization.slice(7).trim()
      : '';

    if (!participantToken) {
      return res.status(401).json({
        error: 'Participant token is required',
      });
    }

    const participant = service.authenticateParticipant(
      incident.id,
      participantToken,
    );

    if (!participant) {
      return res.status(403).json({
        error: 'Invalid participant credentials',
      });
    }

    const { latitude, longitude, label } = req.body ?? {};

    if (
      typeof latitude !== 'number' ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== 'number' ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        error: 'Valid latitude and longitude are required',
      });
    }

    if (
      label !== undefined &&
      (typeof label !== 'string' || label.trim().length > 100)
    ) {
      return res.status(400).json({
        error: 'Marker label must be a string of at most 100 characters',
      });
    }

    try {
            const event = service.addEvent(
        incident.id,
        'map-marker-added',
        participant,
        {
          latitude,
          longitude,
          label: typeof label === 'string' ? label.trim() : 'Incident marker',
        },
      );

      // Broadcast the saved marker to everyone in this incident.
      try {
        onIncidentEvent?.(event);
      } catch {
        // The marker is saved even if broadcasting fails.
      }

      return res.status(201).json({ event });
    } catch {
      return res.status(409).json({
        error: 'Unable to add map marker',
      });
    }
  });
  // Send a message to an incident.
  router.post('/:id/messages', (req: Request, res: Response) => {
    const incident = service.getById(req.params.id);

    if (!incident) {
      return res.status(404).json({
        error: 'Incident not found',
      });
    }

    const authorization = req.header('authorization');
    const participantToken = authorization?.startsWith('Bearer ')
      ? authorization.slice(7).trim()
      : '';

    if (!participantToken) {
      return res.status(401).json({
        error: 'Participant token is required',
      });
    }

    const participant = service.authenticateParticipant(
      incident.id,
      participantToken,
    );

    if (!participant) {
      return res.status(403).json({
        error: 'Invalid participant credentials',
      });
    }

    const { message } = req.body ?? {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        error: 'Message cannot be empty',
      });
    }

    if (message.trim().length > 2000) {
      return res.status(400).json({
        error: 'Message cannot exceed 2000 characters',
      });
    }

    try {
      const event = service.addEvent(
        incident.id,
        'message',
        participant,
        { message: message.trim() },
      );

      return res.status(201).json({ event });
    } catch {
      return res.status(409).json({
        error: 'Unable to send message',
      });
    }
  });

    // Add an observation to an incident.
  router.post('/:id/observations', (req: Request, res: Response) => {
    const incident = service.getById(req.params.id);

    if (!incident) {
      return res.status(404).json({
        error: 'Incident not found',
      });
    }

    const authorization = req.header('authorization');
    const participantToken = authorization?.startsWith('Bearer ')
      ? authorization.slice(7).trim()
      : '';

    if (!participantToken) {
      return res.status(401).json({
        error: 'Participant token is required',
      });
    }

    const participant = service.authenticateParticipant(
      incident.id,
      participantToken,
    );

    if (!participant) {
      return res.status(403).json({
        error: 'Invalid participant credentials',
      });
    }

    const { description, category } = req.body ?? {};

    if (
      typeof description !== 'string' ||
      !description.trim()
    ) {
      return res.status(400).json({
        error: 'Observation description cannot be empty',
      });
    }

    if (description.trim().length > 2000) {
      return res.status(400).json({
        error: 'Observation cannot exceed 2000 characters',
      });
    }

    if (
      typeof category !== 'string' ||
      !category.trim() ||
      category.trim().length > 50
    ) {
      return res.status(400).json({
        error: 'A valid observation category is required',
      });
    }

    try {
            const event = service.addEvent(
        incident.id,
        'observation',
        participant,
        {
          description: description.trim(),
          category: category.trim(),
        },
      );

      try {
        onIncidentEvent?.(event);
      } catch {
        // The observation is saved even if broadcasting fails.
      }

      return res.status(201).json({ event });
    } catch {
      return res.status(409).json({
        error: 'Unable to add observation',
      });
    }
  });

    // Get private messages exchanged with another participant.
  router.get(
    '/:id/private-messages/:otherParticipantId',
    (req: Request, res: Response) => {
      const incident = service.getById(req.params.id);

      if (!incident) {
        return res.status(404).json({
          error: 'Incident not found',
        });
      }

      const authorization = req.header('authorization');
      const participantToken = authorization?.startsWith('Bearer ')
        ? authorization.slice(7).trim()
        : '';

      if (!participantToken) {
        return res.status(401).json({
          error: 'Participant token is required',
        });
      }

      const participant = service.authenticateParticipant(
        incident.id,
        participantToken,
      );

      if (!participant) {
        return res.status(403).json({
          error: 'Invalid participant credentials',
        });
      }

      try {
        const messages = service.getPrivateMessages(
          incident.id,
          participant.id,
          req.params.otherParticipantId,
        );

        return res.json({ messages });
      } catch (err) {
        return res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to retrieve private messages',
        });
      }
    },
  );

  // Get one incident without exposing private credentials.
  router.get('/:id', (req: Request, res: Response) => {
    const incident = service.getById(req.params.id);

    if (!incident) {
      return res.status(404).json({
        error: 'Incident not found',
      });
    }

    return res.json({
      incident: sanitizeIncident(incident),
    });
  });

  // Close an incident using the secret owner token.
  router.post('/:id/close', (req: Request, res: Response) => {
    try {
      const { ownerToken } = req.body ?? {};

      if (typeof ownerToken !== 'string' || !ownerToken.trim()) {
        return res.status(400).json({
          error: 'Owner token is required',
        });
      }

      const incident = service.close(req.params.id, ownerToken);

      return res.json({
        incident: sanitizeIncident(incident),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to close incident';

      if (message === 'Incident not found') {
        return res.status(404).json({ error: message });
      }

      if (message === 'Only the incident owner can close it') {
        return res.status(403).json({ error: message });
      }

      if (message === 'Incident is already closed') {
        return res.status(409).json({ error: message });
      }

      return res.status(400).json({ error: message });
    }
  });

  return router;
}
