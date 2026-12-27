import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { CLIENT_EVENTS, SIM_EVENTS } from '@cockpit/protocol';
import type { Command, CommandAck, PublishMessage } from '@cockpit/protocol';
import type { RetainedStore } from './retained.js';
import type { FaultController } from '../control/faults.js';
import type { IncidentService } from '../incidents/incident.service.js';

export interface SocketDeps {
  simSharedSecret: string;
  corsOrigin: string[];
  retained: RetainedStore;
  incidents: IncidentService;
  onCommand: (cmd: Command) => Promise<CommandAck>;
  onSimStatus: (connected: boolean) => void;
  /** Set after construction so the controller can kick sockets through the hub. */
  faults?: () => FaultController | undefined;
}

export interface SocketHub {
  io: Server;
  publish: (msg: PublishMessage) => void;
  kickClients: () => void;
  kickSimulator: () => void;
}

export function attachSocket(
  httpServer: HttpServer,
  deps: SocketDeps,
): SocketHub {
  const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
  const io = new Server(httpServer, { cors: { origin } });

  const faults = () => deps.faults?.();

  const publish = (msg: PublishMessage) => {
    const f = faults();

    if (f?.shouldDrop(msg.topic)) return;

    if (!msg.topic.endsWith('/alerts')) {
      deps.retained.set(msg.topic, msg.payload);
    }

    const emit = () => io.of('/').to(msg.topic).emit(msg.topic, msg.payload);
    const delay = f?.delayFor() ?? 0;

    if (delay > 0) setTimeout(emit, delay);
    else emit();
  };

  io.of('/').use((_socket, next) => {
    if (faults()?.socketRefused()) {
      return next(new Error('unavailable'));
    }

    next();
  });

  io.of('/').on('connection', (socket) => {
    // Authenticate participants using their individual participant tokens.
    socket.on(
      'incident:join',
      (data: { incidentId: string; participantToken: string }) => {
        if (
          typeof data?.incidentId !== 'string' ||
          !data.incidentId.trim() ||
          typeof data?.participantToken !== 'string' ||
          !data.participantToken.trim()
        ) {
          return socket.emit('incident:error', {
            message: 'Invalid incident credentials',
          });
        }

        const participant = deps.incidents.authenticateParticipant(
          data.incidentId,
          data.participantToken,
        );

        if (!participant) {
          return socket.emit('incident:error', {
            message: 'Invalid participant credentials or incident is closed',
          });
        }

        const incident = deps.incidents.getById(data.incidentId);

        if (!incident) {
          return socket.emit('incident:error', {
            message: 'Incident not found',
          });
        }

        const room = `incident:${incident.id}`;

        socket.join(room);
        socket.join(
          `incident:${incident.id}:participant:${participant.id}`,
        );

        // Keep track of the authenticated participant for leave notifications.
        socket.data.incidentId = incident.id;
        socket.data.incidentParticipant = participant;

        socket.to(room).emit('incident:participant-joined', {
          participant,
        });

        socket.emit('incident:joined', {
          incidentId: incident.id,
          participant,
          participants: incident.participants,
        });
      },
    );

        // Send a private message to one incident participant.
    socket.on(
      'incident:send-private-message',
      (data: { recipientId: string; message: string }) => {
        const incidentId = socket.data.incidentId;
        const participant = socket.data.incidentParticipant;

        if (!incidentId || !participant) {
          return socket.emit('incident:error', {
            message: 'Join an incident before sending private messages',
          });
        }

        if (
          typeof data?.recipientId !== 'string' ||
          !data.recipientId.trim() ||
          typeof data?.message !== 'string' ||
          !data.message.trim()
        ) {
          return socket.emit('incident:error', {
            message: 'Recipient and message are required',
          });
        }

        if (data.message.trim().length > 2000) {
          return socket.emit('incident:error', {
            message: 'Message cannot exceed 2000 characters',
          });
        }

        try {
          const privateMessage = deps.incidents.addPrivateMessage(
            incidentId,
            participant,
            data.recipientId,
            data.message,
          );

          const senderRoom =
            `incident:${incidentId}:participant:${participant.id}`;

          const recipientRoom =
            `incident:${incidentId}:participant:${data.recipientId}`;

          io.of('/')
            .to(senderRoom)
            .to(recipientRoom)
            .emit('incident:private-message', privateMessage);
        } catch (err) {
          socket.emit('incident:error', {
            message:
              err instanceof Error
                ? err.message
                : 'Unable to send private message',
          });
        }
      },
    );

        // Send and broadcast a message within an incident.
    socket.on(
      'incident:send-message',
      (data: { message: string }) => {
        const incidentId = socket.data.incidentId;
        const participant = socket.data.incidentParticipant;

        if (!incidentId || !participant) {
          return socket.emit('incident:error', {
            message: 'Join an incident before sending messages',
          });
        }

        if (
          typeof data?.message !== 'string' ||
          !data.message.trim()
        ) {
          return socket.emit('incident:error', {
            message: 'Message cannot be empty',
          });
        }

        if (data.message.trim().length > 2000) {
          return socket.emit('incident:error', {
            message: 'Message cannot exceed 2000 characters',
          });
        }

        try {
          const event = deps.incidents.addEvent(
            incidentId,
            'message',
            participant,
            { message: data.message.trim() },
          );

          io.of('/')
            .to(`incident:${incidentId}`)
            .emit('incident:new-message', event);
        } catch {
          socket.emit('incident:error', {
            message: 'Unable to send message',
          });
        }
      },
    );

    socket.on('incident:leave', (data: { incidentId: string }) => {
      if (
        typeof data?.incidentId !== 'string' ||
        socket.data.incidentId !== data.incidentId
      ) {
        return;
      }

      const room = `incident:${data.incidentId}`;
      const participant = socket.data.incidentParticipant;

      socket.leave(room);

      socket.to(room).emit('incident:participant-left', {
        participantId: participant?.id,
      });

      delete socket.data.incidentId;
      delete socket.data.incidentParticipant;
    });

    socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;

      socket.join(topic);

      const last = deps.retained.get(topic);

      if (last !== undefined) {
        socket.emit(topic, last);
      }
    });

    socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic === 'string') {
        socket.leave(topic);
      }
    });

    socket.on(
      CLIENT_EVENTS.COMMAND,
      async (cmd: Command, ack?: (a: CommandAck) => void) => {
        const reply = (a: CommandAck) => ack?.(a);

        if (
          !cmd ||
          typeof cmd.deviceId !== 'string' ||
          typeof cmd.type !== 'string'
        ) {
          return reply({ ok: false, error: 'invalid command' });
        }

        reply(await deps.onCommand(cmd));
      },
    );
  });

  const sim = io.of('/sim');

  sim.use((socket, next) => {
    if (socket.handshake.auth?.secret !== deps.simSharedSecret) {
      return next(new Error('unauthorized'));
    }

    if (faults()?.simRefused()) {
      return next(new Error('unavailable'));
    }

    next();
  });

  sim.on('connection', (socket) => {
    deps.onSimStatus(true);

    socket.on(SIM_EVENTS.PUBLISH, (msg: PublishMessage) => {
      if (msg && typeof msg.topic === 'string') {
        publish(msg);
      }
    });

    socket.on('disconnect', () => {
      deps.onSimStatus(sim.sockets.size > 0);
    });
  });

  return {
    io,
    publish,
    kickClients: () => io.of('/').disconnectSockets(true),
    kickSimulator: () => sim.disconnectSockets(true),
  };
}