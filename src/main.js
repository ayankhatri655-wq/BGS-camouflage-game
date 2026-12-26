import * as THREE from 'three';
import { ChameleonCharacter, POSES } from './character.js';
import { buildMap } from './maps.js';
import { RoomNetwork } from './network.js';
import { PaintStudio } from './paintStudio.js';
import { sfx } from './sfx.js';

const HIDE_DURATION = 45;
const SEEK_DURATION = 90;

class CamouflageGame {
  constructor() {
    this.net = new RoomNetwork();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f172a);
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 80);

    this.renderer = new THREE.WebGLRenderer({
      canvas: document.getElementById('game-canvas'),
      antialias: true
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;

    this._setupLights();

    this.paintStudio = new PaintStudio(() => {
      if (this.myChar && !this.isSolo) {
        this.net.sendToHost({
          type: 'texture',
          id: this.myId,
          dataUrl: this.myChar.exportTextureDataUrl()
        });
      }
    });

    this.selectedMap = 'living_room';
    this.isSolo = false;
    this.soloRole = 'hider';
    this.myId = 'local';
    this.myRole = 'hider';
    this.phase = 'lobby'; // lobby | hide | seek | over
    this.timer = 0;
    this.mapData = null;

    this.players = new Map(); // id -> { char, role, caught, x, y, z, ry, pose, isMoving, ai? }
    this.myChar = null;
    this.poseIndex = 0;
    this.isFrozen = false;
    this.tagCooldown = 0;

    // Camera & input state
    this.yaw = 0;
    this.pitch = 0.25;
    this.joy = { x: 0, y: 0 };
    this.keys = new Set();
    this.raycaster = new THREE.Raycaster();
    this.lastTime = performance.now();
    this.netSyncAccum = 0;
    this.lastTickSec = -1;

    this._bindUI();
    this._bindControls();
    this._bindNetwork();

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    requestAnimationFrame((t) => this._loop(t));
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.85);
    const dir = new THREE.DirectionalLight(0xfffbeb, 0.9);
    dir.position.set(8, 15, 6);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 40;
    const d = 14;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    this.scene.add(hemi, dir);
  }

  _bindUI() {
    const statusEl = document.getElementById('lobby-status');
    const nameInput = document.getElementById('player-name');

    document.querySelectorAll('.map-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.map-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedMap = btn.dataset.map;
      };
    });

    document.getElementById('btn-create-room').onclick = async () => {
      const name = nameInput.value.trim() || 'Host';
      statusEl.textContent = 'Creating online room...';
      try {
        const code = await this.net.createRoom(name);
        this.isSolo = false;
        this.myId = this.net.myId;
        this._showWaitingRoom(code, true);
      } catch (e) {
        statusEl.textContent = 'Failed to create room. Check internet.';
      }
    };

    document.getElementById('btn-join-room').onclick = async () => {
      const code = document.getElementById('room-code-input').value.trim();
      if (code.length < 4) {
        statusEl.textContent = 'Enter a 4-digit room code.';
        return;
      }
      const name = nameInput.value.trim() || 'Chameleon';
      statusEl.textContent = `Joining room ${code}...`;
      try {
        await this.net.joinRoom(code, name);
        this.isSolo = false;
        this.myId = this.net.myId;
        this._showWaitingRoom(code, false);
      } catch (e) {
        statusEl.textContent = 'Room not found or connection failed.';
      }
    };

    document.getElementById('btn-copy-code').onclick = () => {
      navigator.clipboard?.writeText(this.net.roomCode).catch(() => {});
      sfx.pop();
    };

    document.getElementById('btn-start-match').onclick = () => {
      if (!this.net.isHost) return;
      if (this.net.players.size < 2) {
        document.getElementById('waiting-hint').textContent = 'Need at least 2 players (or use Solo mode)!';
        return;
      }
      this._hostStartMatch();
    };

    document.getElementById('btn-leave-room').onclick = () => {
      this.net.cleanup();
      this._showScreen('lobby-screen');
    };

    document.getElementById('btn-solo-hider').onclick = () => this._startSolo('hider');
    document.getElementById('btn-solo-seeker').onclick = () => this._startSolo('seeker');

    // In-game action buttons
    document.getElementById('btn-open-paint').onclick = () => {
      if (this.myChar && this.myRole === 'hider' && !this.myChar.caught) {
        this.paintStudio.open(this.myChar);
      }
    };

    document.getElementById('btn-sample-color').onclick = () => this._sampleWorldColor();

    document.getElementById('btn-cycle-pose').onclick = () => {
      if (!this.myChar || this.myRole !== 'hider') return;
      this.poseIndex = (this.poseIndex + 1) % POSES.length;
      const pose = POSES[this.poseIndex];
      this.myChar.setPose(pose.id);
      document.getElementById('pose-name').textContent = pose.label;
      sfx.pose();
    };

    document.getElementById('btn-freeze').onclick = (e) => {
      this.isFrozen = !this.isFrozen;
      e.currentTarget.classList.toggle('active', this.isFrozen);
      sfx.pop();
    };

    document.getElementById('btn-tag').onclick = () => this._attemptTag();

    document.getElementById('btn-play-again').onclick = () => {
      if (this.isSolo) {
        this._startSolo(this.soloRole);
      } else if (this.net.isHost) {
        this._hostStartMatch();
      } else {
        this._showScreen('waiting-screen');
      }
    };

    document.getElementById('btn-back-lobby').onclick = () => {
      this.net.cleanup();
      this._clearMatch();
      this._showScreen('lobby-screen');
    };
  }

  _bindControls() {
    // Virtual Joystick
    const joyZone = document.getElementById('joystick-zone');
    const knob = document.getElementById('joystick-knob');
    let joyPointerId = null;
    const maxR = 38;

    const updateJoy = (clientX, clientY) => {
      const rect = joyZone.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      this.joy.x = dx / maxR;
      this.joy.y = dy / maxR;
    };

    joyZone.addEventListener('pointerdown', (e) => {
      joyPointerId = e.pointerId;
      joyZone.setPointerCapture(e.pointerId);
      updateJoy(e.clientX, e.clientY);
    });
    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId === joyPointerId) updateJoy(e.clientX, e.clientY);
    });
    const resetJoy = (e) => {
      if (e.pointerId !== joyPointerId) return;
      joyPointerId = null;
      this.joy.x = 0;
      this.joy.y = 0;
      knob.style.transform = 'translate(-50%, -50%)';
    };
    joyZone.addEventListener('pointerup', resetJoy);
    joyZone.addEventListener('pointercancel', resetJoy);

    // Touch Look Zone
    const lookZone = document.getElementById('look-zone');
    let lookPointerId = null;
    let lastLook = { x: 0, y: 0 };

    lookZone.addEventListener('pointerdown', (e) => {
      lookPointerId = e.pointerId;
      lookZone.setPointerCapture(e.pointerId);
      lastLook = { x: e.clientX, y: e.clientY };
    });
    lookZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookPointerId) return;
      const dx = e.clientX - lastLook.x;
      const dy = e.clientY - lastLook.y;
      lastLook = { x: e.clientX, y: e.clientY };
      this.yaw -= dx * 0.0055;
      this.pitch = Math.max(-0.5, Math.min(1.05, this.pitch + dy * 0.0045));
    });
    const endLook = (e) => {
      if (e.pointerId === lookPointerId) lookPointerId = null;
    };
    lookZone.addEventListener('pointerup', endLook);
    lookZone.addEventListener('pointercancel', endLook);

    // Keyboard fallback
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  _bindNetwork() {
    this.net.onStatus = (msg) => {
      document.getElementById('lobby-status').textContent = msg;
    };

    this.net.onPlayersChanged = (list, mapId) => {
      if (mapId) this.selectedMap = mapId;
      const container = document.getElementById('player-list');
      container.innerHTML = '';
      list.forEach((p) => {
        const div = document.createElement('div');
        div.className = 'player-item';
        div.innerHTML = `<span>${p.name}</span><span class="player-tag">${p.isHost ? 'HOST' : 'PLAYER'}</span>`;
        container.appendChild(div);
      });
      document.getElementById('waiting-map-label').textContent =
        `Map: ${this.selectedMap === 'art_studio' ? 'Toy & Art Studio' : 'Cozy Living Room'}`;
    };

    this.net.onMessage = (senderId, data) => {
      if (data.type === 'start') {
        this._beginMatch(data.mapId, data.roles, data.names);
      } else if (data.type === 'state') {
        this._applyHostState(data);
      } else if (data.type === 'input' && this.net.isHost) {
        const p = this.players.get(senderId);
        if (p && !p.caught) {
          p.x = data.x; p.y = data.y; p.z = data.z;
          p.ry = data.ry;
          p.isMoving = data.isMoving;
          if (p.pose !== data.pose) {
            p.pose = data.pose;
            p.char.setPose(data.pose);
          }
        }
      } else if (data.type === 'texture') {
        const p = this.players.get(data.id);
        if (p && data.id !== this.myId) {
          p.char.importTextureDataUrl(data.dataUrl);
        }
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'tag_attempt' && this.net.isHost) {
        this._handleTagOnHost(senderId, data.targetId);
      } else if (data.type === 'caught') {
        this._onPlayerCaught(data.targetId);
      } else if (data.type === 'game_over') {
        this._endMatch(data.winner, data.reason);
      }
    };
  }

  _showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    if (id) document.getElementById(id).classList.add('active');
  }

  _showWaitingRoom(code, isHost) {
    document.getElementById('display-room-code').textContent = code;
    document.getElementById('btn-start-match').style.display = isHost ? 'block' : 'none';
    document.getElementById('waiting-hint').textContent = isHost
      ? 'Share the 4-digit code with friends!'
      : 'Waiting for host to start...';
    this._showScreen('waiting-screen');
  }

  _hostStartMatch() {
    const ids = Array.from(this.net.players.keys());
    const seekerIdx = Math.floor(Math.random() * ids.length);
    const roles = {};
    const names = {};
    ids.forEach((id, i) => {
      roles[id] = i === seekerIdx ? 'seeker' : 'hider';
      names[id] = this.net.players.get(id).name;
    });
    const payload = { type: 'start', mapId: this.selectedMap, roles, names };
    this.net.broadcast(payload);
    this._beginMatch(this.selectedMap, roles, names);
  }

  _startSolo(humanRole) {
    this.isSolo = true;
    this.soloRole = humanRole;
    this.myId = 'human';
    const roles = { human: humanRole };
    const names = { human: document.getElementById('player-name').value.trim() || 'You' };

    if (humanRole === 'hider') {
      roles['ai-seeker'] = 'seeker';
      names['ai-seeker'] = 'Hunter Bot';
    } else {
      roles['ai-h1'] = 'hider'; names['ai-h1'] = 'Camo Bot 1';
      roles['ai-h2'] = 'hider'; names['ai-h2'] = 'Camo Bot 2';
      roles['ai-h3'] = 'hider'; names['ai-h3'] = 'Camo Bot 3';
    }
    this._beginMatch(this.selectedMap, roles, names);
  }

  _clearMatch() {
    if (this.mapData) {
      this.scene.remove(this.mapData.group);
      this.mapData = null;
    }
    for (const p of this.players.values()) {
      this.scene.remove(p.char.root);
    }
    this.players.clear();
    this.myChar = null;
    document.getElementById('hud').classList.add('hidden');
  }

  _beginMatch(mapId, roles, names) {
    this._clearMatch();
    this._showScreen(null);
    document.getElementById('hud').classList.remove('hidden');

    this.mapData = buildMap(this.scene, mapId);
    this.phase = 'hide';
    this.timer = HIDE_DURATION;
    this.isFrozen = false;
    this.poseIndex = 0;
    this.tagCooldown = 0;
    document.getElementById('btn-freeze').classList.remove('active');
    document.getElementById('pose-name').textContent = 'Stand';

    let hiderIdx = 0;
    for (const [id, role] of Object.entries(roles)) {
      const char = new ChameleonCharacter(id, names[id] || id);
      char.setSeeker(role === 'seeker');
      const spawn = role === 'seeker'
        ? this.mapData.seekerCage.clone()
        : this.mapData.hiderSpawns[hiderIdx++ % this.mapData.hiderSpawns.length].clone();
      char.root.position.copy(spawn);
      this.scene.add(char.root);

      const isAI = id.startsWith('ai-');
      const pObj = {
        id,
        char,
        role,
        caught: false,
        x: spawn.x,
        y: spawn.y,
        z: spawn.z,
        ry: 0,
        pose: 'stand',
        isMoving: false,
        ai: isAI ? this._createAIState(role, spawn) : null
      };
      this.players.set(id, pObj);

      if (id === this.myId) {
        this.myChar = char;
        this.myRole = role;
      }
    }

    // Configure HUD for role
    const rolePill = document.getElementById('hud-role');
    rolePill.textContent = this.myRole.toUpperCase();
    rolePill.className = `hud-pill role-pill ${this.myRole}`;

    document.getElementById('hider-controls').classList.toggle('hidden', this.myRole !== 'hider');
    document.getElementById('seeker-controls').classList.toggle('hidden', this.myRole !== 'seeker');

    this._showBanner(
      this.myRole === 'hider'
        ? 'Paint your body & hide before the Seeker escapes!'
        : 'Wait in the booth! Hiders are painting & hiding...'
    );
    sfx.phaseChange();
  }

  _createAIState(role, spawn) {
    const spots = [
      { x: -1.3, z: 4.5, color: '#2563eb', pattern: 'solid', pose: 'sit' },
      { x: 8.2, z: 7.2, color: '#16a34a', pattern: 'camo', pose: 'crouch' },
      { x: -9.0, z: 2.5, color: '#ef4444', pattern: 'stripes', pose: 'wall_flat' },
      { x: 0.5, z: 1.0, color: '#dc2626', pattern: 'stripes', pose: 'plank' },
      { x: 4.5, z: -11.2, color: '#a855f7', pattern: 'dots', pose: 'wall_flat' }
    ];
    const pick = spots[Math.floor(Math.random() * spots.length)];
    return {
      role,
      target: new THREE.Vector3(pick.x, 0, pick.z),
      paintColor: pick.color,
      paintPattern: pick.pattern,
      pose: pick.pose,
      painted: false,
      waypointIdx: 0,
      waypoints: [
        new THREE.Vector3(-4, 0, -4),
        new THREE.Vector3(0, 0, 2),
        new THREE.Vector3(6, 0, 5),
        new THREE.Vector3(7, 0, -4),
        new THREE.Vector3(-7, 0, 4),
        new THREE.Vector3(0, 0, 7)
      ]
    };
  }

  _sampleWorldColor() {
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);
    if (hits.length === 0) return;

    const hit = hits[0];
    const mat = hit.object.material;
    let hex = '#ffffff';

    if (mat.map && mat.map.userData.canvas && hit.uv) {
      const c = mat.map.userData.canvas;
      const ctx = c.getContext('2d');
      const u = ((hit.uv.x * mat.map.repeat.x) % 1 + 1) % 1;
      const v = ((hit.uv.y * mat.map.repeat.y) % 1 + 1) % 1;
      const px = Math.min(c.width - 1, Math.floor(u * c.width));
      const py = Math.min(c.height - 1, Math.floor((1 - v) * c.height));
      const data = ctx.getImageData(px, py, 1, 1).data;
      hex = '#' + [data[0], data[1], data[2]].map((n) => n.toString(16).padStart(2, '0')).join('');
    } else if (mat.color) {
      hex = '#' + mat.color.getHexString();
    }

    document.getElementById('sampled-swatch').style.background = hex;
    this.paintStudio.setSampledColor(hex);
    sfx.sample();
    this._showBanner(`Sampled color ${hex}!`);
  }

  _attemptTag() {
    if (this.phase !== 'seek' || this.myRole !== 'seeker' || this.tagCooldown > 0) return;

    const myP = this.players.get(this.myId);
    if (!myP) return;

    // Check raycast from camera center against alive hiders + props
    const hiderMeshes = [];
    for (const p of this.players.values()) {
      if (p.role === 'hider' && !p.caught) {
        hiderMeshes.push(...p.char.paintableMeshes);
      }
    }

    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hiderHits = this.raycaster.intersectObjects(hiderMeshes, false);
    const propHits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);

    const hDist = hiderHits.length > 0 ? hiderHits[0].distance : Infinity;
    const pDist = propHits.length > 0 ? propHits[0].distance : Infinity;

    if (hDist < 4.5 && hDist <= pDist) {
      const targetId = hiderHits[0].object.userData.playerId;
      if (this.isSolo || this.net.isHost) {
        this._handleTagOnHost(this.myId, targetId);
      } else {
        this.net.sendToHost({ type: 'tag_attempt', targetId });
      }
    } else {
      // Missed tag! Cooldown penalty
      sfx.tagMiss();
      this.tagCooldown = 2.0;
      this._showBanner('Missed! Cooldown 2s...');
    }
  }

  _handleTagOnHost(seekerId, targetId) {
    const target = this.players.get(targetId);
    if (!target || target.caught || target.role !== 'hider') return;

    this._onPlayerCaught(targetId);
    if (!this.isSolo) this.net.broadcast({ type: 'caught', targetId });

    const aliveHiders = Array.from(this.players.values()).filter((p) => p.role === 'hider' && !p.caught);
    if (aliveHiders.length === 0) {
      const reason = 'The Seeker found every chameleon!';
      if (!this.isSolo) this.net.broadcast({ type: 'game_over', winner: 'seeker', reason });
      this._endMatch('seeker', reason);
    }
  }

  _onPlayerCaught(targetId) {
    const target = this.players.get(targetId);
    if (!target) return;
    target.caught = true;
    target.char.root.visible = false;
    sfx.tagSuccess();
    this._showBanner(`${target.char.name} was caught!`);
  }

  _applyHostState(data) {
    if (this.phase !== data.phase) {
      this._onPhaseChanged(data.phase);
    }
    this.phase = data.phase;
    this.timer = data.timer;

    for (const [id, st] of Object.entries(data.players)) {
      if (id === this.myId) continue;
      const p = this.players.get(id);
      if (!p) continue;
      p.x = st.x; p.y = st.y; p.z = st.z;
      p.ry = st.ry;
      p.isMoving = st.isMoving;
      if (p.pose !== st.pose) {
        p.pose = st.pose;
        p.char.setPose(st.pose);
      }
      if (st.caught && !p.caught) this._onPlayerCaught(id);
    }
  }

  _onPhaseChanged(newPhase) {
    this.phase = newPhase;
    if (newPhase === 'seek') {
      sfx.phaseChange();
      if (this.mapData?.cageDoor) {
        this.mapData.cageDoor.visible = false;
        // Remove cage door collider
        this.mapData.colliders = this.mapData.colliders.filter((c) => c.minX > -11.5 && !(c.minX < -7.3 && c.minZ < -7.3));
      }
      // Teleport seeker out of cage if still inside
      for (const p of this.players.values()) {
        if (p.role === 'seeker' && p.x < -7.3 && p.z < -7.3) {
          p.x = this.mapData.seekerRelease.x;
          p.z = this.mapData.seekerRelease.z;
        }
      }
      this._showBanner('SEEK PHASE! The Hunter is loose!');
    }
  }

  _endMatch(winner, reason) {
    this.phase = 'over';
    this.paintStudio.close();
    const title = document.getElementById('gameover-title');
    title.textContent = winner === 'hiders' ? 'HIDERS WIN!' : 'SEEKER WINS!';
    document.getElementById('gameover-reason').textContent = reason;
    const iWon = (winner === 'hiders' && this.myRole === 'hider') || (winner === 'seeker' && this.myRole === 'seeker');
    if (iWon) sfx.win(); else sfx.lose();
    this._showScreen('gameover-modal');
  }

  _showBanner(text) {
    const el = document.getElementById('hud-banner');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => el.classList.add('hidden'), 3000);
  }

  _moveWithCollision(p, dx, dz) {
    const radius = 0.42;
    let nx = Math.max(-11.3, Math.min(11.3, p.x + dx));
    let nz = Math.max(-11.3, Math.min(11.3, p.z + dz));

    // Keep seeker inside cage during hide phase
    if (this.phase === 'hide' && p.role === 'seeker') {
      nx = Math.max(-11.2, Math.min(-7.8, nx));
      nz = Math.max(-11.2, Math.min(-8.0, nz));
      p.x = nx; p.z = nz;
      return;
    }

    for (const c of this.mapData.colliders) {
      if (nx + radius > c.minX && nx - radius < c.maxX && p.z + radius > c.minZ && p.z - radius < c.maxZ) {
        nx = p.x;
      }
      if (nx + radius > c.minX && nx - radius < c.maxX && nz + radius > c.minZ && nz - radius < c.maxZ) {
        nz = p.z;
      }
    }
    p.x = nx;
    p.z = nz;
  }

  _updateAI(dt) {
    for (const p of this.players.values()) {
      if (!p.ai || p.caught) continue;
      if (p.role === 'hider') {
        if (!p.ai.painted) {
          p.char.applyPattern(p.ai.paintPattern, p.ai.paintColor);
          p.ai.painted = true;
        }
        const dist = Math.hypot(p.ai.target.x - p.x, p.ai.target.z - p.z);
        if (dist > 0.35 && this.phase === 'hide') {
          const vx = ((p.ai.target.x - p.x) / dist) * 3.6 * dt;
          const vz = ((p.ai.target.z - p.z) / dist) * 3.6 * dt;
          this._moveWithCollision(p, vx, vz);
          p.ry = Math.atan2(vx, vz);
          p.isMoving = true;
        } else {
          p.isMoving = false;
          if (p.pose !== p.ai.pose) {
            p.pose = p.ai.pose;
            p.char.setPose(p.pose);
          }
        }
      } else if (p.role === 'seeker' && this.phase === 'seek') {
        const wp = p.ai.waypoints[p.ai.waypointIdx];
        const dist = Math.hypot(wp.x - p.x, wp.z - p.z);
        if (dist < 0.6) {
          p.ai.waypointIdx = (p.ai.waypointIdx + 1) % p.ai.waypoints.length;
        } else {
          const vx = ((wp.x - p.x) / dist) * 4.1 * dt;
          const vz = ((wp.z - p.z) / dist) * 4.1 * dt;
          this._moveWithCollision(p, vx, vz);
          p.ry = Math.atan2(vx, vz);
          p.isMoving = true;
        }
        // Check if AI seeker spots a hider close by
        for (const h of this.players.values()) {
          if (h.role === 'hider' && !h.caught) {
            const d = Math.hypot(h.x - p.x, h.z - p.z);
            const detectRange = h.isMoving ? 3.2 : 1.75;
            if (d < detectRange) {
              this._handleTagOnHost(p.id, h.id);
              break;
            }
          }
        }
      }
    }
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.phase === 'hide' || this.phase === 'seek') {
      // Host / Solo timer
      if (this.isSolo || this.net.isHost) {
        this.timer = Math.max(0, this.timer - dt);
        const sec = Math.ceil(this.timer);
        if (sec <= 5 && sec > 0 && sec !== this.lastTickSec) {
          this.lastTickSec = sec;
          sfx.tick();
        }
        if (this.timer <= 0) {
          if (this.phase === 'hide') {
            this.timer = SEEK_DURATION;
            this._onPhaseChanged('seek');
          } else {
            const reason = 'Time ran out! Hiders survived!';
            if (!this.isSolo) this.net.broadcast({ type: 'game_over', winner: 'hiders', reason });
            this._endMatch('hiders', reason);
          }
        }
        if (this.isSolo) this._updateAI(dt);
      }

      // Local player movement
      const myP = this.players.get(this.myId);
      if (myP && !myP.caught && !this.paintStudio.isOpen) {
        let mx = this.joy.x;
        let my = this.joy.y;
        if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
        if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

        const mag = Math.hypot(mx, my);
        if (mag > 0.08 && !this.isFrozen) {
          const speed = (this.myRole === 'seeker' ? 5.2 : 4.4) * dt;
          const nx = mx / Math.max(1, mag);
          const ny = my / Math.max(1, mag);
          const sin = Math.sin(this.yaw);
          const cos = Math.cos(this.yaw);
          const dx = (nx * cos + ny * sin) * speed;
          const dz = (-nx * sin + ny * cos) * speed;
          this._moveWithCollision(myP, dx, dz);
          myP.ry = Math.atan2(dx, dz);
          myP.isMoving = true;
        } else {
          myP.isMoving = false;
        }
        myP.pose = myP.char.pose;

        // Update Camera
        if (this.myRole === 'seeker') {
          const eyeY = 1.6;
          this.camera.position.set(myP.x, eyeY, myP.z);
          this.camera.lookAt(
            myP.x - Math.sin(this.yaw) * 4,
            eyeY - Math.sin(this.pitch) * 3,
            myP.z - Math.cos(this.yaw) * 4
          );
          myP.char.root.visible = false; // 1st person for seeker
        } else {
          const camDist = 3.6;
          const cx = myP.x + Math.sin(this.yaw) * Math.cos(this.pitch) * camDist;
          const cy = Math.max(0.4, 1.3 + Math.sin(this.pitch) * camDist);
          const cz = myP.z + Math.cos(this.yaw) * Math.cos(this.pitch) * camDist;
          this.camera.position.set(cx, cy, cz);
          this.camera.lookAt(myP.x, 1.0, myP.z);
        }
      }

      // Sync characters
      for (const p of this.players.values()) {
        p.char.root.position.lerp(new THREE.Vector3(p.x, p.y, p.z), 0.35);
        p.char.root.rotation.y = p.ry;
        p.char.update(dt, p.isMoving);
      }

      // Tag cooldown
      if (this.tagCooldown > 0) {
        this.tagCooldown = Math.max(0, this.tagCooldown - dt);
        const tagBtn = document.getElementById('btn-tag');
        tagBtn.disabled = this.tagCooldown > 0;
        tagBtn.textContent = this.tagCooldown > 0 ? `${this.tagCooldown.toFixed(1)}s` : 'TAG!';
      }

      // HUD updates
      document.getElementById('hud-phase').textContent = this.phase === 'hide' ? 'PAINT & HIDE' : 'SEEKING';
      const mins = Math.floor(this.timer / 60);
      const secs = Math.floor(this.timer % 60);
      document.getElementById('hud-timer').textContent =
        `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      const aliveHiders = Array.from(this.players.values()).filter((p) => p.role === 'hider' && !p.caught).length;
      document.getElementById('hud-alive').textContent = `Hiders: ${aliveHiders}`;

      // Network state broadcast (~20Hz)
      if (!this.isSolo) {
        this.netSyncAccum += dt;
        if (this.netSyncAccum >= 0.05) {
          this.netSyncAccum = 0;
          if (this.net.isHost) {
            const snap = {};
            for (const [id, p] of this.players.entries()) {
              snap[id] = { x: p.x, y: p.y, z: p.z, ry: p.ry, pose: p.pose, caught: p.caught, isMoving: p.isMoving };
            }
            this.net.broadcast({ type: 'state', phase: this.phase, timer: this.timer, players: snap });
          } else if (myP) {
            this.net.sendToHost({
              type: 'input',
              x: myP.x, y: myP.y, z: myP.z,
              ry: myP.ry,
              pose: myP.pose,
              isMoving: myP.isMoving
            });
          }
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new CamouflageGame();
});
