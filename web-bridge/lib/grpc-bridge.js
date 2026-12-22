'use strict';

const path = require('path');
const EventEmitter = require('events');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { DemoTelemetrySimulator } = require('./demo-simulator');

function describeGrpcError(err) {
  if (!err) return 'Unknown gRPC error';
  switch (err.code) {
    case grpc.status.UNAUTHENTICATED:
      return 'Wrong or regenerated passphrase. Copy it from Options > Comms, FOIP, VR & Head Tracking.';
    case grpc.status.RESOURCE_EXHAUSTED:
      return 'Rate limited after wrong passphrases. Wait a moment and retry.';
    case grpc.status.UNAVAILABLE:
      return err.details || 'Cannot reach Star Citizen telemetry server.';
    case grpc.status.DEADLINE_EXCEEDED:
      return 'Timed out waiting for Star Citizen telemetry service.';
    default:
      return err.details || err.message || String(err.code || 'Connection error');
  }
}

function resolveSeatDetail(frame) {
  const aState = frame && frame.actor && frame.actor.state ? frame.actor.state : null;
  if (aState) {
    const cleanSeat = (aState.seat_name || '').trim();
    if (cleanSeat) return cleanSeat.toUpperCase();
    switch (aState.crew_role) {
      case 'ACTOR_CREW_ROLE_PILOT': return 'PILOT';
      case 'ACTOR_CREW_ROLE_GUNNER': return 'GUNNER';
      case 'ACTOR_CREW_ROLE_CREW': return 'CREW';
      default: break;
    }
  }
  const vState = frame && frame.vehicle && frame.vehicle.state ? frame.vehicle.state : null;
  if (vState) {
    switch (vState.type) {
      case 'VEHICLE_TYPE_SPACESHIP': return 'SHIP';
      case 'VEHICLE_TYPE_GROUND': return 'GROUND';
      case 'VEHICLE_TYPE_GRAVLEV': return 'GRAVLEV';
      case 'VEHICLE_TYPE_BOAT': return 'BOAT';
      default: break;
    }
  }
  return '';
}

/**
 * Shared Star Citizen gRPC Telemetry Repository for the PC Web Bridge.
 * Maintains a single gRPC stream (or local DemoTelemetrySimulator) and fans out
 * coalesced snapshots, connection status, actions, and action feedback to any number
 * of connected WebSocket clients (iPads, phones, tablets, desktop browsers).
 */
class TelemetryBridge extends EventEmitter {
  constructor(protoRoot) {
    super();
    const apiProtoPath = path.join(protoRoot, 'sc', 'game', 'telemetry', 'v1', 'api.proto');
    const packageDef = protoLoader.loadSync(apiProtoPath, {
      keepCase: true,
      longs: Number,
      enums: String,
      defaults: false,
      arrays: true,
      objects: false,
      oneofs: true,
      includeDirs: [protoRoot]
    });
    const grpcObj = grpc.loadPackageDefinition(packageDef);
    this.GameTelemetryService = grpcObj.sc.game.telemetry.v1.GameTelemetryService;

    this.status = { type: 'DISCONNECTED' };
    this.actionsState = { actions: [], loading: false, error: null };
    this.latestSnapshot = {
      frame: null,
      cachedContract: null,
      cachedContractRevision: -1,
      recentEvents: [],
      receivedFrameCount: 0,
      lastFrameArrivalMs: 0
    };

    this._activeClient = null;
    this._activeStream = null;
    this._reconnectTimer = null;
    this._demoTimer = null;
    this._demoSimulator = null;
    this._connectionToken = 0;
    this._currentConfig = null;

    this._cachedContract = null;
    this._cachedContractRevision = -1;
    this._eventLog = [];
    this._frameCounter = 0;
  }

  _setStatus(nextStatus) {
    this.status = nextStatus;
    this.emit('status', nextStatus);
  }

  _setActions(nextActions) {
    this.actionsState = nextActions;
    this.emit('actions', nextActions);
  }

  _buildMetadata(passphrase) {
    const md = new grpc.Metadata();
    const clean = (passphrase || '').trim();
    if (clean) {
      md.set('authorization', `Bearer ${clean}`);
    }
    return md;
  }

  connect(config) {
    this.disconnect();
    const host = (config.host || '127.0.0.1').trim();
    const port = Number(config.port) || 2942;
    const passphrase = (config.passphrase || '').trim();
    const endpoint = `${host}:${port}`;
    this._currentConfig = { host, port, passphrase, endpoint };

    const token = ++this._connectionToken;
    this._openStream(token, host, port, passphrase, endpoint, 1000);
  }

  _openStream(token, host, port, passphrase, endpoint, backoffMs) {
    if (token !== this._connectionToken) return;
    this._setStatus({ type: 'CONNECTING', endpoint });

    const client = new this.GameTelemetryService(
      endpoint,
      grpc.credentials.createInsecure(),
      {
        'grpc.keepalive_time_ms': 30000,
        'grpc.keepalive_timeout_ms': 10000,
        'grpc.keepalive_permit_without_calls': 0
      }
    );
    this._activeClient = client;

    const md = this._buildMetadata(passphrase);
    const stream = client.TelemetryStream({}, md);
    this._activeStream = stream;
    let signaledConnected = false;
    let finished = false;

    const scheduleRetry = (reason, waitMs) => {
      if (token !== this._connectionToken) return;
      const waitSec = Math.max(1, Math.round(waitMs / 1000));
      this._setStatus({ type: 'RECONNECTING', endpoint, reason, retrySeconds: waitSec });
      this._reconnectTimer = setTimeout(() => {
        this._openStream(token, host, port, passphrase, endpoint, Math.min(waitMs * 2, 10000));
      }, waitMs);
    };

    const cleanupClient = () => {
      try { client.close(); } catch (_) {}
      if (this._activeClient === client) this._activeClient = null;
      if (this._activeStream === stream) this._activeStream = null;
    };

    stream.on('data', (frame) => {
      if (token !== this._connectionToken) return;
      if (!signaledConnected) {
        signaledConnected = true;
        backoffMs = 1000;
        this._setStatus({ type: 'CONNECTED', endpoint });
        this._refreshActionsInternal(client, passphrase, token);
      }
      this._ingestFrame(frame);
    });

    stream.on('error', (err) => {
      if (finished || token !== this._connectionToken) return;
      finished = true;
      cleanupClient();
      if (err && err.code === grpc.status.CANCELLED) return;

      if (err && err.code === grpc.status.UNAUTHENTICATED) {
        this._setStatus({ type: 'AUTH_FAILED', message: describeGrpcError(err) });
        return;
      }
      if (err && err.code === grpc.status.RESOURCE_EXHAUSTED) {
        scheduleRetry(describeGrpcError(err), 3000);
        return;
      }
      scheduleRetry(describeGrpcError(err), backoffMs);
    });

    stream.on('end', () => {
      if (finished || token !== this._connectionToken) return;
      finished = true;
      cleanupClient();
      scheduleRetry('Stream ended', 2000);
    });
  }

  startDemo() {
    this.disconnect();
    const token = ++this._connectionToken;
    const sim = new DemoTelemetrySimulator();
    this._demoSimulator = sim;
    this._setStatus({ type: 'DEMO' });
    this._setActions({ actions: sim.listActions(), loading: false, error: null });

    this._ingestFrame(sim.nextFrame());
    this._demoTimer = setInterval(() => {
      if (token !== this._connectionToken || !this._demoSimulator) return;
      this._ingestFrame(this._demoSimulator.nextFrame());
    }, 50); // 20 Hz matching Star Citizen default
  }

  disconnect() {
    this._connectionToken++;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._demoTimer) {
      clearInterval(this._demoTimer);
      this._demoTimer = null;
    }
    if (this._activeStream) {
      try { this._activeStream.cancel(); } catch (_) {}
      this._activeStream = null;
    }
    if (this._activeClient) {
      try { this._activeClient.close(); } catch (_) {}
      this._activeClient = null;
    }
    this._demoSimulator = null;
    this._setStatus({ type: 'DISCONNECTED' });
    this._setActions({ actions: [], loading: false, error: null });
  }

  refreshActions() {
    if (this._demoSimulator) {
      this._setActions({ actions: this._demoSimulator.listActions(), loading: false, error: null });
      return;
    }
    if (!this._activeClient || !this._currentConfig) return;
    this._refreshActionsInternal(this._activeClient, this._currentConfig.passphrase, this._connectionToken);
  }

  _refreshActionsInternal(client, passphrase, token) {
    this._setActions({ ...this.actionsState, loading: true, error: null });
    const deadline = new Date(Date.now() + 5000);
    const md = this._buildMetadata(passphrase);
    client.ListTriggerableActions({}, md, { deadline }, (err, resp) => {
      if (token !== this._connectionToken) return;
      if (err) {
        this._setActions({ actions: [], loading: false, error: describeGrpcError(err) });
      } else {
        this._setActions({ actions: (resp && resp.actions) ? resp.actions : [], loading: false, error: null });
      }
    });
  }

  triggerAction(actionName, holdMs) {
    return new Promise((resolve) => {
      if (this._demoSimulator) {
        const res = this._demoSimulator.triggerAction(actionName, holdMs);
        this.emit('actionResult', res);
        resolve(res);
        return;
      }
      if (!this._activeClient || !this._currentConfig) {
        const res = {
          actionName,
          status: 'TRIGGER_GAME_ACTION_STATUS_FAILED',
          message: 'Not connected'
        };
        this.emit('actionResult', res);
        resolve(res);
        return;
      }

      const req = { action_name: actionName };
      if (holdMs && holdMs > 0) {
        req.hold_ms = Math.min(10000, Math.round(holdMs));
      }
      const deadline = new Date(Date.now() + 5000);
      const md = this._buildMetadata(this._currentConfig.passphrase);
      this._activeClient.TriggerGameAction(req, md, { deadline }, (err, resp) => {
        let res;
        if (err) {
          res = {
            actionName,
            status: 'TRIGGER_GAME_ACTION_STATUS_FAILED',
            message: describeGrpcError(err)
          };
        } else {
          res = {
            actionName,
            status: (resp && resp.status) || 'TRIGGER_GAME_ACTION_STATUS_UNSPECIFIED',
            message: (resp && resp.message) || ''
          };
        }
        this.emit('actionResult', res);
        resolve(res);
      });
    });
  }

  _ingestFrame(frame) {
    const now = Date.now();
    this._frameCounter++;

    // Preserve ActorContract.details per CIG SDK docs (sent once per revision)
    const tracked = frame && frame.actor && frame.actor.state && frame.actor.state.tracked_contract
      ? frame.actor.state.tracked_contract
      : null;
    if (tracked) {
      const rev = tracked.revision ?? 0;
      if (tracked.details) {
        this._cachedContract = tracked.details;
        this._cachedContractRevision = rev;
      } else if (rev !== this._cachedContractRevision) {
        this._cachedContract = null;
        this._cachedContractRevision = rev;
      }
    } else {
      this._cachedContract = null;
      this._cachedContractRevision = -1;
    }

    const seatDetail = resolveSeatDetail(frame);
    const events = frame && frame.events && Array.isArray(frame.events.events) ? frame.events.events : [];
    if (events.length > 0) {
      for (const ev of events) {
        if (this._eventLog.length >= 12) this._eventLog.shift();
        const detail = ev.type === 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT' ? seatDetail : '';
        this._eventLog.push({ timestampMs: now, type: ev.type, detail });
      }
    } else if (seatDetail) {
      const last = this._eventLog[this._eventLog.length - 1];
      if (last &&
          last.type === 'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT' &&
          !last.detail &&
          (now - last.timestampMs) <= 2000) {
        last.detail = seatDetail;
      }
    }

    this.latestSnapshot = {
      frame,
      cachedContract: this._cachedContract,
      cachedContractRevision: this._cachedContractRevision,
      recentEvents: this._eventLog.slice(),
      receivedFrameCount: this._frameCounter,
      lastFrameArrivalMs: now
    };

    this.emit('snapshot', this.latestSnapshot);
  }
}

module.exports = { TelemetryBridge, describeGrpcError, resolveSeatDetail };
