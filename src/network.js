import { Peer } from 'peerjs';

export class RoomNetwork {
  constructor() {
    this.peer = null;
    this.isHost = false;
    this.roomCode = '';
    this.myId = 'local';
    this.connections = new Map(); // peerId -> DataConnection (host only)
    this.hostConn = null; // client only
    this.onMessage = null;
    this.onPlayersChanged = null;
    this.onStatus = null;
    this.players = new Map(); // id -> { id, name, isHost }
  }

  _emitStatus(msg) {
    if (this.onStatus) this.onStatus(msg);
  }

  createRoom(name) {
    this.cleanup();
    this.isHost = true;
    this.roomCode = String(Math.floor(1000 + Math.random() * 9000));
    const peerId = `bgscamo-${this.roomCode}`;

    return new Promise((resolve, reject) => {
      this.peer = new Peer(peerId);
      this.peer.on('open', (id) => {
        this.myId = id;
        this.players.set(id, { id, name, isHost: true });
        this._emitStatus(`Room ${this.roomCode} ready!`);
        if (this.onPlayersChanged) this.onPlayersChanged(Array.from(this.players.values()));
        resolve(this.roomCode);
      });

      this.peer.on('connection', (conn) => {
        conn.on('open', () => {
          this.connections.set(conn.peer, conn);
        });
        conn.on('data', (data) => this._handleHostData(conn.peer, data));
        conn.on('close', () => {
          this.connections.delete(conn.peer);
          this.players.delete(conn.peer);
          this._broadcastLobby();
        });
      });

      this.peer.on('error', (err) => {
        this._emitStatus(`Network error: ${err.type || err.message}`);
        reject(err);
      });
    });
  }

  joinRoom(code, name) {
    this.cleanup();
    this.isHost = false;
    this.roomCode = code.trim();
    const hostPeerId = `bgscamo-${this.roomCode}`;

    return new Promise((resolve, reject) => {
      this.peer = new Peer();
      this.peer.on('open', (id) => {
        this.myId = id;
        const conn = this.peer.connect(hostPeerId, { reliable: true });
        this.hostConn = conn;
        conn.on('open', () => {
          conn.send({ type: 'join', name });
          this._emitStatus(`Connected to room ${this.roomCode}!`);
          resolve(this.roomCode);
        });
        conn.on('data', (data) => {
          if (data.type === 'lobby') {
            this.players.clear();
            data.players.forEach((p) => this.players.set(p.id, p));
            if (this.onPlayersChanged) this.onPlayersChanged(data.players, data.mapId);
          } else if (this.onMessage) {
            this.onMessage(hostPeerId, data);
          }
        });
        conn.on('close', () => {
          this._emitStatus('Disconnected from host.');
        });
        conn.on('error', (err) => reject(err));
      });
      this.peer.on('error', (err) => {
        this._emitStatus(`Could not join: ${err.type || err.message}`);
        reject(err);
      });
    });
  }

  _handleHostData(senderId, data) {
    if (data.type === 'join') {
      this.players.set(senderId, { id: senderId, name: data.name || 'Player', isHost: false });
      this._broadcastLobby();
      return;
    }
    if (this.onMessage) this.onMessage(senderId, data);
  }

  _broadcastLobby(mapId = 'living_room') {
    const list = Array.from(this.players.values());
    if (this.onPlayersChanged) this.onPlayersChanged(list, mapId);
    this.broadcast({ type: 'lobby', players: list, mapId });
  }

  broadcast(data, excludeId = null) {
    if (!this.isHost) return;
    for (const [id, conn] of this.connections.entries()) {
      if (id !== excludeId && conn.open) {
        conn.send(data);
      }
    }
  }

  sendToHost(data) {
    if (this.isHost) {
      if (this.onMessage) this.onMessage(this.myId, data);
      return;
    }
    if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(data);
    }
  }

  cleanup() {
    for (const conn of this.connections.values()) {
      try { conn.close(); } catch {}
    }
    this.connections.clear();
    if (this.hostConn) {
      try { this.hostConn.close(); } catch {}
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.players.clear();
  }
}
