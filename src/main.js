import * as THREE from 'three';
import { ChameleonCharacter, POSES } from './character.js';
import { buildMap } from './maps.js';
import { RoomNetwork } from './network.js';
import { PaintStudio } from './paintStudio.js';
import { sfx } from './sfx.js';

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

    this.paintStudio = new PaintStudio({
      onStroke: (u, v, color, radius) => {
        if (!this.isSolo) this.net.sendToHost({ type: 'stroke', id: this.myId, u, v, color, radius });
      },
      onPattern: (pattern, color) => {
        if (!this.isSolo) this.net.sendToHost({ type: 'pattern', id: this.myId, pattern, color });
      },
      onMaterial: (metalness, roughness) => {
        if (!this.isSolo) this.net.sendToHost({ type: 'mat', id: this.myId, metalness, roughness });
      },
      onClose: () => {
        if (this.myChar && !this.isSolo) {
          this.net.sendToHost({ type: 'texture', id: this.myId, dataUrl: this.myChar.exportTextureDataUrl() });
        }
      }
    });

    this.selectedMap = 'living_room';
    this.selectedMode = 'classic';
    this.prepDuration = 45;
    this.huntDuration = 90;
    this.forcedTauntInterval = 0;

    this.isSolo = false;
    this.soloRole = 'hider';
    this.myId = 'local';
    this.myRole = 'hider';
    this.phase = 'lobby'; // lobby | paint_prep | showcase | hide | seek | over
    this.doubleHalf = 1;
    this.timer = 0;
    this.tauntTimer = 0;
    this.mapData = null;

    this.players = new Map();
    this.myChar = null;
    this.poseIndex = 0;
    this.isFrozen = false;
    this.isStuck = false;
    this.stickNormal = new THREE.Vector3(0, 1, 0);
    this.tagCooldown = 0;
    this.xrayOn = false;
    this.namesVisible = true;
    this.isSpectating = false;
    this.specPos = new THREE.Vector3(0, 3.5, 6);
    this.specFlyY = 0;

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

    document.querySelectorAll('.mode-select-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.mode-select-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedMode = btn.dataset.mode;
      };
    });

    document.getElementById('rule-prep').onchange = (e) => { this.prepDuration = Number(e.target.value); };
    document.getElementById('rule-hunt').onchange = (e) => { this.huntDuration = Number(e.target.value); };
    document.getElementById('rule-taunt').onchange = (e) => { this.forcedTauntInterval = Number(e.target.value); };

    document.getElementById('btn-create-room').onclick = async () => {
      const name = nameInput.value.trim() || 'Host';
      statusEl.textContent = 'Creating online room...';
      try {
        const code = await this.net.createRoom(name);
        this.isSolo = false;
        this.myId = this.net.myId;
        this._showWaitingRoom(code, true);
      } catch {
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
      } catch {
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

    // Hider controls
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
    document.getElementById('btn-stick').onclick = () => this._toggleStickSurface();
    document.getElementById('btn-nudge-up').onclick = () => this._nudgeStuck(0.22);
    document.getElementById('btn-nudge-down').onclick = () => this._nudgeStuck(-0.22);
    document.getElementById('btn-whistle').onclick = () => this._triggerWhistle(this.myId, true);
    document.getElementById('btn-freeze').onclick = (e) => {
      this.isFrozen = !this.isFrozen;
      e.currentTarget.classList.toggle('active', this.isFrozen);
      sfx.pop();
    };

    // Seeker controls
    document.getElementById('btn-tag').onclick = () => this._attemptTag();
    document.getElementById('btn-xray').onclick = (e) => {
      this.xrayOn = !this.xrayOn;
      e.currentTarget.classList.toggle('active', this.xrayOn);
      this._refreshSeekerUtilities();
      sfx.pop();
    };
    document.getElementById('btn-names').onclick = (e) => {
      this.namesVisible = !this.namesVisible;
      e.currentTarget.classList.toggle('active', this.namesVisible);
      this._refreshSeekerUtilities();
      sfx.pop();
    };

    // Spectator fly controls
    document.getElementById('btn-spec-up').onpointerdown = () => { this.specFlyY = 1; };
    document.getElementById('btn-spec-up').onpointerup = () => { this.specFlyY = 0; };
    document.getElementById('btn-spec-down').onpointerdown = () => { this.specFlyY = -1; };
    document.getElementById('btn-spec-down').onpointerup = () => { this.specFlyY = 0; };

    document.getElementById('btn-play-again').onclick = () => {
      if (this.isSolo) this._startSolo(this.soloRole);
      else if (this.net.isHost) this._hostStartMatch();
      else this._showScreen('waiting-screen');
    };

    document.getElementById('btn-back-lobby').onclick = () => {
      this.net.cleanup();
      this._clearMatch();
      this._showScreen('lobby-screen');
    };
  }

  _bindControls() {
    const joyZone = document.getElementById('joystick-zone');
    const knob = document.getElementById('joystick-knob');
    let joyPointerId = null;
    const maxR = 36;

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
      this.pitch = Math.max(-0.55, Math.min(1.05, this.pitch + dy * 0.0045));
    });
    const endLook = (e) => { if (e.pointerId === lookPointerId) lookPointerId = null; };
    lookZone.addEventListener('pointerup', endLook);
    lookZone.addEventListener('pointercancel', endLook);

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (this.isStuck && e.code === 'Space') this._nudgeStuck(0.22);
      if (this.isStuck && (e.code === 'ControlLeft' || e.code === 'KeyC')) this._nudgeStuck(-0.22);
    });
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
        `Map: ${this.selectedMap} • Mode: ${this.selectedMode}`;
    };

    this.net.onMessage = (senderId, data) => {
      if (data.type === 'start') {
        this.selectedMode = data.mode;
        this.prepDuration = data.prep;
        this.huntDuration = data.hunt;
        this.forcedTauntInterval = data.taunt;
        this._beginMatch(data.mapId, data.roles, data.names);
      } else if (data.type === 'state') {
        this._applyHostState(data);
      } else if (data.type === 'input' && this.net.isHost) {
        const p = this.players.get(senderId);
        if (p && !p.caught) {
          p.x = data.x; p.y = data.y; p.z = data.z;
          p.ry = data.ry;
          p.isMoving = data.isMoving;
          p.stickNormal = data.stickNormal;
          if (p.pose !== data.pose) {
            p.pose = data.pose;
            p.char.setPose(data.pose);
          }
        }
      } else if (data.type === 'stroke') {
        const p = this.players.get(data.id);
        if (p && data.id !== this.myId) p.char.paintAtUV({ x: data.u, y: data.v }, data.color, data.radius);
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'pattern') {
        const p = this.players.get(data.id);
        if (p && data.id !== this.myId) p.char.applyPattern(data.pattern, data.color);
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'mat') {
        const p = this.players.get(data.id);
        if (p && data.id !== this.myId) p.char.setMaterialProps(data.metalness, data.roughness);
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'texture') {
        const p = this.players.get(data.id);
        if (p && data.id !== this.myId) p.char.importTextureDataUrl(data.dataUrl);
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'whistle') {
        this._triggerWhistle(data.id, false);
        if (this.net.isHost) this.net.broadcast(data, senderId);
      } else if (data.type === 'tag_attempt' && this.net.isHost) {
        this._handleTagOnHost(senderId, data.targetId);
      } else if (data.type === 'caught') {
        this._onPlayerCaught(data.targetId, data.infect);
      } else if (data.type === 'game_over') {
        this._endMatch(data.winner, data.reason, data.analytics);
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
    const payload = {
      type: 'start',
      mapId: this.selectedMap,
      mode: this.selectedMode,
      prep: this.prepDuration,
      hunt: this.huntDuration,
      taunt: this.forcedTauntInterval,
      roles,
      names
    };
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
    for (const p of this.players.values()) this.scene.remove(p.char.root);
    this.players.clear();
    this.myChar = null;
    document.getElementById('hud').classList.add('hidden');
  }

  _beginMatch(mapId, roles, names) {
    this._clearMatch();
    this._showScreen(null);
    document.getElementById('hud').classList.remove('hidden');

    this.mapData = buildMap(this.scene, mapId);
    this.doubleHalf = 1;
    this.isFrozen = false;
    this.isStuck = false;
    this.stickNormal.set(0, 1, 0);
    this.isSpectating = false;
    this.xrayOn = false;
    this.namesVisible = true;
    this.poseIndex = 0;
    this.tagCooldown = 0;
    this.tauntTimer = this.forcedTauntInterval || 0;

    if (this.selectedMode === 'reverse_chicken') {
      this.phase = 'paint_prep';
      this.timer = 25;
    } else {
      this.phase = 'hide';
      this.timer = this.prepDuration;
    }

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
      this.players.set(id, {
        id,
        char,
        role,
        caught: false,
        score: 0,
        whistleMultTimer: 0,
        missedWalkbys: 0,
        wasNearSeeker: false,
        x: spawn.x,
        y: spawn.y,
        z: spawn.z,
        ry: 0,
        pose: 'stand',
        isMoving: false,
        stickNormal: [0, 1, 0],
        ai: isAI ? this._createAIState(role) : null
      });

      if (id === this.myId) {
        this.myChar = char;
        this.myRole = role;
      }
    }

    this._refreshRoleHUD();
    this._showBanner(
      this.selectedMode === 'reverse_chicken'
        ? 'Reverse Chicken: Paint yourself first! Showcase is next!'
        : this.myRole === 'hider'
          ? 'Paint your body, stick to walls & hide!'
          : 'Wait in the booth while Hiders paint & hide...'
    );
    sfx.phaseChange();
  }

  _refreshRoleHUD() {
    const rolePill = document.getElementById('hud-role');
    if (this.isSpectating) {
      rolePill.textContent = 'SPECTATOR';
      rolePill.className = 'hud-pill role-pill spectator';
    } else {
      rolePill.textContent = this.myRole.toUpperCase();
      rolePill.className = `hud-pill role-pill ${this.myRole}`;
    }

    document.getElementById('hider-controls').classList.toggle('hidden', this.myRole !== 'hider' || this.isSpectating);
    document.getElementById('seeker-controls').classList.toggle('hidden', this.myRole !== 'seeker' || this.isSpectating);
    document.getElementById('spectator-controls').classList.toggle('hidden', !this.isSpectating);
    document.getElementById('nudge-controls').classList.toggle('hidden', !this.isStuck || this.isSpectating);
    this._refreshSeekerUtilities();
  }

  _refreshSeekerUtilities() {
    for (const p of this.players.values()) {
      p.char.setNameplateVisible(this.namesVisible && p.id !== this.myId);
      p.char.setOutlineVisible(this.myRole === 'seeker' && this.xrayOn && p.role === 'hider' && !p.caught);
    }
  }

  _createAIState(role) {
    const spots = [
      { x: -1.3, z: 4.5, color: '#2563eb', pattern: 'solid', pose: 'sit' },
      { x: 8.2, z: 7.2, color: '#16a34a', pattern: 'camo', pose: 'crouch' },
      { x: -9.0, z: 2.5, color: '#ef4444', pattern: 'stripes', pose: 'wall_flat' },
      { x: 0.5, z: 1.0, color: '#dc2626', pattern: 'stripes', pose: 'plank' },
      { x: 4.5, z: -11.2, color: '#e6d27a', pattern: 'stripes', pose: 'wall_flat' }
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
    this._showBanner(`Spoid sampled ${hex}!`);
  }

  _toggleStickSurface() {
    const myP = this.players.get(this.myId);
    if (!myP || this.myRole !== 'hider' || myP.caught) return;

    if (this.isStuck) {
      this.isStuck = false;
      this.stickNormal.set(0, 1, 0);
      myP.stickNormal = [0, 1, 0];
      myP.y = 0;
      document.getElementById('btn-stick').classList.remove('active');
      document.getElementById('nudge-controls').classList.add('hidden');
      sfx.stick();
      return;
    }

    // Raycast from camera forward to find wall or ceiling
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);
    if (hits.length > 0 && hits[0].distance < 5.5 && hits[0].face) {
      const hit = hits[0];
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      // Only stick to walls or ceiling (normal.y <= 0.25)
      if (n.y <= 0.25) {
        this.isStuck = true;
        this.stickNormal.copy(n);
        myP.stickNormal = [n.x, n.y, n.z];
        myP.x = hit.point.x + n.x * 0.35;
        myP.y = Math.max(0.4, Math.min(this.mapData.wallHeight - 0.4, hit.point.y + n.y * 0.35));
        myP.z = hit.point.z + n.z * 0.35;
        document.getElementById('btn-stick').classList.add('active');
        document.getElementById('nudge-controls').classList.remove('hidden');
        sfx.stick();
        this._showBanner('Stuck to surface! Use Slide ▲▼ to align.');
        return;
      }
    }
    this._showBanner('Aim at a nearby wall or ceiling to Stick!');
  }

  _nudgeStuck(deltaY) {
    const myP = this.players.get(this.myId);
    if (!myP || !this.isStuck) return;
    if (Math.abs(this.stickNormal.y) > 0.5) {
      // On ceiling: nudge forward/back
      myP.x = Math.max(-11.2, Math.min(11.2, myP.x - Math.sin(this.yaw) * deltaY));
      myP.z = Math.max(-11.2, Math.min(11.2, myP.z - Math.cos(this.yaw) * deltaY));
    } else {
      myP.y = Math.max(0.3, Math.min(this.mapData.wallHeight - 0.5, myP.y + deltaY));
    }
    sfx.pop();
  }

  _triggerWhistle(playerId, broadcast = false) {
    const p = this.players.get(playerId);
    if (!p || p.caught || p.role !== 'hider') return;
    sfx.whistle();
    p.char.triggerWhistleVisual();
    p.whistleMultTimer = 10.0;
    if (playerId === this.myId) {
      this._showBanner('WHISTLE! 2x Points for 10s!');
    }
    if (broadcast && !this.isSolo) {
      this.net.sendToHost({ type: 'whistle', id: playerId });
    }
  }

  _attemptTag() {
    if (this.phase !== 'seek' || this.myRole !== 'seeker' || this.tagCooldown > 0) return;

    sfx.shotgun();
    const hiderMeshes = [];
    for (const p of this.players.values()) {
      if (p.role === 'hider' && !p.caught) hiderMeshes.push(...p.char.paintableMeshes);
    }

    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hiderHits = this.raycaster.intersectObjects(hiderMeshes, false);
    const propHits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);

    const hDist = hiderHits.length > 0 ? hiderHits[0].distance : Infinity;
    const pDist = propHits.length > 0 ? propHits[0].distance : Infinity;

    if (hDist < 6.0 && hDist <= pDist) {
      const targetId = hiderHits[0].object.userData.playerId;
      if (this.isSolo || this.net.isHost) this._handleTagOnHost(this.myId, targetId);
      else this.net.sendToHost({ type: 'tag_attempt', targetId });
    } else {
      sfx.tagMiss();
      this.tagCooldown = 1.8;
      this._showBanner('Missed shot! Reloading 1.8s...');
    }
  }

  _handleTagOnHost(seekerId, targetId) {
    const target = this.players.get(targetId);
    if (!target || target.caught || target.role !== 'hider') return;

    const seeker = this.players.get(seekerId);
    if (seeker) seeker.score += 100;

    const infect = this.selectedMode === 'infection';
    this._onPlayerCaught(targetId, infect);
    if (!this.isSolo) this.net.broadcast({ type: 'caught', targetId, infect });

    const aliveHiders = Array.from(this.players.values()).filter((p) => p.role === 'hider' && !p.caught);
    if (aliveHiders.length === 0) {
      if (this.selectedMode === 'double' && this.doubleHalf === 1) {
        this._startDoubleSecondHalf();
      } else {
        const reason = 'All Chameleons were caught!';
        const analytics = this._buildAnalytics();
        if (!this.isSolo) this.net.broadcast({ type: 'game_over', winner: 'seeker', reason, analytics });
        this._endMatch('seeker', reason, analytics);
      }
    }
  }

  _onPlayerCaught(targetId, infect = false) {
    const target = this.players.get(targetId);
    if (!target) return;
    sfx.tagSuccess();

    if (infect) {
      target.role = 'seeker';
      target.char.setSeeker(true);
      target.x = this.mapData.seekerRelease.x;
      target.y = 0;
      target.z = this.mapData.seekerRelease.z;
      this._showBanner(`${target.char.name} was INFECTED & joined Seekers!`);
      if (targetId === this.myId) {
        this.myRole = 'seeker';
        this.isStuck = false;
        this._refreshRoleHUD();
      }
    } else {
      target.caught = true;
      target.char.root.visible = false;
      this._showBanner(`${target.char.name} was caught!`);
      if (targetId === this.myId) {
        this.isSpectating = true;
        this.specPos.set(target.x, 3.2, target.z);
        this._refreshRoleHUD();
      }
    }
  }

  _startDoubleSecondHalf() {
    this.doubleHalf = 2;
    this.phase = 'hide';
    this.timer = this.prepDuration;
    for (const p of this.players.values()) {
      p.caught = false;
      p.char.root.visible = true;
      p.role = p.role === 'seeker' ? 'hider' : 'seeker';
      p.char.setSeeker(p.role === 'seeker');
      if (p.role === 'hider') p.char.resetWhite();
      const pos = p.role === 'seeker' ? this.mapData.seekerCage : this.mapData.hiderSpawns[0];
      p.x = pos.x; p.y = 0; p.z = pos.z;
      if (p.id === this.myId) {
        this.myRole = p.role;
        this.isSpectating = false;
        this.isStuck = false;
      }
    }
    this._refreshRoleHUD();
    this._showBanner('DOUBLE MODE: Half 2 — Roles Swapped!');
    sfx.phaseChange();
  }

  _applyHostState(data) {
    if (this.phase !== data.phase) this._onPhaseChanged(data.phase);
    this.phase = data.phase;
    this.timer = data.timer;

    for (const [id, st] of Object.entries(data.players)) {
      const p = this.players.get(id);
      if (!p) continue;
      p.score = st.score;
      if (id === this.myId) continue;
      p.x = st.x; p.y = st.y; p.z = st.z;
      p.ry = st.ry;
      p.isMoving = st.isMoving;
      p.stickNormal = st.stickNormal || [0, 1, 0];
      if (p.pose !== st.pose) {
        p.pose = st.pose;
        p.char.setPose(st.pose);
      }
      if (st.caught && !p.caught) this._onPlayerCaught(id, false);
    }
  }

  _onPhaseChanged(newPhase) {
    this.phase = newPhase;
    sfx.phaseChange();

    if (newPhase === 'showcase') {
      // Reverse Chicken Race: display all painted Hiders on central pedestal
      let i = 0;
      for (const p of this.players.values()) {
        if (p.role === 'hider') {
          p.x = -2 + i * 1.4;
          p.y = 0.2;
          p.z = 0;
          i++;
        }
      }
      this._showBanner('REVERSE CHICKEN: Seekers are memorizing your paint!');
    } else if (newPhase === 'hide') {
      this._showBanner('HIDE PHASE! Scatter, stick & strike a pose!');
    } else if (newPhase === 'seek') {
      if (this.mapData?.cageDoor) {
        this.mapData.cageDoor.visible = false;
        this.mapData.colliders = this.mapData.colliders.filter(
          (c) => !(c.minX < -7.3 && c.minZ < -7.3)
        );
      }
      for (const p of this.players.values()) {
        if (p.role === 'seeker' && p.x < -7.3 && p.z < -7.3) {
          p.x = this.mapData.seekerRelease.x;
          p.z = this.mapData.seekerRelease.z;
        }
      }
      this._showBanner('THE HUNT BEGINS!');
    }
  }

  _buildAnalytics() {
    const rows = [];
    for (const p of this.players.values()) {
      rows.push(`${p.char.name}: <b>${Math.round(p.score)} pts</b> (Walked past ${p.missedWalkbys}x)`);
    }
    return rows.join('<br/>');
  }

  _endMatch(winner, reason, analytics = '') {
    this.phase = 'over';
    this.paintStudio.close();
    const title = document.getElementById('gameover-title');
    title.textContent = winner === 'hiders' ? 'HIDERS WIN!' : 'SEEKER WINS!';
    document.getElementById('gameover-reason').textContent = reason;
    document.getElementById('analytics-box').innerHTML = analytics || this._buildAnalytics();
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

    if (this.phase !== 'seek' && p.role === 'seeker') {
      p.x = Math.max(-11.2, Math.min(-7.8, nx));
      p.z = Math.max(-11.2, Math.min(-8.0, nz));
      return;
    }

    for (const c of this.mapData.colliders) {
      if (nx + radius > c.minX && nx - radius < c.maxX && p.z + radius > c.minZ && p.z - radius < c.maxZ) nx = p.x;
      if (nx + radius > c.minX && nx - radius < c.maxX && nz + radius > c.minZ && nz - radius < c.maxZ) nz = p.z;
    }
    p.x = nx;
    p.z = nz;
  }

  _updateLineOfSightScoring(dt) {
    const seekers = Array.from(this.players.values()).filter((p) => p.role === 'seeker');
    let localInSight = false;

    for (const h of this.players.values()) {
      if (h.role !== 'hider' || h.caught) continue;
      if (h.whistleMultTimer > 0) h.whistleMultTimer = Math.max(0, h.whistleMultTimer - dt);

      let inAnyLOS = false;
      let nearAnySeeker = false;

      for (const s of seekers) {
        const dx = h.x - s.x;
        const dz = h.z - s.z;
        const dist = Math.hypot(dx, h.y - s.y, dz);
        if (dist < 16) {
          const fwdX = Math.sin(s.ry);
          const fwdZ = Math.cos(s.ry);
          const dot = (dx * fwdX + dz * fwdZ) / Math.max(0.01, Math.hypot(dx, dz));
          if (dot > 0.5) {
            inAnyLOS = true;
            if (dist < 3.8) nearAnySeeker = true;
          }
        }
      }

      if (nearAnySeeker && !h.wasNearSeeker) h.missedWalkbys += 1;
      h.wasNearSeeker = nearAnySeeker;

      if (inAnyLOS) {
        const mult = h.whistleMultTimer > 0 ? 2 : 1;
        h.score += 10 * mult * dt;
        if (h.id === this.myId) localInSight = true;
      }
    }

    document.getElementById('los-indicator').classList.toggle('hidden', !localInSight || this.myRole !== 'hider');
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
        for (const h of this.players.values()) {
          if (h.role === 'hider' && !h.caught) {
            const d = Math.hypot(h.x - p.x, h.z - p.z);
            const detectRange = h.isMoving ? 3.2 : 1.7;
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

    if (this.phase !== 'lobby' && this.phase !== 'over') {
      if (this.isSolo || this.net.isHost) {
        this.timer = Math.max(0, this.timer - dt);
        const sec = Math.ceil(this.timer);
        if (sec <= 5 && sec > 0 && sec !== this.lastTickSec) {
          this.lastTickSec = sec;
          sfx.tick();
        }

        if (this.phase === 'seek') {
          this._updateLineOfSightScoring(dt);
          if (this.forcedTauntInterval > 0) {
            this.tauntTimer -= dt;
            if (this.tauntTimer <= 0) {
              this.tauntTimer = this.forcedTauntInterval;
              for (const p of this.players.values()) {
                if (p.role === 'hider' && !p.caught) this._triggerWhistle(p.id, true);
              }
            }
          }
        }

        if (this.timer <= 0) {
          if (this.phase === 'paint_prep') {
            this.timer = 7;
            this._onPhaseChanged('showcase');
          } else if (this.phase === 'showcase') {
            this.timer = 20;
            this._onPhaseChanged('hide');
          } else if (this.phase === 'hide') {
            this.timer = this.huntDuration;
            this._onPhaseChanged('seek');
          } else if (this.phase === 'seek') {
            if (this.selectedMode === 'double' && this.doubleHalf === 1) {
              this._startDoubleSecondHalf();
            } else {
              const reason = 'Time ran out! Hiders survived in plain sight!';
              const analytics = this._buildAnalytics();
              if (!this.isSolo) this.net.broadcast({ type: 'game_over', winner: 'hiders', reason, analytics });
              this._endMatch('hiders', reason, analytics);
            }
          }
        }
        if (this.isSolo) this._updateAI(dt);
      }

      // Movement & Camera
      const myP = this.players.get(this.myId);
      let mx = this.joy.x;
      let my = this.joy.y;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

      if (this.isSpectating) {
        const mag = Math.hypot(mx, my);
        if (mag > 0.08) {
          const speed = 7.5 * dt;
          const nx = mx / Math.max(1, mag);
          const ny = my / Math.max(1, mag);
          const sin = Math.sin(this.yaw);
          const cos = Math.cos(this.yaw);
          this.specPos.x += (nx * cos + ny * sin) * speed;
          this.specPos.z += (-nx * sin + ny * cos) * speed;
        }
        this.specPos.y = Math.max(0.5, Math.min(6.0, this.specPos.y + this.specFlyY * 5 * dt));
        this.camera.position.copy(this.specPos);
        this.camera.lookAt(
          this.specPos.x - Math.sin(this.yaw) * 4,
          this.specPos.y - Math.sin(this.pitch) * 3,
          this.specPos.z - Math.cos(this.yaw) * 4
        );
      } else if (myP && !myP.caught && !this.paintStudio.isOpen) {
        const mag = Math.hypot(mx, my);
        const canMove = this.phase !== 'showcase' && !this.isFrozen && !this.isStuck;
        if (mag > 0.08 && canMove) {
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

        if (this.myRole === 'seeker') {
          const eyeY = 1.6;
          this.camera.position.set(myP.x, eyeY, myP.z);
          this.camera.lookAt(
            myP.x - Math.sin(this.yaw) * 4,
            eyeY - Math.sin(this.pitch) * 3,
            myP.z - Math.cos(this.yaw) * 4
          );
          myP.char.root.visible = false;
        } else {
          myP.char.root.visible = true;
          const camDist = 3.6;
          const cx = myP.x + Math.sin(this.yaw) * Math.cos(this.pitch) * camDist;
          const cy = Math.max(0.4, myP.y + 1.2 + Math.sin(this.pitch) * camDist);
          const cz = myP.z + Math.cos(this.yaw) * Math.cos(this.pitch) * camDist;
          this.camera.position.set(cx, cy, cz);
          this.camera.lookAt(myP.x, myP.y + 1.0, myP.z);
        }
      }

      // Sync characters
      for (const p of this.players.values()) {
        p.char.root.position.lerp(new THREE.Vector3(p.x, p.y, p.z), 0.35);
        const up = new THREE.Vector3(0, 1, 0);
        const n = new THREE.Vector3(...(p.stickNormal || [0, 1, 0]));
        const qAlign = new THREE.Quaternion().setFromUnitVectors(up, n);
        const qYaw = new THREE.Quaternion().setFromAxisAngle(up, p.ry);
        p.char.root.quaternion.copy(qAlign).multiply(qYaw);
        p.char.update(dt, p.isMoving);
      }

      if (this.tagCooldown > 0) {
        this.tagCooldown = Math.max(0, this.tagCooldown - dt);
        const tagBtn = document.getElementById('btn-tag');
        tagBtn.disabled = this.tagCooldown > 0;
        tagBtn.textContent = this.tagCooldown > 0 ? `${this.tagCooldown.toFixed(1)}s` : 'SHOOT!';
      }

      const phaseLabels = {
        paint_prep: 'PAINT PREP',
        showcase: 'SHOWCASE',
        hide: 'PAINT & HIDE',
        seek: 'THE HUNT'
      };
      document.getElementById('hud-phase').textContent = phaseLabels[this.phase] || 'GAME';
      const mins = Math.floor(this.timer / 60);
      const secs = Math.floor(this.timer % 60);
      document.getElementById('hud-timer').textContent =
        `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      const aliveHiders = Array.from(this.players.values()).filter((p) => p.role === 'hider' && !p.caught).length;
      document.getElementById('hud-alive').textContent = `Hiders: ${aliveHiders}`;
      if (myP) {
        const multText = myP.whistleMultTimer > 0 ? ' (2x!)' : '';
        document.getElementById('hud-score').textContent = `${Math.round(myP.score)} pts${multText}`;
      }

      // Network state broadcast (~20Hz)
      if (!this.isSolo) {
        this.netSyncAccum += dt;
        if (this.netSyncAccum >= 0.05) {
          this.netSyncAccum = 0;
          if (this.net.isHost) {
            const snap = {};
            for (const [id, p] of this.players.entries()) {
              snap[id] = {
                x: p.x, y: p.y, z: p.z, ry: p.ry,
                pose: p.pose, caught: p.caught, isMoving: p.isMoving,
                score: p.score, stickNormal: p.stickNormal
              };
            }
            this.net.broadcast({ type: 'state', phase: this.phase, timer: this.timer, players: snap });
          } else if (myP) {
            this.net.sendToHost({
              type: 'input',
              x: myP.x, y: myP.y, z: myP.z, ry: myP.ry,
              pose: myP.pose, isMoving: myP.isMoving,
              stickNormal: myP.stickNormal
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
