import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ChameleonCharacter, POSES } from '../character.js';
import { buildMap } from '../maps.js';
import { RoomNetwork } from '../network.js';
import { sfx } from '../sfx.js';

const MotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVelocity: { value: new THREE.Vector2(0, 0) }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uVelocity;
    varying vec2 vUv;
    void main() {
      vec4 sum = texture2D(tDiffuse, vUv);
      for (int i = 1; i <= 3; i++) {
        float t = float(i) * 0.33;
        sum += texture2D(tDiffuse, clamp(vUv - uVelocity * t, 0.001, 0.999));
      }
      gl_FragColor = sum * 0.25;
    }
  `
};

export class GameEngine {
  constructor(canvas, onStateChange) {
    this.canvas = canvas;
    this.onStateChange = onStateChange;
    this.net = new RoomNetwork();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1f192b);
    this.scene.fog = new THREE.FogExp2(0x281f33, 0.02);
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 80);

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this._setupLights();
    this._setupDustMotes();
    this._setupPostProcessing();

    this.selectedMap = 'living_room';
    this.selectedMode = 'classic';
    this.prepDuration = 45;
    this.huntDuration = 90;
    this.forcedTauntInterval = 0;

    this.isSolo = false;
    this.soloRole = 'hider';
    this.myId = 'local';
    this.myRole = 'hider';
    this.screen = 'lobby'; // lobby | waiting | game | gameover
    this.phase = 'lobby'; // lobby | paint_prep | showcase | hide | seek | over
    this.doubleHalf = 1;
    this.timer = 0;
    this.tauntTimer = 0;
    this.mapData = null;

    this.players = new Map();
    this.lobbyPlayers = [];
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
    this.paintOpen = false;
    this.sampledColor = '#ffffff';
    this.banner = '';
    this.lobbyStatus = '';
    this.localInSight = false;
    this.dangerLevel = 0;
    this.hitmarker = false;
    this.gameOverData = null;

    this.yaw = 0;
    this.prevYaw = 0;
    this.pitch = 0.25;
    this.prevPitch = 0.25;
    this.joy = { x: 0, y: 0 };
    this.keys = new Set();
    this.raycaster = new THREE.Raycaster();
    this.lastTime = performance.now();
    this.netSyncAccum = 0;
    this.uiAccum = 0;
    this.lastTickSec = -1;
    this.destroyed = false;

    this._bindNetwork();
    this._onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      if (this.composer) this.composer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);

    this._onKeyDown = (e) => {
      this.keys.add(e.code);
      if (this.isStuck && e.code === 'Space') this.nudgeStuck(0.22);
      if (this.isStuck && (e.code === 'ControlLeft' || e.code === 'KeyC')) this.nudgeStuck(-0.22);
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this._emitUI();
    requestAnimationFrame((t) => this._loop(t));
  }

  destroy() {
    this.destroyed = true;
    this.net.cleanup();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
  }

  _setupLights() {
    // Warm Golden Hour fill + low, warm directional sun
    const hemi = new THREE.HemisphereLight(0xffdfb8, 0x2b2338, 0.78);
    const sun = new THREE.DirectionalLight(0xffb36b, 1.35);
    sun.position.set(16, 7.5, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 45;
    const d = 15;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(hemi, sun);
  }

  _setupDustMotes() {
    const count = 140;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 22;
      pos[i * 3 + 1] = 0.4 + Math.random() * 5.2;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 22;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffdfb8,
      size: 0.06,
      transparent: true,
      opacity: 0.45
    });
    this.dust = new THREE.Points(geo, mat);
    this.scene.add(this.dust);
  }

  _setupPostProcessing() {
    try {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.38, 0.55, 0.85);
      this.composer.addPass(this.bloomPass);
      this.motionBlurPass = new ShaderPass(MotionBlurShader);
      this.composer.addPass(this.motionBlurPass);
      this.composer.addPass(new OutputPass());
    } catch {
      this.composer = null;
    }
  }

  _emitUI() {
    const myP = this.players.get(this.myId);
    const aliveHiders = Array.from(this.players.values()).filter((p) => p.role === 'hider' && !p.caught).length;
    this.onStateChange({
      screen: this.screen,
      phase: this.phase,
      timer: this.timer,
      myRole: this.myRole,
      isHost: this.net.isHost,
      roomCode: this.net.roomCode,
      selectedMap: this.selectedMap,
      selectedMode: this.selectedMode,
      lobbyPlayers: this.lobbyPlayers,
      lobbyStatus: this.lobbyStatus,
      aliveHiders,
      score: myP ? Math.round(myP.score) : 0,
      whistle2x: myP ? myP.whistleMultTimer > 0 : false,
      poseLabel: POSES[this.poseIndex]?.label || 'Stand',
      isFrozen: this.isFrozen,
      isStuck: this.isStuck,
      isSpectating: this.isSpectating,
      xrayOn: this.xrayOn,
      namesVisible: this.namesVisible,
      tagCooldown: this.tagCooldown,
      sampledColor: this.sampledColor,
      banner: this.banner,
      localInSight: this.localInSight,
      dangerLevel: this.dangerLevel,
      hitmarker: this.hitmarker,
      paintOpen: this.paintOpen,
      myChar: this.myChar,
      gameOverData: this.gameOverData
    });
  }

  _bindNetwork() {
    this.net.onStatus = (msg) => {
      this.lobbyStatus = msg;
      this._emitUI();
    };

    this.net.onPlayersChanged = (list, mapId) => {
      if (mapId) this.selectedMap = mapId;
      this.lobbyPlayers = list;
      this._emitUI();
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
        this._triggerWhistleVisual(data.id);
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

  setConfig({ map, mode, prep, hunt, taunt }) {
    if (map !== undefined) this.selectedMap = map;
    if (mode !== undefined) this.selectedMode = mode;
    if (prep !== undefined) this.prepDuration = prep;
    if (hunt !== undefined) this.huntDuration = hunt;
    if (taunt !== undefined) this.forcedTauntInterval = taunt;
    this._emitUI();
  }

  async createRoom(name) {
    this.lobbyStatus = 'Creating online room...';
    this._emitUI();
    try {
      await this.net.createRoom(name || 'Host');
      this.isSolo = false;
      this.myId = this.net.myId;
      this.screen = 'waiting';
      this._emitUI();
    } catch {
      this.lobbyStatus = 'Failed to create room. Check internet.';
      this._emitUI();
    }
  }

  async joinRoom(code, name) {
    if (!code || code.trim().length < 4) {
      this.lobbyStatus = 'Enter a 4-digit room code.';
      this._emitUI();
      return;
    }
    this.lobbyStatus = `Joining room ${code}...`;
    this._emitUI();
    try {
      await this.net.joinRoom(code, name || 'Chameleon');
      this.isSolo = false;
      this.myId = this.net.myId;
      this.screen = 'waiting';
      this._emitUI();
    } catch {
      this.lobbyStatus = 'Room not found or connection failed.';
      this._emitUI();
    }
  }

  leaveRoom() {
    this.net.cleanup();
    this._clearMatch();
    this.screen = 'lobby';
    this.phase = 'lobby';
    this.lobbyStatus = '';
    this._emitUI();
  }

  startMultiplayerMatch() {
    if (!this.net.isHost) return;
    if (this.net.players.size < 2) {
      this.lobbyStatus = 'Need at least 2 players (or use Solo mode)!';
      this._emitUI();
      return;
    }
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

  startSolo(humanRole, name = 'You') {
    this.isSolo = true;
    this.soloRole = humanRole;
    this.myId = 'human';
    const roles = { human: humanRole };
    const names = { human: name || 'You' };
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

  playAgain() {
    if (this.isSolo) this.startSolo(this.soloRole);
    else if (this.net.isHost) this.startMultiplayerMatch();
    else {
      this.screen = 'waiting';
      this._emitUI();
    }
  }

  _clearMatch() {
    if (this.mapData) {
      this.scene.remove(this.mapData.group);
      this.mapData = null;
    }
    for (const p of this.players.values()) this.scene.remove(p.char.root);
    this.players.clear();
    this.myChar = null;
    this.paintOpen = false;
  }

  _beginMatch(mapId, roles, names) {
    this._clearMatch();
    this.screen = 'game';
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
    this.dangerLevel = 0;
    this.localInSight = false;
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
        id, char, role, caught: false, score: 0,
        whistleMultTimer: 0, missedWalkbys: 0, wasNearSeeker: false,
        x: spawn.x, y: spawn.y, z: spawn.z, ry: 0,
        pose: 'stand', isMoving: false, stickNormal: [0, 1, 0],
        ai: isAI ? this._createAIState(role) : null
      });

      if (id === this.myId) {
        this.myChar = char;
        this.myRole = role;
      }
    }

    this._refreshSeekerUtilities();
    this._showBanner(
      this.selectedMode === 'reverse_chicken'
        ? 'Reverse Chicken: Paint yourself first! Showcase is next!'
        : this.myRole === 'hider'
          ? 'Paint your body, stick to walls & hide!'
          : 'Wait in the booth while Hiders paint & hide...'
    );
    sfx.phaseChange();
    this._emitUI();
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

  setJoystick(x, y) { this.joy.x = x; this.joy.y = y; }
  addLookDelta(dx, dy) {
    this.yaw -= dx * 0.0055;
    this.pitch = Math.max(-0.55, Math.min(1.05, this.pitch + dy * 0.0045));
  }
  setSpecFly(dir) { this.specFlyY = dir; }

  openPaint() {
    if (this.myChar && this.myRole === 'hider' && !this.myChar.caught) {
      this.paintOpen = true;
      this._emitUI();
    }
  }

  closePaint() {
    this.paintOpen = false;
    if (this.myChar && !this.isSolo) {
      this.net.sendToHost({ type: 'texture', id: this.myId, dataUrl: this.myChar.exportTextureDataUrl() });
    }
    this._emitUI();
  }

  emitStroke(u, v, color, radius) {
    if (!this.isSolo) this.net.sendToHost({ type: 'stroke', id: this.myId, u, v, color, radius });
  }
  emitPattern(pattern, color) {
    if (!this.isSolo) this.net.sendToHost({ type: 'pattern', id: this.myId, pattern, color });
  }
  emitMaterial(metalness, roughness) {
    if (!this.isSolo) this.net.sendToHost({ type: 'mat', id: this.myId, metalness, roughness });
  }

  sampleWorldColor() {
    if (!this.mapData) return;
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

    this.sampledColor = hex;
    sfx.sample();
    this._showBanner(`Spoid sampled ${hex}!`);
    this._emitUI();
  }

  cyclePose() {
    if (!this.myChar || this.myRole !== 'hider') return;
    this.poseIndex = (this.poseIndex + 1) % POSES.length;
    this.myChar.setPose(POSES[this.poseIndex].id);
    sfx.pose();
    this._emitUI();
  }

  toggleFreeze() {
    this.isFrozen = !this.isFrozen;
    sfx.pop();
    this._emitUI();
  }

  toggleStick() {
    const myP = this.players.get(this.myId);
    if (!myP || this.myRole !== 'hider' || myP.caught) return;
    if (this.isStuck) {
      this.isStuck = false;
      this.stickNormal.set(0, 1, 0);
      myP.stickNormal = [0, 1, 0];
      myP.y = 0;
      sfx.stick();
      this._emitUI();
      return;
    }
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);
    if (hits.length > 0 && hits[0].distance < 5.5 && hits[0].face) {
      const hit = hits[0];
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      if (n.y <= 0.25) {
        this.isStuck = true;
        this.stickNormal.copy(n);
        myP.stickNormal = [n.x, n.y, n.z];
        myP.x = hit.point.x + n.x * 0.35;
        myP.y = Math.max(0.4, Math.min(this.mapData.wallHeight - 0.4, hit.point.y + n.y * 0.35));
        myP.z = hit.point.z + n.z * 0.35;
        sfx.stick();
        this._showBanner('Stuck to surface! Use Slide ▲▼ to align.');
        this._emitUI();
        return;
      }
    }
    this._showBanner('Aim at a nearby wall or ceiling to Stick!');
  }

  nudgeStuck(deltaY) {
    const myP = this.players.get(this.myId);
    if (!myP || !this.isStuck) return;
    if (Math.abs(this.stickNormal.y) > 0.5) {
      myP.x = Math.max(-11.2, Math.min(11.2, myP.x - Math.sin(this.yaw) * deltaY));
      myP.z = Math.max(-11.2, Math.min(11.2, myP.z - Math.cos(this.yaw) * deltaY));
    } else {
      myP.y = Math.max(0.3, Math.min(this.mapData.wallHeight - 0.5, myP.y + deltaY));
    }
    sfx.pop();
  }

  triggerWhistle() {
    this._triggerWhistleVisual(this.myId);
    if (!this.isSolo) this.net.sendToHost({ type: 'whistle', id: this.myId });
  }

  _triggerWhistleVisual(playerId) {
    const p = this.players.get(playerId);
    if (!p || p.caught || p.role !== 'hider') return;
    sfx.whistle();
    p.char.triggerWhistleVisual();
    p.whistleMultTimer = 10.0;
    if (playerId === this.myId) this._showBanner('WHISTLE! 2x Points for 10s!');
  }

  toggleXray() {
    this.xrayOn = !this.xrayOn;
    this._refreshSeekerUtilities();
    sfx.pop();
    this._emitUI();
  }

  toggleNames() {
    this.namesVisible = !this.namesVisible;
    this._refreshSeekerUtilities();
    sfx.pop();
    this._emitUI();
  }

  _refreshSeekerUtilities() {
    for (const p of this.players.values()) {
      p.char.setNameplateVisible(this.namesVisible && p.id !== this.myId);
      p.char.setOutlineVisible(this.myRole === 'seeker' && this.xrayOn && p.role === 'hider' && !p.caught);
    }
  }

  shoot() {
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
      this.hitmarker = true;
      this._emitUI();
      setTimeout(() => { this.hitmarker = false; this._emitUI(); }, 220);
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
      this._showBanner(`${target.char.name} was INFECTED!`);
      if (targetId === this.myId) {
        this.myRole = 'seeker';
        this.isStuck = false;
      }
    } else {
      target.caught = true;
      target.char.root.visible = false;
      this._showBanner(`${target.char.name} was caught!`);
      if (targetId === this.myId) {
        this.isSpectating = true;
        this.specPos.set(target.x, 3.2, target.z);
      }
    }
    this._refreshSeekerUtilities();
    this._emitUI();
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
    this._refreshSeekerUtilities();
    this._showBanner('DOUBLE MODE: Half 2 — Roles Swapped!');
    sfx.phaseChange();
    this._emitUI();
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
      let i = 0;
      for (const p of this.players.values()) {
        if (p.role === 'hider') {
          p.x = -2 + i * 1.4; p.y = 0.2; p.z = 0;
          i++;
        }
      }
      this._showBanner('REVERSE CHICKEN: Seekers are memorizing your paint!');
    } else if (newPhase === 'hide') {
      this._showBanner('HIDE PHASE! Scatter, stick & strike a pose!');
    } else if (newPhase === 'seek') {
      if (this.mapData?.cageDoor) {
        this.mapData.cageDoor.visible = false;
        this.mapData.colliders = this.mapData.colliders.filter((c) => !(c.minX < -7.3 && c.minZ < -7.3));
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
    return Array.from(this.players.values()).map((p) => ({
      name: p.char.name,
      score: Math.round(p.score),
      missedWalkbys: p.missedWalkbys,
      role: p.role
    }));
  }

  _endMatch(winner, reason, analytics) {
    this.phase = 'over';
    this.screen = 'gameover';
    this.paintOpen = false;
    this.gameOverData = { winner, reason, analytics: analytics || this._buildAnalytics() };
    const iWon = (winner === 'hiders' && this.myRole === 'hider') || (winner === 'seeker' && this.myRole === 'seeker');
    if (iWon) sfx.win(); else sfx.lose();
    this._emitUI();
  }

  _showBanner(text) {
    this.banner = text;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => {
      this.banner = '';
      this._emitUI();
    }, 3000);
    this._emitUI();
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

  _updateLineOfSightAndDanger(dt) {
    const seekers = Array.from(this.players.values()).filter((p) => p.role === 'seeker');
    let localInSight = false;
    let minSeekerDist = Infinity;

    for (const h of this.players.values()) {
      if (h.role !== 'hider' || h.caught) continue;
      if (h.whistleMultTimer > 0) h.whistleMultTimer = Math.max(0, h.whistleMultTimer - dt);

      let inAnyLOS = false;
      let nearAnySeeker = false;

      for (const s of seekers) {
        const dx = h.x - s.x;
        const dz = h.z - s.z;
        const dist = Math.hypot(dx, h.y - s.y, dz);
        if (h.id === this.myId && dist < minSeekerDist) minSeekerDist = dist;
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

    this.localInSight = localInSight && this.myRole === 'hider';
    this.dangerLevel = (this.myRole === 'hider' && minSeekerDist < 7.5)
      ? Math.max(0, Math.min(1, (7.5 - minSeekerDist) / 5.5))
      : 0;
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
    if (this.destroyed) return;
    requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.screen === 'game' && this.phase !== 'over') {
      if (this.isSolo || this.net.isHost) {
        this.timer = Math.max(0, this.timer - dt);
        const sec = Math.ceil(this.timer);
        if (sec <= 5 && sec > 0 && sec !== this.lastTickSec) {
          this.lastTickSec = sec;
          sfx.tick();
        }

        if (this.phase === 'seek') {
          this._updateLineOfSightAndDanger(dt);
          if (this.forcedTauntInterval > 0) {
            this.tauntTimer -= dt;
            if (this.tauntTimer <= 0) {
              this.tauntTimer = this.forcedTauntInterval;
              for (const p of this.players.values()) {
                if (p.role === 'hider' && !p.caught) {
                  this._triggerWhistleVisual(p.id);
                  if (!this.isSolo) this.net.broadcast({ type: 'whistle', id: p.id });
                }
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
          this.specPos.x = Math.max(-11.4, Math.min(11.4, this.specPos.x + (nx * cos + ny * sin) * speed));
          this.specPos.z = Math.max(-11.4, Math.min(11.4, this.specPos.z + (-nx * sin + ny * cos) * speed));
        }
        this.specPos.y = Math.max(0.5, Math.min(6.0, this.specPos.y + this.specFlyY * 5 * dt));
        this.camera.position.copy(this.specPos);
        this.camera.lookAt(
          this.specPos.x - Math.sin(this.yaw) * 4,
          this.specPos.y - Math.sin(this.pitch) * 3,
          this.specPos.z - Math.cos(this.yaw) * 4
        );
      } else if (myP && !myP.caught && !this.paintOpen) {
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
          const origin = new THREE.Vector3(myP.x, myP.y + 1.05, myP.z);
          const desired = new THREE.Vector3(
            myP.x + Math.sin(this.yaw) * Math.cos(this.pitch) * 3.6,
            Math.max(0.4, myP.y + 1.2 + Math.sin(this.pitch) * 3.6),
            myP.z + Math.cos(this.yaw) * Math.cos(this.pitch) * 3.6
          );
          // Clamp camera inside room & prevent wall clipping
          const dir = desired.clone().sub(origin);
          const dist = dir.length();
          this.raycaster.set(origin, dir.normalize());
          const hits = this.raycaster.intersectObjects(this.mapData.propMeshes, false);
          if (hits.length > 0 && hits[0].distance < dist) {
            desired.copy(origin).addScaledVector(dir, Math.max(0.5, hits[0].distance - 0.25));
          }
          this.camera.position.copy(desired);
          this.camera.lookAt(origin);
        }
      }

      for (const p of this.players.values()) {
        p.char.root.position.lerp(new THREE.Vector3(p.x, p.y, p.z), 0.35);
        const up = new THREE.Vector3(0, 1, 0);
        const n = new THREE.Vector3(...(p.stickNormal || [0, 1, 0])).normalize();
        const qAlign = n.y < -0.99
          ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI)
          : new THREE.Quaternion().setFromUnitVectors(up, n);
        const qYaw = new THREE.Quaternion().setFromAxisAngle(up, p.ry);
        p.char.root.quaternion.copy(qAlign).multiply(qYaw);
        p.char.update(dt, p.isMoving);
      }

      if (this.tagCooldown > 0) this.tagCooldown = Math.max(0, this.tagCooldown - dt);

      this.uiAccum += dt;
      if (this.uiAccum >= 0.1) {
        this.uiAccum = 0;
        this._emitUI();
      }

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

    if (this.dust) {
      this.dust.rotation.y += dt * 0.025;
    }

    if (this.motionBlurPass) {
      const dyaw = this.yaw - this.prevYaw;
      const dpitch = this.pitch - this.prevPitch;
      this.prevYaw = this.yaw;
      this.prevPitch = this.pitch;
      this.motionBlurPass.uniforms.uVelocity.value.set(
        Math.max(-0.025, Math.min(0.025, dyaw * 0.45)),
        Math.max(-0.025, Math.min(0.025, dpitch * 0.45))
      );
    }

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
