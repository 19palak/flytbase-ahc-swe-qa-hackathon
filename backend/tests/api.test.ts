import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { DEVICES_TOPIC, topic } from '@cockpit/protocol';

const SIM_SECRET = 'sim-secret';
let app: ReturnType<typeof createApp>;
let baseUrl = '';

beforeAll(async () => {
  app = createApp({
    simSharedSecret: SIM_SECRET,
    simUrl: 'http://127.0.0.1:1',
    corsOrigin: ['*'],
    orgId: 'flytbase',
    videoApiUrl: 'http://127.0.0.1:1',
    videoRtspInternal: 'rtsp://localhost:8554',
    videoWhepPublicUrl: 'http://localhost:8889',
    videoSampleFiles: ['/samples/sample-1.mp4', '/samples/sample-2.mp4'],
  });
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  const addr = app.httpServer.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterAll(() => {
  app.io.close();
  app.httpServer.close();
});

function connect(auth: Record<string, unknown>, ns = '/'): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioc(`${baseUrl}${ns}`, { auth, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

describe('http', () => {
  it('serves health without auth and the dashboard page', async () => {
    const h = await request(app.app).get('/api/health');
    expect(h.status).toBe(200);
    expect(h.body.simulator).toBe('disconnected');
    const d = await request(app.app).get('/dashboard');
    expect(d.status).toBe(200);
    expect(d.text).toContain('Cockpit Control Panel');
  });

  it('validates control bodies and reports 502 when the simulator is unreachable', async () => {
    expect((await request(app.app).post('/api/control/sim').send({ action: 'bogus' })).status).toBe(400);
    expect((await request(app.app).post('/api/control/command').send({ deviceId: 'drone-1', type: 'fly' })).status).toBe(400);
    expect((await request(app.app).post('/api/control/command').send({ deviceId: 'drone-1', type: 'takeoff' })).status).toBe(502);
  });
});

describe('socket', () => {
  it('refuses a simulator without the shared secret', async () => {
    await expect(connect({ secret: 'wrong' }, '/sim')).rejects.toThrow('unauthorized');
  });

  it('accepts clients without auth, fans out publishes and replays retained values', async () => {
    const sim = await connect({ secret: SIM_SECRET }, '/sim');
    const client = await connect({ 'org-id': 'flytbase' });
    const t = topic('flytbase', 'drone-1', 'battery');

    const first = new Promise<unknown>((r) => client.once(t, r));
    client.emit('Subscribe', { topic: t });
    sim.emit('publish', { topic: t, payload: { percent: 77 } });
    expect(await first).toEqual({ percent: 77 });

    sim.emit('publish', { topic: DEVICES_TOPIC, payload: [{ id: 'drone-1', type: 'drone', name: 'Drone 1' }] });
    await new Promise((r) => setTimeout(r, 50));

    const late = await connect({});
    const replayedBattery = new Promise<unknown>((r) => late.once(t, r));
    const replayedDevices = new Promise<unknown>((r) => late.once(DEVICES_TOPIC, r));
    late.emit('Subscribe', { topic: t });
    late.emit('Subscribe', { topic: DEVICES_TOPIC });
    expect(await replayedBattery).toEqual({ percent: 77 });
    expect(await replayedDevices).toEqual([{ id: 'drone-1', type: 'drone', name: 'Drone 1' }]);

    const ack = await new Promise<{ ok: boolean; error?: string }>((r) => late.emit('command', { deviceId: 'drone-1' }, r));
    expect(ack.ok).toBe(false);

    sim.close();
    client.close();
    late.close();
  });
});


describe('incident socket', () => {
  it('allows a joined participant to enter an incident room', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    expect(created.status).toBe(201);

    const incident = created.body.incident;
    const participantToken = created.body.participantToken;

    expect(participantToken).toBeDefined();

    const client = await connect({});

    const joined = new Promise<unknown>((resolve) => {
      client.once('incident:joined', resolve);
    });

    client.emit('incident:join', {
      incidentId: incident.id,
      participantToken,
    });

    const result = await joined as {
      incidentId: string;
      participant: { name: string };
      participants: Array<{ name: string }>;
    };

    expect(result.incidentId).toBe(incident.id);
    expect(result.participant.name).toBe('Commander');
    expect(result.participants).toHaveLength(1);
    expect(result.participants[0].name).toBe('Commander');

    client.close();
  });

  it('rejects an invalid participant token', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Drone Emergency',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;
    const client = await connect({});

    const error = new Promise<{ message: string }>((resolve) => {
      client.once('incident:error', resolve);
    });

    client.emit('incident:join', {
      incidentId: incident.id,
      participantToken: 'invalid-token',
    });

    const result = await error;

    expect(result.message).toBe(
      'Invalid participant credentials or incident is closed',
    );

    client.close();
  });

  it('rejects joining a nonexistent incident', async () => {
    const client = await connect({});

    const error = new Promise<{ message: string }>((resolve) => {
      client.once('incident:error', resolve);
    });

    client.emit('incident:join', {
      incidentId: 'nonexistent-incident',
      participantToken: 'invalid-token',
    });

    const result = await error;

    expect(result.message).toBe(
      'Invalid participant credentials or incident is closed',
    );

    client.close();
  });

    it('broadcasts a message to all participants in an incident', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;
    const ownerToken = created.body.participantToken;

    const joined = await request(app.app)
      .post('/api/incidents/join')
      .send({
        invitationToken: incident.invitationToken,
        name: 'Responder',
      });

    const responderToken = joined.body.participantToken;

    const commander = await connect({});
    const responder = await connect({});

    const commanderJoined = new Promise((resolve) =>
      commander.once('incident:joined', resolve),
    );
    commander.emit('incident:join', {
      incidentId: incident.id,
      participantToken: ownerToken,
    });
    await commanderJoined;

    const responderJoined = new Promise((resolve) =>
      responder.once('incident:joined', resolve),
    );
    responder.emit('incident:join', {
      incidentId: incident.id,
      participantToken: responderToken,
    });
    await responderJoined;

    const commanderMessage = new Promise<any>((resolve) =>
      commander.once('incident:new-message', resolve),
    );

    const responderMessage = new Promise<any>((resolve) =>
      responder.once('incident:new-message', resolve),
    );

    commander.emit('incident:send-message', {
      message: 'Drone located near landing zone',
    });

    const [message1, message2] = await Promise.all([
      commanderMessage,
      responderMessage,
    ]);

    expect(message1.data.message).toBe(
      'Drone located near landing zone',
    );
    expect(message2.id).toBe(message1.id);
    expect(message2.actorName).toBe('Commander');

    commander.close();
    responder.close();
  });

  it('rejects messages from sockets that have not joined an incident', async () => {
    const client = await connect({});

    const error = new Promise<{ message: string }>((resolve) => {
      client.once('incident:error', resolve);
    });

    client.emit('incident:send-message', {
      message: 'Unauthorized message',
    });

    const result = await error;

    expect(result.message).toBe(
      'Join an incident before sending messages',
    );

    client.close();
  });

  it('rejects empty socket messages', async () => {
    const created = await request(app.app)
      .post('/api/incidents')
      .send({
        title: 'Messaging Test',
        ownerName: 'Commander',
      });

    const incident = created.body.incident;
    const client = await connect({});

    const joined = new Promise((resolve) =>
      client.once('incident:joined', resolve),
    );

    client.emit('incident:join', {
      incidentId: incident.id,
      participantToken: created.body.participantToken,
    });

    await joined;

    const error = new Promise<{ message: string }>((resolve) => {
      client.once('incident:error', resolve);
    });

    client.emit('incident:send-message', {
      message: '   ',
    });

    const result = await error;

    expect(result.message).toBe('Message cannot be empty');

    client.close();
  });
});