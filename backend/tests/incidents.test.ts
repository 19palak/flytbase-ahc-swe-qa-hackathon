import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

describe('Incident API', () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    app = createApp({
      simSharedSecret: 'test-secret',
      simUrl: 'http://localhost:4100',
      corsOrigin: ['*'],
      orgId: 'test-org',
      videoApiUrl: 'http://localhost:9997',
      videoRtspInternal: 'rtsp://localhost:8554/test',
      videoWhepPublicUrl: 'http://localhost:8889/test',
      videoSampleFiles: [],
    });
  });

  it('creates an incident and returns an owner token', async () => {
    const response = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        description: 'Drone lost connection',
        ownerName: 'Commander',
      });

    expect(response.status).toBe(201);
    expect(response.body.incident.title).toBe('Drone Emergency');
    expect(response.body.incident.status).toBe('active');
    expect(response.body.incident.participants).toHaveLength(1);
    expect(response.body.ownerToken).toBeDefined();
    expect(response.body.ownerToken).toHaveLength(64);
  });

  it('rejects incident creation without a title', async () => {
    const response = await request(app.app)
      .post('/api/incidents')
      .send({ ownerName: 'Commander' });

    expect(response.status).toBe(400);
  });

  it('allows a participant to join an incident', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    const token = created.body.incident.invitationToken;

    const joined = await request(app.app)
      .post('/api/incidents/join')
      .send({
        invitationToken: token,
        name: 'Responder',
      });

    expect(joined.status).toBe(200);
    expect(joined.body.incident.participants).toHaveLength(2);
  });

  it('rejects joining with an invalid invitation token', async () => {
    const response = await request(app.app)
      .post('/api/incidents/join')
      .send({
        invitationToken: 'invalid-token',
        name: 'Responder',
      });

    expect(response.status).toBe(400);
  });

  it('allows the owner to close an incident using the owner token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    const { incident, ownerToken } = created.body;

    const closed = await request(app.app)
      .post(`/api/incidents/${incident.id}/close`)
      .send({ ownerToken });

    expect(closed.status).toBe(200);
    expect(closed.body.incident.status).toBe('closed');
  });

  it('rejects closing an incident with an invalid owner token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/close`)
      .send({ ownerToken: 'wrong-secret-token' });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe(
      'Only the incident owner can close it',
    );
  });

  it('rejects closing an incident without an owner token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/close`)
      .send({});

    expect(response.status).toBe(400);
  });

  it('allows the owner to close an incident using the owner token', async () => {
  const created = await request(app.app)
    .post('/api/incidents')
    .send({
      title: 'Drone Emergency',
      ownerName: 'Commander',
    });

  const { incident, ownerToken } = created.body;

  const closed = await request(app.app)
    .post(`/api/incidents/${incident.id}/close`)
    .send({ ownerToken });

  expect(closed.status).toBe(200);
  expect(closed.body.incident.status).toBe('closed');
  });

  it('rejects an invalid owner token', async () => {
  const created = await request(app.app)
    .post('/api/incidents')
    .send({
      title: 'Drone Emergency',
      ownerName: 'Commander',
    });

  const incident = created.body.incident;

  const response = await request(app.app)
    .post(`/api/incidents/${incident.id}/close`)
    .send({ ownerToken: 'wrong-token' });

  expect(response.status).toBe(403);
});

it('rejects closing without an owner token', async () => {
  const created = await request(app.app)
    .post('/api/incidents')
    .send({
      title: 'Drone Emergency',
      ownerName: 'Commander',
    });

  const incident = created.body.incident;

  const response = await request(app.app)
    .post(`/api/incidents/${incident.id}/close`)
    .send({});

  expect(response.status).toBe(400);
  });



  it('records incident creation in the activity timeline', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Timeline Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .get(`/api/incidents/${incident.id}/events`)
      .set('Authorization', `Bearer ${participantToken}`);

    expect(response.status).toBe(200);
    expect(response.body.events).toHaveLength(1);
    expect(response.body.events[0].type).toBe('incident-created');
    expect(response.body.events[0].actorName).toBe('Commander');
  });

  it('records participant joining in the activity timeline', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Timeline Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    await request(app.app)
      .post('/api/incidents/join')
      .send({
        invitationToken: incident.invitationToken,
        name: 'Responder',
      });

    const response = await request(app.app)
      .get(`/api/incidents/${incident.id}/events`)
      .set('Authorization', `Bearer ${participantToken}`);

    expect(response.status).toBe(200);
    expect(response.body.events).toHaveLength(2);
    expect(response.body.events[1].type).toBe('participant-joined');
    expect(response.body.events[1].actorName).toBe('Responder');
  });

  it('rejects timeline access without a participant token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Timeline Test',
        ownerName: 'Commander',
      });

    const response = await request(app.app)
      .get(`/api/incidents/${created.body.incident.id}/events`);

    expect(response.status).toBe(401);
  });

  it('rejects timeline access with an invalid participant token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Timeline Test',
        ownerName: 'Commander',
      });

    const response = await request(app.app)
      .get(`/api/incidents/${created.body.incident.id}/events`)
      .set('Authorization', 'Bearer invalid-token');

    expect(response.status).toBe(403);
  });

    it('allows a participant to send a message', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ message: 'Drone located near the landing zone.' });

    expect(response.status).toBe(201);
    expect(response.body.event.type).toBe('message');
    expect(response.body.event.actorName).toBe('Commander');
    expect(response.body.event.data.message).toBe(
      'Drone located near the landing zone.',
    );
  });

  it('rejects an empty message', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ message: '   ' });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Message cannot be empty');
  });

  it('rejects messaging with an invalid participant token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/messages`)
      .set('Authorization', 'Bearer invalid-token')
      .send({ message: 'Hello team' });

    expect(response.status).toBe(403);
  });

  it('rejects messages exceeding 2000 characters', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ message: 'a'.repeat(2001) });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(
      'Message cannot exceed 2000 characters',
    );
  });

  it('allows a participant to add a map marker', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Marker Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/markers`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({
        latitude: 18.5204,
        longitude: 73.8567,
        label: 'Emergency location',
      });

    expect(response.status).toBe(201);
    expect(response.body.event.type).toBe('map-marker-added');
    expect(response.body.event.data.latitude).toBe(18.5204);
    expect(response.body.event.data.longitude).toBe(73.8567);
    expect(response.body.event.data.label).toBe('Emergency location');
  });

  it('rejects adding a marker without participant credentials', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Marker Test',
        ownerName: 'Commander',
      });

    const response = await request(app.app)
      .post(`/api/incidents/${created.body.incident.id}/markers`)
      .send({
        latitude: 18.5204,
        longitude: 73.8567,
      });

    expect(response.status).toBe(401);
  });

  it('rejects invalid marker coordinates', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Marker Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    const response = await request(app.app)
      .post(`/api/incidents/${incident.id}/markers`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({
        latitude: 120,
        longitude: 73.8567,
      });

    expect(response.status).toBe(400);
  });

  it('records map markers in the incident timeline', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Marker Timeline Test',
        ownerName: 'Commander',
      });

    const { incident, participantToken } = created.body;

    await request(app.app)
      .post(`/api/incidents/${incident.id}/markers`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({
        latitude: 18.5204,
        longitude: 73.8567,
        label: 'Landing zone',
      });

    const response = await request(app.app)
      .get(`/api/incidents/${incident.id}/events`)
      .set('Authorization', `Bearer ${participantToken}`);

    expect(response.status).toBe(200);
    expect(response.body.events).toHaveLength(2);
    expect(response.body.events[1].type).toBe('map-marker-added');
  });

      it('persists incidents and group messages after database restart', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'incident-persistence-'));
    const dbPath = join(tempDir, 'incidents.sqlite');

    const options = {
      simSharedSecret: 'test-secret',
      simUrl: 'http://localhost:4100',
      corsOrigin: ['*'],
      orgId: 'test-org',
      videoApiUrl: 'http://localhost:9997',
      videoRtspInternal: 'rtsp://localhost:8554/test',
      videoWhepPublicUrl: 'http://localhost:8889/test',
      videoSampleFiles: [],
      incidentDbPath: dbPath,
    };

    let firstApp: ReturnType<typeof createApp> | undefined;
    let secondApp: ReturnType<typeof createApp> | undefined;

    try {
      // Start the first app.
      firstApp = createApp(options);

      // Create an incident.
      const created = await request(firstApp.app)
        .post('/api/incidents')
        .send({
          title: 'Persistence Regression Test',
          ownerName: 'Commander',
        });

      expect(created.status).toBe(201);

      const { incident, participantToken } = created.body;

      // Send a group chat message.
      const message = await request(firstApp.app)
        .post(`/api/incidents/${incident.id}/messages`)
        .set('Authorization', `Bearer ${participantToken}`)
        .send({
          message: 'Persistence test message',
        });

      expect(message.status).toBe(201);

      // Close the first database to simulate a restart.
      firstApp.incidentDatabase.close();
      firstApp = undefined;

      // Start a new app using the same database.
      secondApp = createApp(options);

      // Verify that the incident persisted.
      const incidentsResponse = await request(secondApp.app)
        .get('/api/incidents');

      expect(incidentsResponse.status).toBe(200);

      expect(incidentsResponse.body.incidents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: incident.id,
            title: 'Persistence Regression Test',
          }),
        ]),
      );

      // Verify that the group chat message persisted.
      const eventsResponse = await request(secondApp.app)
        .get(`/api/incidents/${incident.id}/events`)
        .set('Authorization', `Bearer ${participantToken}`);

      expect(eventsResponse.status).toBe(200);

      expect(JSON.stringify(eventsResponse.body.events)).toContain(
        'Persistence test message',
      );
    } finally {
      firstApp?.incidentDatabase.close();
      secondApp?.incidentDatabase.close();

      rmSync(tempDir, {
        recursive: true,
        force: true,
      });
    }
  });
});