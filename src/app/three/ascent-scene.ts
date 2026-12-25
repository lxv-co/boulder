import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BOULDER_RADIUS,
  DECK_SURFACE_OFFSET,
  SLOPE_ANGLE,
  SLOPE_END_X,
  SLOPE_RISE,
  SLOPE_START_X,
  TartarusWorldResult,
  buildTartarusWorld,
  getSlopePointAtRatio,
} from './models';
import { TapperPhase, TapperStance } from '../../domain/tapper-run-engine';

export type CameraPreset = 'follow' | 'summit' | 'klepsydra' | 'overview';

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  gravity: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  scale: number;
  colorHex: number;
}

interface AmbientEmberSlot {
  baseX: number;
  baseY: number;
  baseZ: number;
  speedY: number;
  driftFreq: number;
  phase: number;
  scale: number;
}

const PARTICLE_COUNT = 96;
const AMBIENT_EMBER_COUNT = 32;

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '').toLowerCase();
    return /swiftshader|llvmpipe|software|mesa|virgl/i.test(rendererStr);
  } catch {
    return false;
  }
}

function afterDraw(
  gl: WebGLRenderingContext | WebGL2RenderingContext
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      let polls = 0;
      const poll = () => {
        if (!sync) {
          resolve();
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED && ++polls < 60) {
          setTimeout(poll, 16);
        } else {
          gl.deleteSync(sync);
          resolve();
        }
      };
      poll();
    } else {
      setTimeout(resolve, 16);
    }
  });
}

/**
 * Encapsulates the Three.js WebGLRenderer, studio PBR lighting, RoomEnvironment IBL,
 * OrbitControls, zero-GC pooled multi-color instanced particles, tight directional
 * shadow tracking, and frame-rate-independent damping for Mount Tartarus.
 */
export class AscentSceneController {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly world: TartarusWorldResult;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly isSoftwareGl: boolean;
  private readonly resizeObserver: ResizeObserver;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeo: THREE.OctahedronGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;

  private readonly emberMesh: THREE.InstancedMesh;
  private readonly emberGeo: THREE.OctahedronGeometry;
  private readonly emberMat: THREE.MeshBasicMaterial;
  private readonly embers: AmbientEmberSlot[] = [];

  // Pre-allocated scratch helpers for a zero-allocation render loop
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchSisyphusPos = new THREE.Vector3();
  private readonly scratchLook = new THREE.Vector3();
  private readonly scratchDesiredCam = new THREE.Vector3();
  private readonly dampedCamPos = new THREE.Vector3(-28, 12, 22);
  private readonly dampedLookAt = new THREE.Vector3(-16.5, 4.4, -1.8);
  private readonly scratchMatrix = new THREE.Matrix4();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();

  private targetRatio = 0;
  private currentRatio = 0;
  private targetWaterLevel = 0.72;
  private currentWaterLevel = 0.72;
  private currentPhase = 'IDLE';
  private tapperPhase: TapperPhase = 'pushing';
  private tapperStance: TapperStance = 'steady_grip';
  private chargePower = 0;
  private boulderTier = 0;
  private craneProgress = 0;
  private teeterElapsed = 0;
  private heavePulse = 0;
  private lastHeaveSeq = 0;
  private lastChalkSeq = 0;
  private brokenMarkerSet = new Set<number>();
  private tumbleSparkTimer = 0;
  private cameraPreset: CameraPreset = 'follow';
  private isTitleMode = true;
  private isPushing = false;
  private cameraTrauma = 0;
  private elapsedSec = 0;
  private lastTimestampMs = 0;
  private boulderSpinAngle = 0;
  private stridePhase = 0;
  private userOrbiting = false;
  private settledTicks = 0;
  private rafId: number | null = null;
  private softwareTimerId: ReturnType<typeof setTimeout> | null = null;
  private softwareRenderPending = false;
  private softwareFrameQueued = false;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const probeCanvas = document.createElement('canvas');
    const probeGl =
      probeCanvas.getContext('webgl2') ?? probeCanvas.getContext('webgl');
    this.isSoftwareGl = probeGl ? detectSoftwareGl(probeGl) : false;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x161c29);
    this.scene.fog = new THREE.FogExp2(0x161c29, 0.0088);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = this.pmremGenerator.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    this.scene.environment = this.envRT.texture;

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.25, 260);
    this.camera.position.copy(this.dampedCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 78;
    this.controls.addEventListener('start', () => {
      this.userOrbiting = true;
      this.requestActiveFrame();
    });
    this.controls.addEventListener('change', () => {
      if (this.isSoftwareGl) {
        this.requestActiveFrame();
      }
    });

    const hemiLight = new THREE.HemisphereLight(0x7fa4d4, 0x2c221d, 0.84);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffbe7b, 2.45);
    this.sunLight.position.set(14, 34, 24);
    this.scene.add(this.sunLight.target);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.camera.near = 4;
      this.sunLight.shadow.camera.far = 76;
      this.sunLight.shadow.camera.left = -16;
      this.sunLight.shadow.camera.right = 16;
      this.sunLight.shadow.camera.top = 16;
      this.sunLight.shadow.camera.bottom = -16;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.sunLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.96);
    rimLight.position.set(-28, 16, -24);
    this.scene.add(rimLight);

    const klepsydraGlow = new THREE.PointLight(0x38bdf8, 3.8, 22, 1.5);
    klepsydraGlow.position.set(-17.5, 6.2, -6.8);
    this.scene.add(klepsydraGlow);

    const summitGlow = new THREE.PointLight(0xf59e0b, 4.8, 26, 1.5);
    summitGlow.position.set(24.2, 29.2, 0);
    this.scene.add(summitGlow);

    const anisotropy = this.isSoftwareGl
      ? 1
      : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.world = buildTartarusWorld(anisotropy, this.isSoftwareGl);
    this.scene.add(this.world.worldGroup);

    // Pooled multi-color burst particle InstancedMesh
    this.particleGeo = new THREE.OctahedronGeometry(0.14, 0);
    this.particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(
      this.particleGeo,
      this.particleMat,
      PARTICLE_COUNT
    );
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;

    this.scratchColor.setHex(0xfbbf24);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 1,
        gravity: 7.8,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: 1,
        colorHex: 0xfbbf24,
      });
      this.scratchMatrix.makeScale(0, 0, 0);
      this.particleMesh.setMatrixAt(i, this.scratchMatrix);
      this.particleMesh.setColorAt(i, this.scratchColor);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.particleMesh);

    // Pooled ambient volcanic dusk embers
    this.emberGeo = new THREE.OctahedronGeometry(0.08, 0);
    this.emberMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.72,
    });
    this.emberMesh = new THREE.InstancedMesh(
      this.emberGeo,
      this.emberMat,
      AMBIENT_EMBER_COUNT
    );
    this.emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.emberMesh.frustumCulled = false;
    for (let i = 0; i < AMBIENT_EMBER_COUNT; i++) {
      const seed = (i * 137.5) % 360;
      const rx = -24 + ((i * 7.3) % 56);
      const rz = i % 2 === 0 ? -9 - (i % 7) * 2.1 : 8 + (i % 5) * 2.2;
      this.embers.push({
        baseX: rx,
        baseY: (i % 9) * 2.4,
        baseZ: rz,
        speedY: 0.65 + (i % 5) * 0.18,
        driftFreq: 0.7 + (i % 4) * 0.25,
        phase: seed,
        scale: 0.65 + (i % 4) * 0.25,
      });
    }
    this.updateAmbientEmbers();
    this.scene.add(this.emberMesh);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.positionActorsAtRatio(0);
    this.applyCameraPresetImmediate('follow');
    this.updateShadowRig();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.onContextRestored
    );

    this.lastTimestampMs = performance.now();
    this.renderFrame();
    this.scheduleNextTick();
  }

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.stopLoops();
  };

  private readonly onContextRestored = (): void => {
    if (!this.disposed) {
      this.lastTimestampMs = performance.now();
      this.scheduleNextTick();
    }
  };

  public setTitleMode(titleMode: boolean): void {
    const changed = this.isTitleMode !== titleMode;
    this.isTitleMode = titleMode;
    this.world.crane.root.visible = !titleMode;
    if (changed) {
      this.userOrbiting = false;
      this.settledTicks = 0;
      this.requestActiveFrame();
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    const changed = this.cameraPreset !== preset;
    this.cameraPreset = preset;
    if (changed) {
      this.userOrbiting = false;
      this.settledTicks = 0;
      this.requestActiveFrame();
    }
  }

  private lastWagerSeq = 0;

  public updateAscentState(params: {
    altitudeMm: number;
    balanceMicroXi: number;
    phase: string;
    isPushing: boolean;
    wagerFlash?: { seq: number; won: boolean; highStakes: boolean } | null;
    tapper?: {
      phase: TapperPhase;
      progressRatio: number;
      chargePower?: number;
      stance: TapperStance;
      boulderTier: number;
      teeterElapsedSec: number;
      craneElapsedSec: number;
      heaveSeq: number;
      heaveSurge: boolean;
      chalkSeq: number;
      brokenMarkers?: number[];
    };
  }): void {
    const tapper = params.tapper;
    const nextRatio = tapper
      ? Math.max(0, Math.min(1.25, tapper.progressRatio))
      : Math.max(0, Math.min(1, params.altitudeMm / 1_000_000));
    const delta = nextRatio - this.targetRatio;

    const prevTapperPhase = this.tapperPhase;
    const nextCharge = tapper?.chargePower ?? 0;
    let visualChanged =
      Math.abs(nextRatio - this.targetRatio) > 0.002 ||
      Math.abs(nextCharge - this.chargePower) > 0.01 ||
      params.phase !== this.currentPhase ||
      params.isPushing !== this.isPushing;

    if (tapper) {
      if (tapper.phase !== prevTapperPhase) visualChanged = true;
      if (
        tapper.phase === 'launching' ||
        tapper.phase === 'teetering' ||
        tapper.phase === 'crane_drop'
      ) {
        visualChanged = true;
      }
      this.tapperPhase = tapper.phase;
      this.tapperStance = tapper.stance;
      this.chargePower = nextCharge;
      this.teeterElapsed = tapper.teeterElapsedSec;
      this.craneProgress = Math.min(1, tapper.craneElapsedSec / 1.2);
      if (tapper.boulderTier !== this.boulderTier) {
        this.boulderTier = tapper.boulderTier;
        this.applyBoulderTierLook(this.boulderTier);
        visualChanged = true;
      }

      if (tapper.heaveSeq !== this.lastHeaveSeq) {
        this.lastHeaveSeq = tapper.heaveSeq;
        this.heavePulse = 1.0;
        visualChanged = true;
        if (tapper.heaveSurge) {
          this.spawnBurst(0xfbbf24, 24, 1.7);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.26);
        } else {
          this.spawnBurst(0xd6d3d1, 10, 0.95);
        }
      }

      if (tapper.chalkSeq !== this.lastChalkSeq) {
        this.lastChalkSeq = tapper.chalkSeq;
        this.spawnChalkBurst();
        visualChanged = true;
      }

      const incomingBroken = tapper.brokenMarkers ?? [];
      for (const marker of this.world.milestoneMarkers) {
        const isBroken = incomingBroken.includes(marker.ratio);
        const wasBroken = this.brokenMarkerSet.has(marker.ratio);
        if (isBroken && !wasBroken) {
          this.brokenMarkerSet.add(marker.ratio);
          this.spawnMarkerBurst(marker.worldPos, marker.ratio >= 0.75 ? 0xfbbf24 : 0x38bdf8);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.2);
          visualChanged = true;
        } else if (!isBroken && wasBroken) {
          this.brokenMarkerSet.delete(marker.ratio);
          visualChanged = true;
        }
      }
    }

    if (params.wagerFlash && params.wagerFlash.seq !== this.lastWagerSeq) {
      this.lastWagerSeq = params.wagerFlash.seq;
      visualChanged = true;
      if (params.wagerFlash.won) {
        this.spawnBurst(
          params.wagerFlash.highStakes ? 0xfde047 : 0x34d399,
          params.wagerFlash.highStakes ? 32 : 20,
          params.wagerFlash.highStakes ? 1.85 : 1.3
        );
      } else {
        this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.45);
        this.spawnBurst(0xf43f5e, 18, 1.35);
      }
    } else if (!tapper && params.phase === 'REPRIEVE_CONFERRED' && delta > 0.001) {
      this.spawnBurst(0xfbbf24, 18, 1.2);
      visualChanged = true;
    } else if (!tapper && params.phase === 'SLIP_OCCURRED' && delta < -0.001) {
      this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.5);
      this.spawnBurst(0x94a3b8, 22, 1.4);
      visualChanged = true;
    } else if (params.phase === 'ETERNAL_RECURRENCE_RESET') {
      this.cameraTrauma = 0.75;
      this.spawnBurst(0x38bdf8, 26, 1.8);
      visualChanged = true;
    } else if (params.phase === 'SUMMIT_REACHED') {
      this.spawnBurst(0xfde047, 30, 2.0);
      visualChanged = true;
    }

    this.targetRatio = nextRatio;
    this.targetWaterLevel = Math.max(
      0.14,
      Math.min(1.0, params.balanceMicroXi / 35_000_000)
    );
    this.currentPhase = params.phase;
    this.isPushing = params.isPushing;
    if (visualChanged || !this.isSoftwareGl) {
      this.settledTicks = 0;
      this.requestActiveFrame();
    }
  }

  private applyBoulderTierLook(tier: number): void {
    const t = Math.min(4, Math.max(0, tier));
    if (t === 0) {
      this.world.boulder.massMaterial.color.setHex(0xffffff);
      this.world.boulder.massMaterial.metalness = 0.12;
      this.world.boulder.massMaterial.roughness = 0.86;
      this.world.boulder.massMaterial.emissive.setHex(0xf59e0b);
      this.world.boulder.massMaterial.emissiveIntensity = 0.22;
    } else {
      const tierColors = [0xffffff, 0xfde68a, 0xfbbf24, 0xbae6fd, 0xfef08a];
      this.world.boulder.massMaterial.color.setHex(tierColors[t] ?? 0xfef08a);
      this.world.boulder.massMaterial.metalness = Math.min(0.88, 0.38 + t * 0.15);
      this.world.boulder.massMaterial.roughness = Math.max(0.14, 0.55 - t * 0.12);
      this.world.boulder.massMaterial.emissive.setHex(t === 3 ? 0x38bdf8 : 0xd97706);
      this.world.boulder.massMaterial.emissiveIntensity = 0.35 + t * 0.15;
    }
  }

  private allocateParticleSlot(): ParticleSlot {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const idx = (this.particleCursor + i) % PARTICLE_COUNT;
      if (!this.particles[idx].active) {
        this.particleCursor = (idx + 1) % PARTICLE_COUNT;
        return this.particles[idx];
      }
    }
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_COUNT;
    return slot;
  }

  private spawnChalkBurst(): void {
    const sPos = this.world.sisyphus.root.position;
    for (let i = 0; i < 14; i++) {
      const slot = this.allocateParticleSlot();
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.42 + (i % 3) * 0.08;
      slot.gravity = 3.6;
      slot.pos.set(sPos.x + 0.9, sPos.y + 1.65, ((i % 5) - 2) * 0.18);
      const angle = (i / 14) * Math.PI * 2;
      slot.vel.set(Math.cos(angle) * 1.45, 1.35 + (i % 3) * 0.4, Math.sin(angle) * 1.45);
      slot.rot.set(i * 0.5, i * 0.3, 0);
      slot.rotVel.set(3.2, 4.1, 2.4);
      slot.scale = 0.55 + (i % 2) * 0.25;
      slot.colorHex = 0xf8fafc;
    }
    this.syncParticleColors();
  }

  private spawnMarkerBurst(origin: THREE.Vector3, hexColor: number): void {
    for (let i = 0; i < 18; i++) {
      const slot = this.allocateParticleSlot();
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.56 + (i % 3) * 0.12;
      slot.gravity = 8.4;
      slot.pos.copy(origin);
      const angle = (i / 18) * Math.PI * 2;
      slot.vel.set(Math.cos(angle) * 2.8, 2.7 + (i % 4) * 0.65, Math.sin(angle) * 2.8);
      slot.rot.set(i * 0.7, i * 0.4, i * 0.2);
      slot.rotVel.set(6.5, 5.2, 7.1);
      slot.scale = 0.75 + (i % 3) * 0.35;
      slot.colorHex = i % 3 === 0 ? 0xffffff : hexColor;
    }
    this.syncParticleColors();
  }

  private spawnBurst(hexColor: number, count: number, speedScale: number): void {
    const origin = getSlopePointAtRatio(this.currentRatio, this.scratchPos);
    for (let i = 0; i < count; i++) {
      const slot = this.allocateParticleSlot();
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.45 + (i % 4) * 0.11;
      slot.gravity = 7.8;
      slot.pos.set(
        origin.x + ((i % 3) - 1) * 0.5,
        origin.y + 1.2,
        ((i % 7) - 3) * 0.35
      );
      const angle = (i / Math.max(1, count)) * Math.PI * 2;
      slot.vel.set(
        Math.cos(angle) * 2.8 * speedScale,
        2.2 + (i % 4) * 0.85,
        Math.sin(angle) * 2.8 * speedScale
      );
      slot.rot.set(i * 0.4, i * 0.8, 0);
      slot.rotVel.set(5.1, 4.4, 6.2);
      slot.scale = 0.8 + (i % 3) * 0.45;
      slot.colorHex = hexColor;
    }
    this.syncParticleColors();
  }

  private syncParticleColors(): void {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const slot = this.particles[i];
      if (!slot.active) continue;
      this.scratchColor.setHex(slot.colorHex);
      this.particleMesh.setColorAt(i, this.scratchColor);
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.requestActiveFrame();
  }

  private requestActiveFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      if (this.softwareRenderPending) {
        this.softwareFrameQueued = true;
        return;
      }
      if (this.rafId === null && this.softwareTimerId === null) {
        this.lastTimestampMs = performance.now();
        this.scheduleNextTick();
      }
    }
  }

  private scheduleNextTick(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      if (this.softwareTimerId !== null || this.softwareRenderPending) {
        return;
      }
      this.softwareTimerId = setTimeout(() => {
        this.softwareTimerId = null;
        if (this.disposed) return;
        this.softwareRenderPending = true;
        this.softwareFrameQueued = false;
        this.stepSimulation();
        this.renderFrame();
        const gl = this.renderer.getContext();
        void afterDraw(gl).then(() => {
          this.softwareRenderPending = false;
          if (this.disposed) return;
          if (
            this.softwareFrameQueued ||
            this.needsContinuousMotion() ||
            this.settledTicks < 2
          ) {
            this.softwareFrameQueued = false;
            this.scheduleNextTick();
          }
        });
      }, 80);
    } else {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        if (this.disposed) return;
        this.stepSimulation();
        this.renderFrame();
        this.scheduleNextTick();
      });
    }
  }

  private needsContinuousMotion(): boolean {
    const ratioDiff = Math.abs(this.targetRatio - this.currentRatio);
    const waterDiff = Math.abs(this.targetWaterLevel - this.currentWaterLevel);
    const camDiff = this.userOrbiting
      ? 0
      : this.dampedCamPos.distanceTo(this.scratchDesiredCam);
    const hasParticles = this.particles.some((p) => p.active);
    const continuousTimedPhase = !this.isSoftwareGl && this.tapperPhase !== 'pushing';
    return (
      ratioDiff > 0.002 ||
      waterDiff > 0.008 ||
      camDiff > 0.25 ||
      this.isPushing ||
      continuousTimedPhase ||
      this.heavePulse > 0.02 ||
      this.cameraTrauma > 0.02 ||
      hasParticles
    );
  }

  private stepSimulation(): void {
    const now = performance.now();
    const rawDt = (now - this.lastTimestampMs) / 1000;
    this.lastTimestampMs = now;
    const maxDt = this.isSoftwareGl ? 0.22 : 0.05;
    const dt = Math.min(Math.max(rawDt, 0.001), maxDt);
    this.elapsedSec += dt;
    this.heavePulse = Math.max(0, this.heavePulse - dt * 5.2);

    this.world.skyUniforms.uTime.value = this.elapsedSec;
    this.world.klepsydra.waterUniforms.uTime.value = this.elapsedSec;
    this.world.klepsydra.waterUniforms.uEnergy.value =
      this.chargePower * 0.8 + this.heavePulse * 0.5;

    const prevRatio = this.currentRatio;
    const dampSpeed = this.isSoftwareGl
      ? 14
      : this.tapperPhase === 'launching' || this.tapperPhase === 'tumbling'
        ? 18
        : this.tapperPhase === 'jackpot_euphoria'
          ? 3.2
          : 12;

    if (
      this.isSoftwareGl ||
      this.tapperPhase === 'launching' ||
      this.tapperPhase === 'tumbling'
    ) {
      this.currentRatio = this.targetRatio;
    } else {
      this.currentRatio = THREE.MathUtils.damp(
        this.currentRatio,
        this.targetRatio,
        dampSpeed,
        dt
      );
    }

    if (
      Math.abs(this.targetWaterLevel - this.currentWaterLevel) < 0.008 &&
      this.isSoftwareGl
    ) {
      this.currentWaterLevel = this.targetWaterLevel;
    } else {
      this.currentWaterLevel = THREE.MathUtils.damp(
        this.currentWaterLevel,
        this.targetWaterLevel,
        dampSpeed,
        dt
      );
    }

    const movedDist = (this.currentRatio - prevRatio) * 46;
    this.boulderSpinAngle -= movedDist / BOULDER_RADIUS;
    if (this.isPushing) {
      this.boulderSpinAngle -= dt * 1.4;
    }
    this.stridePhase +=
      Math.abs(movedDist) * 2.1 +
      (this.isPushing || this.tapperPhase === 'launching' ? dt * 7.2 : dt * 0.8);

    // Trail & excitement particles
    if (this.tapperPhase === 'launching' && !this.isSoftwareGl) {
      this.tumbleSparkTimer += dt;
      if (this.tumbleSparkTimer >= 0.05) {
        this.tumbleSparkTimer = 0;
        this.spawnBurst(0xf59e0b, 8, 1.45);
      }
    } else if (this.tapperPhase === 'tumbling' && !this.isSoftwareGl) {
      this.tumbleSparkTimer += dt;
      if (this.tumbleSparkTimer >= 0.075) {
        this.tumbleSparkTimer = 0;
        this.spawnBurst(0xfde047, 6, 1.15);
      }
    } else if (this.tapperPhase === 'jackpot_euphoria' && !this.isSoftwareGl) {
      this.tumbleSparkTimer += dt;
      if (this.tumbleSparkTimer >= 0.14) {
        this.tumbleSparkTimer = 0;
        this.spawnBurst(0xfde047, 10, 1.9);
      }
    }

    this.positionActorsAtRatio(this.currentRatio, dt);
    this.updateSummitTeasePebbles();
    this.updateCraneDropRig();
    this.updateMilestoneMarkers();
    this.updateKlepsydraVisuals();
    this.updateShadowRig();

    if (!this.isSoftwareGl) {
      this.updateAmbientEmbers();
    }

    // Update boulder & brazier material energetics
    const fissurePulse = 0.22 + this.chargePower * 1.55 + this.heavePulse * 0.75;
    if (this.boulderTier === 0) {
      this.world.boulder.massMaterial.emissiveIntensity = fissurePulse;
    }

    if (this.tapperPhase === 'launching') {
      this.world.boulder.coreMaterial.emissive.setHex(0xfef08a);
      this.world.boulder.coreMaterial.emissiveIntensity = 2.2;
      this.world.klepsydra.waterMaterial.emissive.setHex(0xf59e0b);
    } else if (this.tapperPhase === 'teetering') {
      this.world.boulder.coreMaterial.emissive.setHex(0xfde047);
      this.world.boulder.coreMaterial.emissiveIntensity = 1.7;
      this.world.klepsydra.waterMaterial.emissive.setHex(0xf59e0b);
    } else if (this.tapperPhase === 'tumbling') {
      this.world.boulder.coreMaterial.emissive.setHex(0xfbbf24);
      this.world.boulder.coreMaterial.emissiveIntensity = 1.45;
      this.world.klepsydra.waterMaterial.emissive.setHex(0xf59e0b);
    } else if (this.tapperPhase === 'jackpot_euphoria' || this.currentPhase === 'SUMMIT_REACHED') {
      this.world.boulder.coreMaterial.emissive.setHex(0xfef08a);
      this.world.boulder.coreMaterial.emissiveIntensity = 2.45;
      this.world.klepsydra.waterMaterial.emissive.setHex(0xfde047);
    } else if (this.currentPhase === 'SLIP_OCCURRED') {
      this.world.boulder.coreMaterial.emissive.setHex(0x64748b);
      this.world.boulder.coreMaterial.emissiveIntensity = 0.7;
      this.world.klepsydra.waterMaterial.emissive.setHex(0xef4444);
    } else {
      this.world.boulder.coreMaterial.emissive.setHex(
        this.chargePower > 0.65 ? 0xf59e0b : 0xd97706
      );
      this.world.boulder.coreMaterial.emissiveIntensity =
        0.95 + this.chargePower * 1.15 + Math.sin(this.elapsedSec * 2.2) * 0.2 + this.heavePulse * 0.6;
      this.world.klepsydra.waterMaterial.emissive.setHex(0x0284c7);
    }

    this.world.summitBrazierMat.emissiveIntensity =
      1.45 + Math.sin(this.elapsedSec * 3.1) * 0.35;
    for (let i = 0; i < this.world.brazierFlames.length; i++) {
      const flame = this.world.brazierFlames[i];
      const flicker = 0.88 + 0.22 * Math.sin(this.elapsedSec * 6.5 + i * 1.9);
      flame.scale.set(1.0, flicker, 1.0);
      flame.rotation.y = this.elapsedSec * 1.6 + i;
    }

    // Update pooled particles with tumble rotation & gravity
    let particlesDirty = false;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const slot = this.particles[i];
      if (!slot.active) continue;
      particlesDirty = true;
      slot.life += dt;
      if (slot.life >= slot.maxLife) {
        slot.active = false;
        this.scratchMatrix.makeScale(0, 0, 0);
        this.particleMesh.setMatrixAt(i, this.scratchMatrix);
        continue;
      }
      slot.vel.y -= slot.gravity * dt;
      slot.pos.addScaledVector(slot.vel, dt);
      slot.rot.x += slot.rotVel.x * dt;
      slot.rot.y += slot.rotVel.y * dt;
      slot.rot.z += slot.rotVel.z * dt;
      this.scratchQuat.setFromEuler(slot.rot);
      const shrink = (1 - slot.life / slot.maxLife) * slot.scale;
      this.scratchScale.set(shrink, shrink, shrink);
      this.scratchMatrix.compose(slot.pos, this.scratchQuat, this.scratchScale);
      this.particleMesh.setMatrixAt(i, this.scratchMatrix);
    }
    if (particlesDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }

    // Dynamic FOV kick based on motion phase
    const targetFov =
      this.tapperPhase === 'launching'
        ? 51
        : this.tapperPhase === 'teetering'
          ? 42
          : this.tapperPhase === 'jackpot_euphoria'
            ? 50
            : 46;
    const nextFov = this.isSoftwareGl
      ? targetFov
      : THREE.MathUtils.damp(this.camera.fov, targetFov, 6, dt);
    if (Math.abs(nextFov - this.camera.fov) > 0.02) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    if (!this.userOrbiting) {
      this.updateCameraChoreography(dt);
    } else {
      this.dampedCamPos.copy(this.camera.position);
      this.dampedLookAt.copy(this.controls.target);
    }

    // Non-destructive camera trauma shake layered over dampedCamPos
    if (this.cameraTrauma > 0) {
      this.cameraTrauma = Math.max(0, this.cameraTrauma - dt * 1.6);
      if (!this.userOrbiting) {
        const shake = this.cameraTrauma * this.cameraTrauma * 0.34;
        this.camera.position.set(
          this.dampedCamPos.x + Math.sin(this.elapsedSec * 41) * shake,
          this.dampedCamPos.y + Math.cos(this.elapsedSec * 37) * shake * 0.7,
          this.dampedCamPos.z + Math.sin(this.elapsedSec * 29) * shake * 0.5
        );
      }
    } else if (!this.userOrbiting) {
      this.camera.position.copy(this.dampedCamPos);
    }

    this.controls.update();

    if (this.needsContinuousMotion()) {
      this.settledTicks = 0;
    } else {
      this.settledTicks++;
    }
  }

  private updateAmbientEmbers(): void {
    this.scratchQuat.identity();
    for (let i = 0; i < AMBIENT_EMBER_COUNT; i++) {
      const e = this.embers[i];
      const cycle = ((this.elapsedSec * e.speedY + e.baseY) % 24);
      const x = e.baseX + Math.sin(this.elapsedSec * e.driftFreq + e.phase) * 1.6;
      const y = 0.8 + cycle;
      const z = e.baseZ + Math.cos(this.elapsedSec * e.driftFreq * 0.8 + e.phase) * 1.1;
      const fade = Math.sin((cycle / 24) * Math.PI);
      const s = e.scale * Math.max(0.15, fade);
      this.scratchPos.set(x, y, z);
      this.scratchScale.set(s, s, s);
      this.scratchMatrix.compose(this.scratchPos, this.scratchQuat, this.scratchScale);
      this.emberMesh.setMatrixAt(i, this.scratchMatrix);
    }
    this.emberMesh.instanceMatrix.needsUpdate = true;
  }

  private updateKlepsydraVisuals(): void {
    this.world.klepsydra.waterColumn.scale.y = this.currentWaterLevel;
    const waterTopY = 1.1 + 3.3 * this.currentWaterLevel;
    const dropPhase = (this.elapsedSec * 0.85) % 1;
    this.world.klepsydra.droplet.position.y = 5.0 - dropPhase * (5.0 - waterTopY);

    // Expanding surface ripple at the top of the water column when droplet strikes
    const ripplePhase = (dropPhase + 0.05) % 1;
    const rippleScale = 0.55 + ripplePhase * 2.4;
    this.world.klepsydra.rippleRing.position.y = waterTopY + 0.03;
    this.world.klepsydra.rippleRing.scale.set(rippleScale, rippleScale, 1);
    this.world.klepsydra.rippleMaterial.opacity = (1 - ripplePhase) * 0.65;

    // Spin astrolabe ring slowly
    this.world.klepsydra.ringHalo.rotation.z = this.elapsedSec * 0.55;
  }

  private updateShadowRig(): void {
    if (this.isSoftwareGl) return;
    const boulderPos = getSlopePointAtRatio(this.currentRatio, this.scratchPos);
    this.sunLight.target.position.lerp(boulderPos, 0.25);
    this.sunLight.position.set(
      this.sunLight.target.position.x - 8,
      this.sunLight.target.position.y + 30,
      this.sunLight.target.position.z + 20
    );
    this.sunLight.target.updateMatrixWorld();
  }

  private updateSummitTeasePebbles(): void {
    const showPebbles = this.tapperPhase === 'teetering';
    for (let i = 0; i < this.world.teasePebbles.length; i++) {
      const pebble = this.world.teasePebbles[i];
      pebble.visible = showPebbles;
      if (!showPebbles) continue;

      const phase = (this.teeterElapsed * 0.72 + i * 0.21) % 1;
      const x = SLOPE_END_X + 0.6 + phase * 6.8;
      const y = SLOPE_RISE + 0.9 + Math.sin(phase * Math.PI) * 0.5 - phase * phase * 8.4;
      const z = ((i % 3) - 1) * 1.15;
      pebble.position.set(x, y, z);
      pebble.rotation.set(phase * 6, phase * 4, phase * 8);
    }
  }

  private updateCraneDropRig(): void {
    if (this.tapperPhase === 'crane_drop') {
      const dropArc = Math.sin(this.craneProgress * Math.PI);
      this.world.crane.jibGroup.rotation.y = 0.08 * dropArc;
      const cableLen = 2.4 + dropArc * 6.8;
      this.world.crane.hoistCable.scale.y = cableLen;
      this.world.crane.hookGroup.position.y = -0.15 - cableLen;
      this.world.crane.pulleyWheel.rotation.x = this.craneProgress * Math.PI * 6;
      // Lower boulder gracefully into Sisyphus's hands from above
      const dropHeight = (1 - this.craneProgress) * 6.4;
      this.world.boulder.root.position.y = DECK_SURFACE_OFFSET + dropHeight;
      const shadowScale = 1 + dropHeight * 0.08;
      this.world.boulder.shadowDisc.position.y = 0.025 - dropHeight;
      this.world.boulder.shadowDisc.scale.setScalar(shadowScale);
    } else {
      this.world.crane.jibGroup.rotation.y = Math.sin(this.elapsedSec * 0.4) * 0.04;
      this.world.crane.hoistCable.scale.y = 2.5;
      this.world.crane.hookGroup.position.y = -2.65;
      this.world.boulder.shadowDisc.position.y = 0.025;
      this.world.boulder.shadowDisc.scale.setScalar(1);
    }
  }

  private updateMilestoneMarkers(): void {
    for (const marker of this.world.milestoneMarkers) {
      const broken = this.brokenMarkerSet.has(marker.ratio);
      if (broken) {
        marker.crystal.scale.set(0.24, 0.24, 0.24);
        marker.crystal.position.y = 0.96;
        marker.runeRing.position.y = 0.92;
        marker.runeRing.rotation.x = Math.PI / 2;
        marker.material.emissiveIntensity = 0.12;
      } else {
        const hoverY = 1.38 + Math.sin(this.elapsedSec * 2.4 + marker.ratio * 6) * 0.08;
        marker.crystal.scale.set(0.85, 1.35, 0.85);
        marker.crystal.position.y = hoverY;
        marker.crystal.rotation.y = this.elapsedSec * 0.95 + marker.ratio * 3;
        marker.runeRing.position.y = hoverY;
        marker.runeRing.rotation.x = Math.PI * 0.38;
        marker.runeRing.rotation.z = -this.elapsedSec * 1.15 + marker.ratio * 4;
        marker.material.emissiveIntensity = 1.35;
      }
    }
  }

  private positionActorsAtRatio(ratio: number, dt = 0.016): void {
    const teeterJitter =
      this.tapperPhase === 'teetering' ? Math.sin(this.elapsedSec * 16) * 0.14 : 0;
    const slopePt = getSlopePointAtRatio(ratio, this.scratchPos);
    this.world.boulder.root.position.set(slopePt.x + teeterJitter, slopePt.y, slopePt.z);
    this.world.boulder.root.rotation.z =
      ratio > 1 ? SLOPE_ANGLE - (ratio - 1) * 2.8 : SLOPE_ANGLE;
    this.world.boulder.stoneGroup.rotation.z =
      this.boulderSpinAngle + teeterJitter * 0.4;

    const sisyphusRatio = Math.min(0.97, ratio);
    const sPt = getSlopePointAtRatio(sisyphusRatio, this.scratchSisyphusPos);
    const backOffset = 2.6;
    const sisyphusX = sPt.x - Math.cos(SLOPE_ANGLE) * backOffset;
    const rawSisyphusY = sPt.y - Math.sin(SLOPE_ANGLE) * backOffset;
    const onSlope = sisyphusX >= SLOPE_START_X;
    this.world.sisyphus.root.position.set(
      sisyphusX,
      onSlope ? rawSisyphusY : DECK_SURFACE_OFFSET,
      0
    );

    const rig = this.world.sisyphus;
    if (this.tapperPhase === 'jackpot_euphoria') {
      rig.root.rotation.z = 0;
      rig.torsoPivot.rotation.z = THREE.MathUtils.damp(rig.torsoPivot.rotation.z, -0.05, 8, dt);
      rig.headPivot.rotation.z = 0.12;
      const cheer = Math.sin(this.elapsedSec * 6.5) * 0.22;
      rig.leftShoulderPivot.rotation.z = 0.32 + cheer;
      rig.rightShoulderPivot.rotation.z = 0.32 - cheer;
      rig.leftHipPivot.rotation.z = -0.14;
      rig.rightHipPivot.rotation.z = 0.14;
      rig.cloakPivot.rotation.z = 0.72 + Math.sin(this.elapsedSec * 5.2) * 0.18;
      rig.bodyGroup.position.set(0, Math.abs(Math.sin(this.elapsedSec * 4.5)) * 0.08, 0);
      return;
    }

    const stanceLean =
      this.tapperStance === 'low_drive'
        ? 0.22
        : this.tapperStance === 'high_lean'
          ? -0.05
          : 0.08;
    const chargeCoil = this.chargePower * 0.22;
    const heaveLean = this.heavePulse * 0.24 + chargeCoil;
    const targetRootRot = (onSlope ? SLOPE_ANGLE * 0.35 : 0.08) - heaveLean - stanceLean * 0.35;
    rig.root.rotation.z = THREE.MathUtils.damp(rig.root.rotation.z, targetRootRot, 14, dt);

    const strideAmp =
      this.tapperPhase === 'launching'
        ? 0.52
        : this.isPushing
          ? 0.38
          : 0.14;
    const stride = Math.sin(this.stridePhase) * strideAmp;
    rig.leftHipPivot.rotation.z = -0.18 + stride - chargeCoil * 0.35;
    rig.rightHipPivot.rotation.z = 0.22 - stride + chargeCoil * 0.35;

    const pushHeave =
      this.tapperPhase === 'teetering'
        ? Math.sin(this.elapsedSec * 18) * 0.07
        : this.isPushing
          ? Math.sin(this.elapsedSec * 12) * 0.07
          : Math.sin(this.elapsedSec * 1.8) * 0.02;

    rig.torsoPivot.rotation.z = -0.34 - heaveLean * 0.45 - Math.abs(stride) * 0.12;
    rig.headPivot.rotation.z = 0.18 + chargeCoil * 0.2;
    rig.cloakPivot.rotation.z =
      0.56 + chargeCoil * 0.4 + Math.sin(this.elapsedSec * 3.8 + this.stridePhase * 0.5) * 0.12;
    rig.bodyGroup.position.set(
      this.heavePulse * 0.24 + chargeCoil * 0.28,
      pushHeave - this.heavePulse * 0.06 - chargeCoil * 0.18,
      0
    );
    rig.leftShoulderPivot.rotation.z =
      -1.02 + pushHeave * 0.8 - this.heavePulse * 0.32 - chargeCoil * 0.48;
    rig.rightShoulderPivot.rotation.z =
      -1.02 - pushHeave * 0.8 - this.heavePulse * 0.32 - chargeCoil * 0.48;
  }

  private computePresetTargets(): void {
    const boulderPos = getSlopePointAtRatio(this.currentRatio, this.scratchPos);

    if (this.isTitleMode) {
      this.scratchLook.set(-16.5, 4.4, -1.8);
      const orbitOffset = this.isSoftwareGl ? 0 : Math.sin(this.elapsedSec * 0.25) * 1.8;
      this.scratchDesiredCam.set(-19 + orbitOffset, 10.2, 20.5);
      return;
    }

    if (this.tapperPhase === 'teetering') {
      this.scratchLook.set(SLOPE_END_X + 0.2, SLOPE_RISE + 1.4, 0);
      this.scratchDesiredCam.set(SLOPE_END_X - 5.2, SLOPE_RISE + 3.4, 9.2);
      return;
    }

    if (this.tapperPhase === 'jackpot_euphoria') {
      this.scratchLook.set(SLOPE_END_X + 10.5, 10.5, 0);
      this.scratchDesiredCam.set(SLOPE_END_X + 11.0, 24.5, 42.0);
      return;
    }

    if (this.tapperPhase === 'crane_drop') {
      this.scratchLook.set(SLOPE_START_X + 0.5, 4.2, -1.2);
      this.scratchDesiredCam.set(SLOPE_START_X - 8.5, 8.8, 13.5);
      return;
    }

    switch (this.cameraPreset) {
      case 'summit':
        this.scratchLook.set(22, 23.5, 0);
        this.scratchDesiredCam.set(8, 29, 17);
        break;
      case 'klepsydra':
        this.scratchLook.set(-17.5, 4.2, -6.8);
        this.scratchDesiredCam.set(-10.5, 7.6, 6.5);
        break;
      case 'overview':
        this.scratchLook.set(0, 9.5, 0);
        this.scratchDesiredCam.set(-6, 22, 42);
        break;
      case 'follow':
      default:
        this.scratchLook.set(boulderPos.x + 0.5, boulderPos.y + 2.2, -1.0);
        this.scratchDesiredCam.set(
          boulderPos.x - 10.5,
          boulderPos.y + 6.4,
          16.8
        );
        break;
    }
    const desiredMinY = Math.max(1.8, (this.scratchDesiredCam.x + 21) * 0.32);
    if (this.scratchDesiredCam.y < desiredMinY) {
      this.scratchDesiredCam.y = desiredMinY;
    }
  }

  private applyCameraPresetImmediate(preset: CameraPreset): void {
    this.cameraPreset = preset;
    this.computePresetTargets();
    this.dampedCamPos.copy(this.scratchDesiredCam);
    this.dampedLookAt.copy(this.scratchLook);
    this.camera.position.copy(this.dampedCamPos);
    this.controls.target.copy(this.dampedLookAt);
    this.controls.update();
  }

  private updateCameraChoreography(dt: number): void {
    this.computePresetTargets();
    const alpha = this.isSoftwareGl ? 0.88 : 1 - Math.exp(-3.8 * dt);
    this.dampedCamPos.lerp(this.scratchDesiredCam, alpha);
    this.dampedLookAt.lerp(this.scratchLook, alpha);

    if (
      this.isSoftwareGl &&
      this.dampedCamPos.distanceTo(this.scratchDesiredCam) < 0.65
    ) {
      this.dampedCamPos.copy(this.scratchDesiredCam);
      this.dampedLookAt.copy(this.scratchLook);
    }

    if (this.tapperPhase !== 'jackpot_euphoria') {
      const clampedX = Math.min(this.dampedCamPos.x, SLOPE_END_X);
      const minY = Math.max(1.8, (clampedX + 21) * 0.32);
      if (this.dampedCamPos.y < minY) {
        this.dampedCamPos.y = minY;
      }
    }
    this.controls.target.copy(this.dampedLookAt);
  }

  private renderFrame(): void {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
  }

  private stopLoops(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.softwareTimerId !== null) {
      clearTimeout(this.softwareTimerId);
      this.softwareTimerId = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoops();
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.onContextRestored
    );
    this.controls.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.emberGeo.dispose();
    this.emberMat.dispose();
    this.world.disposables.geometries.forEach((g) => g.dispose());
    this.world.disposables.materials.forEach((m) => m.dispose());
    this.world.disposables.textures.forEach((t) => t.dispose());
    this.envRT.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
