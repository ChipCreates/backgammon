/**
 * TableScene — the imperative Three.js driver behind <BoardScene/>.
 *
 * Plain Three.js + OrbitControls (no R3F): React only owns the container, the
 * loading/error overlay and the data-* test hooks. Everything board-related is
 * derived from the runtime manifest; interaction is purely analytic (math
 * ray/plane + AABB picking, never mesh raycasting — .rules §15).
 *
 * Input model (docs §5):
 *   - click vs drag: pointer travel ≤ 7 CSS px (and not part of a multi-touch)
 *   - legal source → onSelect(source); same source again → onSelect(null)
 *   - with a selection, a legal destination → onMove(matching MoveDto)
 *   - destinations beat sources; a legal bear-off is emitted when the
 *     highlighted off tray is clicked (same onMove path as point moves)
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  barStackPositions,
  barTopSpot,
  buildLayout,
  computePresetPose,
  cubeNeedsRail,
  landingSpot,
  offStackPositions,
  pointToColumn,
  pointStackPositions,
  stackTopSpot,
  type Layout,
} from './layout';
import {
  DEFAULT_MANIFEST,
  normalizeManifest,
  sceneBaseUrl,
  type RawManifest,
  type SceneManifest,
} from './manifest';
import { MaterialLibrary } from './materials';
import {
  extractPiece,
  instanceFromTemplate,
  loadGlb,
  prepareBoard,
  templateFromMesh,
  type PieceTemplate,
} from './assets';
import {
  buildFallbackBoard,
  buildFallbackChecker,
  buildFallbackCube,
  buildFallbackDie,
  buildOffTray,
  makeContactShadowTexture,
  makeFallbackLinenTexture,
  makePoolTexture,
} from './fallback';
import { buildHighlightKit, type HighlightKit } from './highlights';
import { cubeFaceKey, dieFaceKey, topFaceQuaternion } from './faces';
import {
  detectHardware,
  hardwareQuality,
  pixelRatioCap,
  readRendererIdentity,
  reconcileHardware,
  shadowMapSize,
  type HardwareProfile,
  type HardwareQuality,
} from '../platform/hardware';
import {
  countsFromPosition,
  resolvePick,
  type PickCounts,
  type PickTarget,
} from './picking';
import {
  computeHighlights,
  resolveClick,
  sideCount,
  type HighlightState,
} from './selection';
import type { BoardSceneState, CameraPreset, LocationDto, MoveDto } from './types';
import {
  AdaptiveQualityMonitor,
  highlightPulseMs,
  type AdaptiveQualityState,
} from '../platform/adaptiveQuality';

export interface TableSceneCalls {
  onReady: () => void;
  onError: (message: string) => void;
  onSelect: (from: LocationDto | null) => void;
  onMove: (move: MoveDto) => void;
  /** Effective hardware profile (probe reconciled with the real renderer). */
  onHardware?: (profile: HardwareProfile) => void;
  /** Initial measurement state and any adaptive quality reduction. */
  onAdaptiveQuality?: (state: AdaptiveQualityState) => void;
}

/** Minimal typing for the WebGL2 timer-query extension (not in lib.dom). */
interface DisjointTimerQueryExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/** Minimal Battery Status API shape (not in lib.dom). */
interface BatteryLike {
  readonly charging: boolean;
  readonly level: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface TableSceneOptions {
  calls: TableSceneCalls;
  state: BoardSceneState;
  /** Base URL ending in `3d/`; defaults to the Vite base + `<base>/3d/`. */
  baseUrl?: string;
}

const CLICK_SLOP_PX = 7;
const CLICK_MAX_MS = 700;
const CAMERA_ANIM_MS = 260;
const ROLL_MS = 760;
const CUBE_ANIM_MS = 280;
const CUBE_YAW = 0.2;
const DIE_YAWS = [-0.34, 0.42] as const;
/** Faces shown on the two resting dice before the first roll (decorative). */
const DECORATIVE_DICE = [3, 5] as const;
const EXPOSURE = 1.16;

interface Placement {
  scale: number;
  offX: number;
  offY: number;
  offZ: number;
  halfHeight: number;
  radius: number;
}

interface DieAnim {
  mesh: THREE.Object3D;
  start: THREE.Vector3;
  end: THREE.Vector3;
  startQuat: THREE.Quaternion;
  targetQuat: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  hop: number;
  t0: number;
  dur: number;
}

interface CubeAnim {
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  dur: number;
}

interface CameraAnim {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromFov: number;
  toFov: number;
  t0: number;
}

interface CheckerSlot {
  x: number;
  y: number;
  z: number;
  zone: 'point' | 'bar' | 'off';
}

interface CheckerAnim {
  mesh: THREE.Object3D;
  start: THREE.Vector3;
  end: THREE.Vector3;
  lift: number;
  zone: CheckerSlot['zone'];
  t0: number;
  dur: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(u: number): number {
  const k = 1 - u;
  return 1 - k * k * k;
}

/** Small deterministic PRNG for roll choreography (never used for gameplay). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickKey(target: PickTarget): string {
  return target.kind === 'point' ? `p${target.point}` : target.kind;
}

function positionKey(p: BoardSceneState['position']): string {
  return `${p.points.join(',')}|${p.bar.join(',')}|${p.off.join(',')}|${p.to_move}`;
}

function centredPlacement(t: PieceTemplate): Placement {
  const c = new THREE.Vector3();
  t.bbox.getCenter(c);
  return {
    scale: 1,
    offX: -c.x,
    offY: -c.y,
    offZ: -c.z,
    halfHeight: t.halfHeight,
    radius: t.radius,
  };
}

function checkerPlacement(t: PieceTemplate, desiredRadius: number): Placement {
  const ratio = desiredRadius / Math.max(1e-6, t.radius);
  const scale = Math.abs(ratio - 1) > 0.04 ? ratio : 1;
  const c = new THREE.Vector3();
  t.bbox.getCenter(c);
  return {
    scale,
    offX: -c.x * scale,
    offY: -t.bbox.min.y * scale,
    offZ: -c.z * scale,
    halfHeight: t.halfHeight * scale,
    radius: t.radius * scale,
  };
}

export class TableScene {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly calls: TableSceneCalls;
  private readonly baseUrl: string;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private envRT: THREE.WebGLRenderTarget | null = null;
  private keyLight: THREE.DirectionalLight | null = null;

  private manifest: SceneManifest = DEFAULT_MANIFEST;
  private layout: Layout = buildLayout(DEFAULT_MANIFEST);
  private materials: MaterialLibrary | null = null;
  private highlights: HighlightKit | null = null;
  private highlightsModel: HighlightState = {
    sources: [],
    destinations: [],
    barSource: false,
    barSelected: false,
    selectedPoint: null,
    offAvailable: false,
    offPlayer: null,
  };
  private readonly sourceSet = new Set<number>();
  private readonly destSet = new Set<number>();

  private readonly whiteCheckers: THREE.Object3D[] = [];
  private readonly blackCheckers: THREE.Object3D[] = [];
  private checkerAnims: CheckerAnim[] = [];
  private reduceMotion = false;
  private whitePlacement: Placement = { scale: 1, offX: 0, offY: 0, offZ: 0, halfHeight: 0.15, radius: 0.36 };
  private blackPlacement: Placement = { scale: 1, offX: 0, offY: 0, offZ: 0, halfHeight: 0.15, radius: 0.36 };
  private readonly dieMeshes: THREE.Object3D[] = [];
  private diePlacement: Placement = { scale: 1, offX: 0, offY: 0, offZ: 0, halfHeight: 0.23, radius: 0.23 };
  private cubeMesh: THREE.Object3D | null = null;
  private trayGroup: THREE.Group | null = null;
  private cubePlacement: Placement = { scale: 1, offX: 0, offY: 0, offZ: 0, halfHeight: 0.28, radius: 0.28 };
  private readonly dieAnims: (DieAnim | null)[] = [null, null];
  private cubeAnim: CubeAnim | null = null;
  private cubeTarget = new THREE.Vector3();
  private cubeInstant = true;

  private state: BoardSceneState;
  private built = false;
  private pendingReady = false;
  private readySignalled = false;
  private disposed = false;

  private lastPositionKey = '';
  private lastNonce: number | null = null;
  private lastDiceKey = '';
  private lastCameraPreset: CameraPreset | null = null;
  private lastShadows = true;
  private lastTone = true;
  private lastInteractive = true;

  private cameraAnim: CameraAnim | null = null;

  private counts: PickCounts = { points: [], bar: [0, 0], off: [0, 0] };
  private hover: PickTarget = { kind: 'none' };
  private pointerDown: { id: number; x: number; y: number; t: number } | null = null;
  private readonly activePointers = new Set<number>();
  private multiTouch = false;
  private dragging = false;

  private raf = 0;
  private resizeObserver: ResizeObserver | null = null;

  // On-demand rendering + cached shadow map (big wins on software WebGL and
  // battery on real devices; visual output is unchanged).
  private dirty = true;
  private shadowDirty = true;
  private lastPulseAt = 0;
  private pulseFrozen = false;
  private emaRenderMs = 0;
  private renders = 0;
  private readonly hardware: HardwareProfile;
  private readonly quality: HardwareQuality;
  private readonly softwareQuality: boolean;
  // Adaptive quality: real animation frame pacing + GPU timer queries.
  private readonly adaptive = new AdaptiveQualityMonitor();
  private adaptiveReduced = false;
  private lastPerfFrameAt: number | null = null;
  private readonly gl: WebGL2RenderingContext;
  private readonly gpuTimerExt: DisjointTimerQueryExt | null;
  private pendingGpuQuery: WebGLQuery | null = null;
  private lowPower = false;
  private batteryCleanup: (() => void) | null = null;
  private readonly lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  private readonly lastCamQuat = new THREE.Quaternion(NaN, NaN, NaN, NaN);
  private lastCamFov = -1;

  // Scratch objects for the render loop (no per-frame allocations).
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQ1 = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();

  constructor(container: HTMLElement, options: TableSceneOptions) {
    this.container = container;
    this.calls = options.calls;
    this.state = options.state;
    this.baseUrl =
      options.baseUrl ?? sceneBaseUrl(document.baseURI, import.meta.env.BASE_URL ?? './');

    const canvas = document.createElement('canvas');
    canvas.className = 'tv3d-canvas';
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    canvas.style.outline = 'none';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      '3D backgammon table. Select a highlighted point or checker, then a highlighted destination to move. Bear-off is available from the game controls.',
    );
    container.insertBefore(canvas, container.firstChild);
    this.canvas = canvas;

    // Probe hardware BEFORE the real context: the result decides the quality
    // tier (and the shared probe cache means the UI gets the same answer).
    // The real renderer always asks for the high-performance GPU and never
    // sets failIfMajorPerformanceCaveat, so a software fallback can still run.
    const probe = detectHardware();
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        stencil: false,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      canvas.remove();
      throw error;
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.renderer.shadowMap.enabled = true;
    // r187 removed PCFSoftShadowMap; PCFShadowMap + shadow.radius is its soft-PCF
    // replacement (docs §5 asks for "PCFSoft shadows (2048)").
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // The shadow map only changes when pieces move, so cache it between updates.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setClearColor(0x070a08, 1);

    // Reconcile the pre-construction probe with the renderer that was actually
    // created: if the REAL context names a software rasteriser, trust it and
    // degrade to software quality even if the probe said hardware.
    const identity = readRendererIdentity(this.renderer.getContext());
    this.hardware = reconcileHardware(probe, identity.renderer, identity.vendor);
    this.quality = hardwareQuality(this.hardware);
    this.softwareQuality = this.quality === 'software';
    this.gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.gpuTimerExt = this.softwareQuality
      ? null
      : (this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null);
    this.calls.onHardware?.(this.hardware);
    this.calls.onAdaptiveQuality?.(this.adaptive.state());

    this.scene.background = new THREE.Color(0x070a08);
    this.scene.fog = new THREE.FogExp2(0x070a08, 0.0042);

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 500);
    this.camera.position.set(0, 12, 20);

    this.controls = this.createControls(new THREE.Vector3(0, 0.4, 0), false);

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(container);
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.updateSize();

    this.raf = requestAnimationFrame(this.tick);
    void this.boot();
    void this.watchBattery();
  }

  /** Treat a low, discharging battery as low power; optional and browser-dependent. */
  private async watchBattery(): Promise<void> {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    if (typeof nav.getBattery !== 'function') return;
    try {
      const battery = await nav.getBattery();
      if (this.disposed) return;
      const update = (): void => {
        this.lowPower = !battery.charging && battery.level <= 0.2;
      };
      update();
      battery.addEventListener?.('chargingchange', update);
      battery.addEventListener?.('levelchange', update);
      this.batteryCleanup = () => {
        battery.removeEventListener?.('chargingchange', update);
        battery.removeEventListener?.('levelchange', update);
      };
    } catch {
      // Battery Status API is optional; ignore unavailable/denied.
    }
  }

  /**
   * OrbitControls with our limits. Damping is disabled on software WebGL and
   * after an adaptive reduction so a drag cannot leave a long low-fps inertial
   * tail; full-quality hardware keeps inertia.
   */
  private createControls(target: THREE.Vector3, enabled: boolean): OrbitControls {
    const controls = new OrbitControls(this.camera, this.canvas);
    controls.enableDamping = !this.softwareQuality && !this.adaptiveReduced && !this.reduceMotion;
    controls.dampingFactor = 0.085;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.65;
    controls.enablePan = false;
    controls.minPolarAngle = 0.03;
    controls.maxPolarAngle = 1.46;
    controls.minDistance = 4;
    controls.maxDistance = 80;
    controls.target.copy(target);
    controls.enabled = enabled;
    controls.addEventListener('start', this.onControlStart);
    controls.addEventListener('end', this.onControlEnd);
    if (enabled) controls.update();
    return controls;
  }

  /**
   * Swap in fresh OrbitControls for a preset transition. This clears any
   * residual orbit damping so a preset always lands exactly on its fitted
   * pose (and a slow renderer is not kept busy by inertia).
   */
  private replaceControls(target: THREE.Vector3, enabled: boolean): void {
    const old = this.controls;
    old.removeEventListener('start', this.onControlStart);
    old.removeEventListener('end', this.onControlEnd);
    old.dispose();
    this.controls = this.createControls(target, enabled);
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  setState(next: BoardSceneState): void {
    if (this.disposed) return;
    this.state = next;
    if (!this.built) return;
    this.applyState(next, false);
  }

  /** DEV-only helper for deterministic click tests: world → canvas CSS px. */
  debugProject(world: { x: number; y: number; z: number }): { x: number; y: number } {
    const v = this.tmpV1.set(world.x, world.y, world.z).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
    };
  }

  /** DEV-only: current layout (manifest-derived) for test assertions. */
  debugLayout(): Layout {
    return this.layout;
  }

  /** DEV-only: render-loop counters for performance measurements. */
  debugStats(): {
    renders: number;
    emaRenderMs: number;
    frameMs: number | null;
    gpuMs: number | null;
    adaptive: string;
    gpuTimer: boolean;
    focused: boolean;
    lowPower: boolean;
    pulseMs: number;
    dirty: boolean;
    software: boolean;
    quality: HardwareQuality;
    pointer: [number, number, number];
  } {
    return {
      renders: this.renders,
      emaRenderMs: Number(this.emaRenderMs.toFixed(2)),
      frameMs: this.adaptive.frameAverageMs,
      gpuMs: this.adaptive.gpuAverageMs,
      adaptive: this.adaptive.mode,
      gpuTimer: this.gpuTimerExt !== null,
      focused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
      lowPower: this.lowPower,
      pulseMs: highlightPulseMs(
        typeof document.hasFocus === 'function' ? document.hasFocus() : true,
        this.lowPower,
      ),
      dirty: this.dirty,
      software: this.softwareQuality,
      quality: this.quality,
      pointer: [
        Number(this.camera.position.x.toFixed(2)),
        Number(this.camera.position.y.toFixed(2)),
        Number(this.camera.position.z.toFixed(2)),
      ],
    };
  }

  /** DEV-only: which manifest die face is currently pointing straight up. */
  debugDiceTopFaces(): string[] {
    return this.dieMeshes.map((mesh) => {
      let best = '';
      let bestY = -Infinity;
      for (const [face, n] of Object.entries(this.manifest.die.faceNormals)) {
        const y = new THREE.Vector3(n[0], n[1], n[2]).applyQuaternion(mesh.quaternion).y;
        if (y > bestY) {
          bestY = y;
          best = face;
        }
      }
      return best;
    });
  }

  /** DEV-only: which manifest cube face is currently pointing straight up. */
  debugCubeTopFace(): string {
    if (this.cubeMesh === null) return '';
    let best = '';
    let bestY = -Infinity;
    for (const [face, n] of Object.entries(this.manifest.cube.faceNormals)) {
      const y = new THREE.Vector3(n[0], n[1], n[2]).applyQuaternion(this.cubeMesh.quaternion).y;
      if (y > bestY) {
        bestY = y;
        best = face;
      }
    }
    return best;
  }

  /**
   * DEV-only: screen position of a point for click tests.
   *  - 'top': the top of its stack (source ring spot) or the plate if empty
   *  - 'landing': where a checker would land (destination ring spot)
   *  - 'base': the outer middle of the point plate
   */
  debugPointScreen(point: number, mode: 'top' | 'landing' | 'base' = 'top'): { x: number; y: number } {
    const { layout } = this;
    const mover = this.state.position.to_move;
    const own = sideCount(this.state.position, point, mover);
    let world: { x: number; y: number; z: number };
    if (mode === 'landing' && this.destSet.has(point)) {
      world = landingSpot(layout, point, own);
    } else if (mode === 'landing') {
      world = landingSpot(layout, point, own);
    } else if (mode === 'base') {
      const { row, col } = pointToColumn(point);
      world = {
        x: layout.columnsX[col],
        y: layout.baseY,
        z: (row === 'top' ? -1 : 1) * Math.max(layout.tipZ + 0.5, 1.2),
      };
    } else if (own > 0) {
      world = stackTopSpot(layout, point, own);
    } else {
      const { row, col } = pointToColumn(point);
      world = {
        x: layout.columnsX[col],
        y: layout.baseY,
        z: (row === 'top' ? -1 : 1) * 2.4,
      };
    }
    return this.debugProject(world);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.batteryCleanup?.();
    this.batteryCleanup = null;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.controls.removeEventListener('start', this.onControlStart);
    this.controls.removeEventListener('end', this.onControlEnd);
    this.controls.dispose();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);

    // Dispose GPU resources reachable from the scene graph.
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry !== undefined) geometries.add(mesh.geometry);
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        if (m === undefined || m === null) continue;
        materials.add(m);
        for (const value of Object.values(m as unknown as Record<string, unknown>)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    this.highlights?.dispose();
    this.highlights = null;
    this.materials?.dispose();
    this.envRT?.dispose();
    this.envRT = null;
    this.scene.environment = null;
    this.renderer.dispose();
    this.canvas.remove();
  }

  /* ---------------------------------------------------------------- */
  /* Boot + asset loading                                              */
  /* ---------------------------------------------------------------- */

  private async boot(): Promise<void> {
    try {
      let raw: RawManifest | null = null;
      try {
        const response = await fetch(`${this.baseUrl}manifest.json`, { cache: 'no-store' });
        if (response.ok) {
          const json: unknown = await response.json();
          if (json !== null && typeof json === 'object' && !Array.isArray(json)) {
            raw = json as RawManifest;
          }
        }
      } catch {
        raw = null;
      }
      if (this.disposed) return;

      this.manifest = normalizeManifest(raw);
      this.layout = buildLayout(this.manifest);
      const materialLib = new MaterialLibrary(
        this.manifest,
        this.baseUrl,
        this.renderer.capabilities.getMaxAnisotropy(),
      );
      this.materials = materialLib;

      const boardPromise: Promise<GLTF | null> = this.manifest.hasManifest
        ? loadGlb(`${this.baseUrl}${this.manifest.files.board}`)
        : Promise.resolve(null);
      const piecesPromise: Promise<GLTF | null> = this.manifest.hasManifest
        ? loadGlb(`${this.baseUrl}${this.manifest.files.pieces}`)
        : Promise.resolve(null);
      const [, boardGltf, piecesGltf] = await Promise.all([
        materialLib.load(),
        boardPromise,
        piecesPromise,
      ]);
      if (this.disposed) return;

      this.buildWorld(materialLib, boardGltf, piecesGltf);
      this.built = true;
      this.applyState(this.state, true);
      this.pendingReady = true;
    } catch (error) {
      this.fail(
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'The 3D table could not be built.',
      );
    }
  }

  private fail(message: string): void {
    if (this.disposed) return;
    cancelAnimationFrame(this.raf);
    this.calls.onError(message);
  }

  private buildWorld(
    materialLib: MaterialLibrary,
    boardGltf: GLTF | null,
    piecesGltf: GLTF | null,
  ): void {
    const { scene, layout } = this;

    // Studio environment (procedural — no external HDRI).
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      const rt = pmrem.fromScene(room, 0.04);
      this.envRT = rt;
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.62;
      room.dispose();
      pmrem.dispose();
    } catch {
      // Without PMREM the direct lights still light the table.
    }

    this.setupLights();

    // --- Table linen, light pool and contact shadow -------------------
    const linen = materialLib.linen !== null ? materialLib.linen.clone() : makeFallbackLinenTexture();
    linen.wrapS = THREE.RepeatWrapping;
    linen.wrapT = THREE.RepeatWrapping;
    linen.repeat.set(18, 18);
    linen.flipY = false;
    linen.needsUpdate = true;
    const tableMat = new THREE.MeshStandardMaterial({
      name: 'TableLinenRuntime',
      map: linen,
      color: new THREE.Color(0.48, 0.46, 0.43),
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.35,
    });
    const table = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), tableMat);
    table.rotation.x = -Math.PI / 2;
    table.position.set(layout.fit.targetX, 0, 0);
    table.receiveShadow = true;
    table.name = 'TableLinen';
    scene.add(table);

    const poolTex = makePoolTexture();
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(31, 22),
      new THREE.MeshBasicMaterial({
        map: poolTex,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(layout.fit.targetX, 0.002, 0.2);
    pool.renderOrder = 1;
    pool.name = 'LightPool';
    scene.add(pool);

    const contactTex = makeContactShadowTexture();
    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(25, 19),
      new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0.55, 0.003, 0);
    contact.renderOrder = 2;
    contact.name = 'ContactShadow';
    scene.add(contact);

    // --- Off rack (procedural; hidden while nothing is off) -----------
    const tray = buildOffTray(layout, materialLib);
    tray.visible = false;
    this.trayGroup = tray;
    scene.add(tray);

    // --- Board (Blender GLB, else fallback) ---------------------------
    let board: THREE.Object3D | null = null;
    if (boardGltf !== null) {
      try {
        const prepared = prepareBoard(boardGltf.scene, materialLib);
        if (prepared.meshNames.length > 0) board = prepared.root;
      } catch {
        board = null;
      }
    }
    if (board === null) {
      board = buildFallbackBoard(layout, materialLib);
    }
    board.name = board.name.length > 0 ? board.name : 'Board';
    scene.add(board);

    // --- Pieces -------------------------------------------------------
    const fallbackCheckerTemplate = (name: 'CheckerLight' | 'CheckerDark'): PieceTemplate | null => {
      const mat = materialLib.get(name);
      if (mat === null) return null;
      return templateFromMesh(buildFallbackChecker(layout, mat), true);
    };
    let lightTemplate: PieceTemplate | null = null;
    let darkTemplate: PieceTemplate | null = null;
    let dieTemplate: PieceTemplate | null = null;
    let cubeTemplate: PieceTemplate | null = null;
    if (piecesGltf !== null) {
      lightTemplate = extractPiece(piecesGltf.scene, 'Checker_Light', materialLib);
      darkTemplate = extractPiece(piecesGltf.scene, 'Checker_Dark', materialLib);
      dieTemplate = extractPiece(piecesGltf.scene, 'Die', materialLib);
      cubeTemplate = extractPiece(piecesGltf.scene, 'DoublingCube', materialLib);
    }
    if (lightTemplate === null) lightTemplate = fallbackCheckerTemplate('CheckerLight');
    if (darkTemplate === null) darkTemplate = fallbackCheckerTemplate('CheckerDark');
    if (dieTemplate === null) dieTemplate = templateFromMesh(buildFallbackDie(layout), true);
    if (cubeTemplate === null) cubeTemplate = templateFromMesh(buildFallbackCube(layout), true);

    if (lightTemplate !== null) {
      this.whitePlacement = checkerPlacement(lightTemplate, layout.checkerRadius);
      for (let i = 0; i < 15; i += 1) {
        const mesh = instanceFromTemplate(lightTemplate);
        mesh.visible = false;
        mesh.name = `CheckerLight_${i}`;
        this.whiteCheckers.push(mesh);
        scene.add(mesh);
      }
    }
    if (darkTemplate !== null) {
      this.blackPlacement = checkerPlacement(darkTemplate, layout.checkerRadius);
      for (let i = 0; i < 15; i += 1) {
        const mesh = instanceFromTemplate(darkTemplate);
        mesh.visible = false;
        mesh.name = `CheckerDark_${i}`;
        this.blackCheckers.push(mesh);
        scene.add(mesh);
      }
    }
    if (dieTemplate !== null) {
      this.diePlacement = centredPlacement(dieTemplate);
      for (let i = 0; i < 2; i += 1) {
        const mesh = instanceFromTemplate(dieTemplate);
        mesh.name = `Die_${i}`;
        this.dieMeshes.push(mesh);
        scene.add(mesh);
      }
    }
    if (cubeTemplate !== null) {
      this.cubePlacement = centredPlacement(cubeTemplate);
      const mesh = instanceFromTemplate(cubeTemplate);
      mesh.name = 'DoublingCube';
      this.cubeMesh = mesh;
      scene.add(mesh);
    }

    // --- Highlights ---------------------------------------------------
    this.highlights?.dispose();
    this.highlights = buildHighlightKit(layout);
    scene.add(this.highlights.group);

    // Toggles that were set while loading.
    this.lastShadows = this.state.shadows ?? true;
    this.lastTone = this.state.toneMapping ?? true;
    this.renderer.shadowMap.enabled = this.lastShadows;
    if (this.keyLight !== null) this.keyLight.castShadow = this.lastShadows;
    this.renderer.toneMapping = this.lastTone ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = this.lastTone ? EXPOSURE : 0.92;
    this.lastInteractive = this.state.interactive;

    this.updateSize();
  }

  private setupLights(): void {
    const key = new THREE.DirectionalLight(0xfff3e6, 4.3);
    key.position.set(-7.0, 13.0, 9.5);
    key.target.position.set(0.3, 0.15, -0.2);
    key.castShadow = true;
    const shadowSize = this.shadowSize();
    key.shadow.mapSize.set(shadowSize, shadowSize);
    key.shadow.camera.left = -11.5;
    key.shadow.camera.right = 11.5;
    key.shadow.camera.top = 9.5;
    key.shadow.camera.bottom = -9.5;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 42;
    key.shadow.bias = -0.00035;
    key.shadow.normalBias = 0.022;
    key.shadow.radius = 4;
    this.scene.add(key);
    this.scene.add(key.target);
    this.keyLight = key;

    const fill = new THREE.DirectionalLight(0xb7d6c8, 0.7);
    fill.position.set(9, 6.5, -7.5);
    fill.target.position.set(0.4, 0.3, 0);
    this.scene.add(fill);
    this.scene.add(fill.target);

    // Warm back-left rim to pick out the far rail and the checkers' turned rims.
    const rim = new THREE.DirectionalLight(0xffe4c2, 0.8);
    rim.position.set(-7.5, 7.5, -10);
    rim.target.position.set(0.2, 0.5, 0);
    this.scene.add(rim);
    this.scene.add(rim.target);

    // Cool front fill so the near rail and front-facing case sides read as
    // mid-brown walnut instead of falling into shadow.
    const front = new THREE.DirectionalLight(0xcfe0ea, 0.28);
    front.position.set(7.5, 5, 12);
    front.target.position.set(0.2, 0.3, 0);
    this.scene.add(front);
    this.scene.add(front.target);
  }

  /* ---------------------------------------------------------------- */
  /* State application                                                 */
  /* ---------------------------------------------------------------- */

  private applyState(next: BoardSceneState, initial: boolean): void {
    this.state = next;
    this.reduceMotion = next.reduceMotion === true;
    if (this.reduceMotion && this.checkerAnims.length > 0) this.finishCheckerAnims();
    if (!this.built) return;
    this.dirty = true;

    const key = positionKey(next.position);
    if (key !== this.lastPositionKey || initial) {
      this.lastPositionKey = key;
      this.counts = countsFromPosition(next.position);
      this.placeCheckers(next.position, !initial && !this.reduceMotion);
    }

    this.applyDice(next, initial);
    this.applyCube(next, initial);
    this.applyHighlights(next);
    this.applyToggles(next);

    if (initial || next.cameraPreset !== this.lastCameraPreset) {
      const animate = !initial && this.lastCameraPreset !== null && !this.reduceMotion;
      this.lastCameraPreset = next.cameraPreset;
      this.goToPreset(next.cameraPreset, animate);
    }
    this.applyHoverVisuals();
  }

  private applyToggles(next: BoardSceneState): void {
    const shadows = next.shadows ?? true;
    const tone = next.toneMapping ?? true;

    if (shadows !== this.lastShadows) {
      this.lastShadows = shadows;
      this.renderer.shadowMap.enabled = shadows;
      if (this.keyLight !== null) this.keyLight.castShadow = shadows;
      this.shadowDirty = shadows;
      this.renderer.shadowMap.needsUpdate = true;
      this.refreshPrograms();
    }
    if (tone !== this.lastTone) {
      this.lastTone = tone;
      this.renderer.toneMapping = tone ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
      this.renderer.toneMappingExposure = tone ? EXPOSURE : 0.92;
      this.refreshPrograms();
    }
    if (next.interactive !== this.lastInteractive) {
      this.lastInteractive = next.interactive;
      this.hover = { kind: 'none' };
      this.pointerDown = null;
    }
    this.controls.enabled = next.interactive && this.cameraAnim === null;
    this.controls.enableDamping = !this.softwareQuality && !this.adaptiveReduced && !this.reduceMotion;
    this.dirty = true;
  }

  /** Shader recompilation after toggling tone mapping / shadow type. */
  private refreshPrograms(): void {
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of list) {
        if (material !== undefined && material !== null) material.needsUpdate = true;
      }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Checkers                                                          */
  /* ---------------------------------------------------------------- */

  private placeCheckers(position: BoardSceneState['position'], animate: boolean): void {
    const { layout } = this;
    const whiteSlots: CheckerSlot[] = [];
    const blackSlots: CheckerSlot[] = [];
    for (let p = 1; p <= 24; p += 1) {
      const value = Math.trunc(position.points[p - 1] ?? 0);
      if (value > 0) {
        for (const s of pointStackPositions(layout, p, value)) whiteSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'point' });
      } else if (value < 0) {
        for (const s of pointStackPositions(layout, p, -value)) blackSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'point' });
      }
    }
    const barWhite = Math.max(0, Math.trunc(position.bar[0] ?? 0));
    const barBlack = Math.max(0, Math.trunc(position.bar[1] ?? 0));
    const offWhite = Math.max(0, Math.trunc(position.off[0] ?? 0));
    const offBlack = Math.max(0, Math.trunc(position.off[1] ?? 0));
    for (const s of barStackPositions(layout, 'white', barWhite)) whiteSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'bar' });
    for (const s of barStackPositions(layout, 'black', barBlack)) blackSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'bar' });
    for (const s of offStackPositions(layout, 'white', offWhite)) whiteSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'off' });
    for (const s of offStackPositions(layout, 'black', offBlack)) blackSlots.push({ x: s.x, y: s.y, z: s.z, zone: 'off' });

    this.assignCheckerPool(this.whiteCheckers, whiteSlots, this.whitePlacement, 0, animate);
    this.assignCheckerPool(this.blackCheckers, blackSlots, this.blackPlacement, 1, animate);
    this.shadowDirty = true;
  }

  private assignCheckerPool(
    pool: THREE.Object3D[],
    slots: CheckerSlot[],
    placement: Placement,
    seed: number,
    animate: boolean,
  ): void {
    const count = Math.min(pool.length, slots.length);
    const targets = slots.map(
      (slot) => new THREE.Vector3(slot.x + placement.offX, slot.y + placement.offY, slot.z + placement.offZ),
    );
    const meshSet = new Set(pool);
    this.checkerAnims = this.checkerAnims.filter((anim) => !meshSet.has(anim.mesh));
    const safeAnimate = animate && !this.reduceMotion;

    if (!safeAnimate) {
      for (let i = 0; i < count; i += 1) {
        const mesh = pool[i];
        mesh.visible = true;
        mesh.position.copy(targets[i]);
        mesh.rotation.y = ((i * 2.399963229728653 + seed * 1.37) % (Math.PI * 2)) - Math.PI;
        mesh.scale.setScalar(placement.scale);
        mesh.userData.checkerZone = slots[i].zone;
      }
      for (let i = count; i < pool.length; i += 1) {
        pool[i].visible = false;
        pool[i].userData.checkerZone = undefined;
      }
      return;
    }

    // Nearest-neighbour matching keeps stationary checkers in place and moves
    // the checker(s) that actually changed points. This avoids reshuffling
    // every stack index after one move.
    const pairs: { meshIndex: number; slotIndex: number; distance: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      if (!pool[i].visible) continue;
      for (let j = 0; j < count; j += 1) {
        pairs.push({ meshIndex: i, slotIndex: j, distance: pool[i].position.distanceToSquared(targets[j]) });
      }
    }
    pairs.sort(
      (a, b) =>
        a.distance - b.distance || a.meshIndex - b.meshIndex || a.slotIndex - b.slotIndex,
    );
    const meshUsed = new Set<number>();
    const slotUsed = new Set<number>();
    const assignment = new Map<number, number>();
    for (const pair of pairs) {
      if (meshUsed.has(pair.meshIndex) || slotUsed.has(pair.slotIndex)) continue;
      meshUsed.add(pair.meshIndex);
      slotUsed.add(pair.slotIndex);
      assignment.set(pair.meshIndex, pair.slotIndex);
      if (assignment.size === count) break;
    }

    for (let i = 0; i < count; i += 1) {
      const mesh = pool[i];
      const slotIndex = assignment.get(i) ?? i;
      const target = targets[slotIndex];
      const slot = slots[slotIndex];
      mesh.visible = true;
      mesh.rotation.y = ((i * 2.399963229728653 + seed * 1.37) % (Math.PI * 2)) - Math.PI;
      mesh.scale.setScalar(placement.scale);
      if (!meshUsed.has(i)) {
        mesh.position.copy(target);
        mesh.userData.checkerZone = slot.zone;
        continue;
      }
      const start = mesh.position.clone();
      const oldZone = (mesh.userData.checkerZone as CheckerSlot['zone'] | undefined) ?? 'point';
      mesh.userData.checkerZone = slot.zone;
      if (start.distanceToSquared(target) <= 1e-8) {
        mesh.position.copy(target);
        continue;
      }
      const crossingBar = oldZone === 'bar' || slot.zone === 'bar';
      const crossingOff = slot.zone === 'off' || oldZone === 'off';
      this.checkerAnims.push({
        mesh,
        start,
        end: target,
        lift: crossingBar ? 0.55 : crossingOff ? 0.24 : 0.12,
        zone: slot.zone,
        t0: performance.now(),
        dur: crossingBar ? 260 : 210,
      });
    }
    for (let i = count; i < pool.length; i += 1) {
      pool[i].visible = false;
      pool[i].userData.checkerZone = undefined;
    }
  }

  private finishCheckerAnims(): void {
    for (const anim of this.checkerAnims) {
      anim.mesh.position.copy(anim.end);
      anim.mesh.userData.checkerZone = anim.zone;
    }
    this.checkerAnims = [];
    this.shadowDirty = true;
    this.dirty = true;
  }

  private stepCheckers(now: number): void {
    if (this.checkerAnims.length === 0) return;
    const remaining: CheckerAnim[] = [];
    for (const anim of this.checkerAnims) {
      const u = clamp01((now - anim.t0) / anim.dur);
      const e = easeOutCubic(u);
      anim.mesh.position.lerpVectors(anim.start, anim.end, e);
      anim.mesh.position.y += Math.sin(Math.PI * u) * anim.lift;
      if (u >= 1) {
        anim.mesh.position.copy(anim.end);
        anim.mesh.userData.checkerZone = anim.zone;
      } else {
        remaining.push(anim);
      }
    }
    this.checkerAnims = remaining;
  }

  /* ---------------------------------------------------------------- */
  /* Dice                                                              */
  /* ---------------------------------------------------------------- */

  private dieGroundY(): number {
    return this.layout.feltY + this.diePlacement.halfHeight + 0.0015;
  }

  private dieRestPosition(index: number): THREE.Vector3 {
    const slot = this.layout.diceSlots[index];
    return new THREE.Vector3(
      slot.x + this.diePlacement.offX,
      this.dieGroundY() + this.diePlacement.offY,
      slot.z + this.diePlacement.offZ,
    );
  }

  private dieTargetQuaternion(index: number, value: number): THREE.Quaternion {
    const key = dieFaceKey(value, this.manifest.die.faceNormals);
    return topFaceQuaternion(this.manifest.die.faceNormals, key, DIE_YAWS[index] ?? 0);
  }

  private snapDie(index: number, value: number): void {
    const mesh = this.dieMeshes[index];
    if (mesh === undefined) return;
    this.dieAnims[index] = null;
    mesh.position.copy(this.dieRestPosition(index));
    mesh.quaternion.copy(this.dieTargetQuaternion(index, value));
    this.shadowDirty = true;
    this.dirty = true;
  }

  private applyDice(next: BoardSceneState, initial: boolean): void {
    if (this.dieMeshes.length === 0) return;
    const diceKey = next.dice !== null ? next.dice.join(',') : 'none';
    const nonceChanged = !initial && this.lastNonce !== null && next.diceNonce !== this.lastNonce;
    const valuesChanged = diceKey !== this.lastDiceKey;
    this.lastNonce = next.diceNonce;
    this.lastDiceKey = diceKey;

    if (initial) {
      this.snapDice(next.dice);
      return;
    }
    if (next.dice !== null && nonceChanged) {
      this.rollDice(next.dice, next.diceNonce);
    } else if (valuesChanged || nonceChanged) {
      this.snapDice(next.dice);
    }
  }

  private snapDice(dice: [number, number] | null): void {
    for (let i = 0; i < 2; i += 1) {
      const value = dice !== null ? dice[i] : DECORATIVE_DICE[i];
      this.snapDie(i, value);
    }
  }

  private rollDice(dice: [number, number], nonce: number): void {
    const now = performance.now();
    for (let i = 0; i < 2; i += 1) {
      const mesh = this.dieMeshes[i];
      if (mesh === undefined) continue;
      const slot = this.layout.diceSlots[i];
      const end = this.dieRestPosition(i);
      const random = seeded(Math.imul(nonce + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b) ^ 0x5f3759df);
      const start = new THREE.Vector3(
        slot.x + this.diePlacement.offX + (random() - 0.5) * 2.4 - 0.3,
        this.dieGroundY() + 1.7 + random() * 0.9,
        slot.z - 1.1 - random() * 0.9,
      );
      const startQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2),
      );
      const targetQuat = this.dieTargetQuaternion(i, dice[i]);
      const axis = new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
      if (axis.lengthSq() < 1e-4) axis.set(1, 0.4, 0.2);
      axis.normalize();
      const spin = Math.PI * 2 * (2 + random() * 2.2) * (random() < 0.5 ? -1 : 1);
      this.dieAnims[i] = {
        mesh,
        start,
        end,
        startQuat,
        targetQuat,
        axis,
        spin,
        hop: 0.3 + random() * 0.4,
        t0: now,
        dur: ROLL_MS + random() * 180,
      };
      this.shadowDirty = true;
      this.dirty = true;
    }
  }

  private stepDice(now: number): void {
    for (let i = 0; i < 2; i += 1) {
      const anim = this.dieAnims[i];
      if (anim === null) continue;
      const u = clamp01((now - anim.t0) / anim.dur);
      const e = easeOutCubic(u);
      anim.mesh.position.set(
        anim.start.x + (anim.end.x - anim.start.x) * e,
        anim.start.y + (anim.end.y - anim.start.y) * e + anim.hop * Math.abs(Math.sin(Math.PI * u * 3)) * (1 - u) * (1 - u),
        anim.start.z + (anim.end.z - anim.start.z) * e,
      );
      this.tmpQ1.copy(anim.startQuat).slerp(anim.targetQuat, e);
      const angle = anim.spin * (1 - e) * (1 - e);
      this.tmpQ2.setFromAxisAngle(anim.axis, angle);
      anim.mesh.quaternion.copy(this.tmpQ2).multiply(this.tmpQ1);
      if (u >= 1) {
        anim.mesh.position.copy(anim.end);
        anim.mesh.quaternion.copy(anim.targetQuat);
        this.dieAnims[i] = null;
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Doubling cube                                                     */
  /* ---------------------------------------------------------------- */

  private applyCube(next: BoardSceneState, initial: boolean): void {
    const mesh = this.cubeMesh;
    if (mesh === null) return;
    const { layout } = this;
    const rail = cubeNeedsRail(layout, [next.position.bar[0] ?? 0, next.position.bar[1] ?? 0]);
    const target = this.tmpV2.set(
      rail ? layout.cubeRailPos[0] : layout.cubeBarPos[0],
      (rail ? layout.frameTopY : layout.barBaseY) + this.cubePlacement.halfHeight + 0.002,
      rail ? layout.cubeRailPos[2] : layout.cubeBarPos[2],
    );
    const face = cubeFaceKey(next.cubeValue, this.manifest.cube.faceNormals);
    mesh.quaternion.copy(topFaceQuaternion(this.manifest.cube.faceNormals, face, CUBE_YAW));

    if (initial || this.cubeInstant) {
      mesh.position.copy(target);
      this.cubeTarget.copy(target);
      this.cubeAnim = null;
      this.cubeInstant = false;
      this.shadowDirty = true;
      return;
    }
    if (this.cubeTarget.distanceToSquared(target) > 1e-8) {
      this.cubeAnim = {
        from: mesh.position.clone(),
        to: target.clone(),
        t0: performance.now(),
        dur: CUBE_ANIM_MS,
      };
      this.cubeTarget.copy(target);
      this.shadowDirty = true;
    }
  }

  private stepCube(now: number): void {
    if (this.cubeAnim === null || this.cubeMesh === null) return;
    const anim = this.cubeAnim;
    const u = clamp01((now - anim.t0) / anim.dur);
    const e = easeOutCubic(u);
    this.cubeMesh.position.lerpVectors(anim.from, anim.to, e);
    // A little hop so the cube reads as picked up and placed.
    this.cubeMesh.position.y += Math.sin(Math.PI * u) * 0.12;
    if (u >= 1) {
      this.cubeMesh.position.copy(anim.to);
      this.cubeAnim = null;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Highlights + hover                                                */
  /* ---------------------------------------------------------------- */

  private applyHighlights(next: BoardSceneState): void {
    const kit = this.highlights;
    if (kit === null) return;
    const { layout } = this;
    const enabled = next.interactive && (next.highlights ?? true);
    const mover = next.position.to_move;
    const model = computeHighlights(next.legalMoves, next.selectedFrom, mover, enabled);
    this.highlightsModel = model;

    this.sourceSet.clear();
    this.destSet.clear();
    for (const p of model.sources) this.sourceSet.add(p);
    for (const p of model.destinations) this.destSet.add(p);

    const { materials } = kit;

    for (let p = 1; p <= 24; p += 1) {
      const fill = kit.pointFill[p - 1];
      const edge = kit.pointEdge[p - 1];
      const ring = kit.pointRing[p - 1];
      const isDest = this.destSet.has(p);
      const isSelected = model.selectedPoint === p;
      const isSource = this.sourceSet.has(p);

      if (!isDest && !isSelected && !isSource) {
        fill.visible = false;
        edge.visible = false;
        ring.visible = false;
        continue;
      }

      fill.visible = true;
      // A full outline only reads cleanly on a destination (empty or not); on
      // occupied sources it peeks out as a stray sliver beside the stack, so the
      // ring is the source/selection cue instead.
      edge.visible = isDest;
      ring.visible = true;
      let style: 'source' | 'dest' | 'selected';
      if (isDest) style = 'dest';
      else if (isSelected) style = 'selected';
      else style = 'source';

      fill.material =
        style === 'dest' ? materials.fillDest : style === 'selected' ? materials.fillSelected : materials.fillSource;
      edge.material =
        style === 'dest' ? materials.edgeDest : style === 'selected' ? materials.edgeSelected : materials.edgeSource;
      ring.material =
        style === 'dest' ? materials.ringDest : style === 'selected' ? materials.ringSelected : materials.ringSource;

      let spot: { x: number; y: number; z: number };
      if (style === 'dest') {
        spot = landingSpot(layout, p, sideCount(next.position, p, mover));
        spot.y += 0.006;
      } else {
        spot = stackTopSpot(layout, p, Math.max(1, sideCount(next.position, p, mover)));
      }
      ring.position.set(spot.x, spot.y, spot.z);
      ring.scale.setScalar(kit.ringRadius);
    }

    // Bar overlay + ring.
    const showBar = model.barSource || model.barSelected;
    kit.barFill.visible = showBar;
    kit.barRing.visible = showBar;
    if (showBar) {
      kit.barFill.material = model.barSelected ? materials.barFillSelected : materials.barFillSource;
      kit.barRing.material = model.barSelected ? materials.ringSelected : materials.ringSource;
      const barIndex = mover === 'white' ? 0 : 1;
      const barCount = Math.max(1, Math.abs(next.position.bar[barIndex] ?? 0));
      const spot = barTopSpot(layout, mover, barCount);
      kit.barRing.position.set(spot.x, spot.y, spot.z);
      kit.barRing.scale.setScalar(kit.ringRadius);
    }

    // The off rack only exists visually while checkers are off or bear-off is
    // being highlighted (so an empty board has no blank plank beside it).
    const offTotal = Math.abs(next.position.off[0] ?? 0) + Math.abs(next.position.off[1] ?? 0);
    if (this.trayGroup !== null) {
      const showTray = offTotal > 0 || model.offAvailable;
      if (this.trayGroup.visible !== showTray) {
        this.trayGroup.visible = showTray;
        this.shadowDirty = true;
      }
    }
    this.pulseFrozen = false;
    this.dirty = true;

    // Bear-off tray zone; clicking the highlighted tray applies the legal off
    // move through resolveClick/onMove (the UI button remains an alternate).
    const offPossible = model.offAvailable && model.offPlayer !== null;
    kit.offFill.visible = offPossible;
    kit.offEdge.visible = offPossible;
    if (offPossible && model.offPlayer !== null) {
      const off = layout.off;
      const x0 = off.x0 + 0.1;
      const x1 = off.x1 - 0.1;
      const zNear = 0.24;
      const zFar = off.z1 - 0.16;
      const zc = model.offPlayer === 'white' ? (zNear + zFar) / 2 : -(zNear + zFar) / 2;
      const depth = zFar - zNear;
      kit.offFill.position.set((x0 + x1) / 2, off.topY + 0.008, zc);
      kit.offFill.scale.set(x1 - x0, depth, 1);
      kit.offEdge.position.set((x0 + x1) / 2, off.topY + 0.004, zc);
      kit.offEdge.scale.set((x1 - x0) * 1.12, depth * 1.06, 1);
    }

    this.applyHoverVisuals();
  }

  private actionFor(target: PickTarget): 'source' | 'dest' | 'bar' | 'off' | null {
    const model = this.highlightsModel;
    if (target.kind === 'point') {
      if (this.destSet.has(target.point)) return 'dest';
      if (this.sourceSet.has(target.point)) return 'source';
      return null;
    }
    if (target.kind === 'bar') return model.barSource ? 'bar' : null;
    if (target.kind === 'off') return model.offAvailable ? 'off' : null;
    return null;
  }

  private applyHoverVisuals(): void {
    const kit = this.highlights;
    if (kit === null) return;
    const active = this.built && this.state.interactive;
    let cursor = 'default';
    let showRing = false;
    let ringX = 0;
    let ringY = 0;
    let ringZ = 0;

    if (active) {
      if (this.dragging) {
        cursor = 'grabbing';
      } else {
        const action = this.actionFor(this.hover);
        if (action !== null) {
          cursor = 'pointer';
          if (this.hover.kind === 'point') {
            const p = this.hover.point;
            const mover = this.state.position.to_move;
            if (action === 'dest') {
              const spot = landingSpot(this.layout, p, sideCount(this.state.position, p, mover));
              ringX = spot.x;
              ringY = spot.y + 0.008;
              ringZ = spot.z;
            } else {
              const spot = stackTopSpot(this.layout, p, Math.max(1, sideCount(this.state.position, p, mover)));
              ringX = spot.x;
              ringY = spot.y + 0.004;
              ringZ = spot.z;
            }
            showRing = true;
          } else if (this.hover.kind === 'bar') {
            const mover = this.state.position.to_move;
            const barIndex = mover === 'white' ? 0 : 1;
            const count = Math.max(1, Math.abs(this.state.position.bar[barIndex] ?? 0));
            const spot = barTopSpot(this.layout, mover, count);
            ringX = spot.x;
            ringY = spot.y + 0.004;
            ringZ = spot.z;
            showRing = true;
          }
        }
      }
    }

    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    this.dirty = true;
    kit.hoverRing.visible = showRing;
    if (showRing) {
      kit.hoverRing.position.set(ringX, ringY, ringZ);
      kit.hoverRing.scale.setScalar(kit.ringRadius * 0.86);
    }
  }

  private setPulse(t: number, frozen: boolean): void {
    if (!this.built || this.highlights === null) return;
    for (const pulse of this.highlights.pulsing) {
      if (frozen) {
        pulse.material.opacity = pulse.base;
      } else {
        const wave = 0.5 + 0.5 * Math.sin(t * pulse.speed + pulse.phase);
        pulse.material.opacity = pulse.base * (pulse.min + (1 - pulse.min) * wave);
      }
    }
  }

  private hasVisibleHighlights(): boolean {
    const m = this.highlightsModel;
    return (
      m.sources.length > 0 ||
      m.destinations.length > 0 ||
      m.barSource ||
      m.selectedPoint !== null ||
      m.offAvailable
    );
  }

  /* ---------------------------------------------------------------- */
  /* Picking + pointer handling                                        */
  /* ---------------------------------------------------------------- */

  private pickAtClient(clientX: number, clientY: number): PickTarget {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { kind: 'none' };
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const ray = this.raycaster.ray;
    return resolvePick(
      {
        origin: [ray.origin.x, ray.origin.y, ray.origin.z],
        direction: [ray.direction.x, ray.direction.y, ray.direction.z],
      },
      this.layout,
      this.counts,
      this.offTrayVisible(),
    );
  }

  /** The off rack is shown only while checkers are off or bear-off is offered. */
  private offTrayVisible(): boolean {
    const off = this.state.position.off;
    return (
      Math.abs(off[0] ?? 0) + Math.abs(off[1] ?? 0) > 0 || this.highlightsModel.offAvailable
    );
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.activePointers.add(event.pointerId);
    if (this.activePointers.size > 1) {
      this.multiTouch = true;
      this.pointerDown = null;
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      this.pointerDown = null;
      return;
    }
    this.multiTouch = false;
    this.pointerDown = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      t: performance.now(),
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.built || this.activePointers.size > 0) return;
    this.updateHoverAt(event.clientX, event.clientY);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const down = this.pointerDown;
    this.activePointers.delete(event.pointerId);
    this.pointerDown = null;
    const wasMulti = this.multiTouch;
    if (this.activePointers.size === 0) this.multiTouch = false;

    if (
      down !== null &&
      down.id === event.pointerId &&
      !wasMulti &&
      this.state.interactive &&
      this.built
    ) {
      const dx = event.clientX - down.x;
      const dy = event.clientY - down.y;
      const moved = Math.hypot(dx, dy);
      const elapsed = performance.now() - down.t;
      if (moved <= CLICK_SLOP_PX && elapsed <= CLICK_MAX_MS) {
        this.handleClick(event.clientX, event.clientY);
      }
    }
    if (event.pointerType === 'touch') {
      this.hover = { kind: 'none' };
      this.applyHoverVisuals();
    } else {
      this.updateHoverAt(event.clientX, event.clientY);
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    this.activePointers.delete(event.pointerId);
    this.pointerDown = null;
    if (this.activePointers.size === 0) this.multiTouch = false;
  };

  private readonly onPointerLeave = (): void => {
    if (this.activePointers.size > 0) return;
    this.hover = { kind: 'none' };
    this.applyHoverVisuals();
  };

  private updateHoverAt(clientX: number, clientY: number): void {
    if (!this.built || !this.state.interactive || this.dragging) {
      if (this.hover.kind !== 'none') {
        this.hover = { kind: 'none' };
        this.applyHoverVisuals();
      }
      return;
    }
    const target = this.pickAtClient(clientX, clientY);
    if (pickKey(target) === pickKey(this.hover)) return;
    this.hover = target;
    this.applyHoverVisuals();
  }

  private handleClick(clientX: number, clientY: number): void {
    this.counts = countsFromPosition(this.state.position);
    const target = this.pickAtClient(clientX, clientY);
    const result = resolveClick(target, this.state.legalMoves, this.state.selectedFrom);
    if (result.type === 'select') this.calls.onSelect(result.from);
    else if (result.type === 'move') this.calls.onMove(result.move);
  }

  private readonly onControlStart = (): void => {
    this.dragging = true;
    this.applyHoverVisuals();
  };

  private readonly onControlEnd = (): void => {
    this.dragging = false;
    // applyToggles can run mid-gesture (React state updates during a drag) and
    // must not leave OrbitControls disabled afterwards.
    this.controls.enabled = this.state.interactive && this.cameraAnim === null;
    this.applyHoverVisuals();
  };

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.fail('The 3D view lost its WebGL context. Reload the page to restore the table.');
  };

  /* ---------------------------------------------------------------- */
  /* Camera + layout                                                   */
  /* ---------------------------------------------------------------- */

  private goToPreset(preset: CameraPreset, animate: boolean): void {
    const pose = computePresetPose(preset, this.layout, this.camera.aspect);
    const toPos = new THREE.Vector3(pose.position[0], pose.position[1], pose.position[2]);
    const toTarget = new THREE.Vector3(pose.target[0], pose.target[1], pose.target[2]);
    this.controls.minDistance = pose.distance * 0.55;
    this.controls.maxDistance = pose.distance * 1.65;
    this.dirty = true;

    if (!animate) {
      this.cameraAnim = null;
      this.camera.position.copy(toPos);
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(toTarget);
      // Fresh controls: no residual damping, target already at the fitted pose.
      this.replaceControls(toTarget, this.state.interactive);
      return;
    }

    const fromTarget = this.controls.target.clone();
    this.cameraAnim = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget,
      toTarget,
      fromFov: this.camera.fov,
      toFov: pose.fov,
      t0: performance.now(),
    };
    // Disable and reset the controls while the tween owns the camera.
    this.replaceControls(fromTarget, false);
  }

  private stepCamera(now: number): void {
    if (this.cameraAnim === null) return;
    const anim = this.cameraAnim;
    const u = clamp01((now - anim.t0) / CAMERA_ANIM_MS);
    const e = easeOutCubic(u);
    this.camera.position.lerpVectors(anim.fromPos, anim.toPos, e);
    this.controls.target.lerpVectors(anim.fromTarget, anim.toTarget, e);
    this.camera.fov = anim.fromFov + (anim.toFov - anim.fromFov) * e;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.controls.target);
    if (u >= 1) {
      this.camera.position.copy(anim.toPos);
      this.controls.target.copy(anim.toTarget);
      this.camera.fov = anim.toFov;
      this.camera.updateProjectionMatrix();
      this.cameraAnim = null;
      this.controls.enabled = this.state.interactive;
      this.controls.update();
    }
  }

  /** Phones/tablets (coarse pointer) and narrow stages use the compact tier. */
  private usesCompactQuality(): boolean {
    const coarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    return coarse || (this.container.clientWidth || 0) < 720;
  }

  /** Shadow-map edge length for the current quality / adaptive mode. */
  private shadowSize(): number {
    if (this.adaptiveReduced) return this.usesCompactQuality() ? 512 : 1024;
    return shadowMapSize(this.quality, this.usesCompactQuality());
  }

  private updateSize(): void {
    const width = Math.max(1, Math.round(this.container.clientWidth || 1));
    const height = Math.max(1, Math.round(this.container.clientHeight || 1));
    // Wide hardware: DPR cap 2; compact/coarse hardware: 1.5. Software:
    // 1.5 narrow/coarse, 1.25 wide. Adaptive reduction caps both at 1.25.
    const baseCap = pixelRatioCap(this.quality, this.usesCompactQuality());
    const cap = this.adaptiveReduced ? Math.min(baseCap, 1.25) : baseCap;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private readonly onResize = (): void => {
    if (this.disposed) return;
    this.updateSize();
    this.dirty = true;
    if (this.built) {
      // Refit the board to the new stage; the current preset stays active.
      if (this.cameraAnim !== null) {
        this.cameraAnim = null;
        this.controls.enabled = this.state.interactive;
      }
      this.goToPreset(this.lastCameraPreset ?? this.state.cameraPreset, false);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Render loop                                                       */
  /* ---------------------------------------------------------------- */

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.lastPerfFrameAt = null;
      return;
    }
    // Catch up after the tab was hidden (dice/camera timers may have elapsed).
    this.lastPerfFrameAt = null;
    this.dirty = true;
  };

  /** Read an in-flight GPU timer query; EXT results are nanoseconds. */
  private pollGpuQuery(): void {
    const query = this.pendingGpuQuery;
    const ext = this.gpuTimerExt;
    if (query === null || ext === null) return;
    if (this.gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      this.gl.deleteQuery(query);
      this.pendingGpuQuery = null;
      return;
    }
    if (!this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE)) return;
    const ns = this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) as number;
    this.gl.deleteQuery(query);
    this.pendingGpuQuery = null;
    if (!Number.isFinite(ns) || ns <= 0) return;
    if (this.adaptive.observeGpu(ns / 1_000_000)) this.reduceQuality();
  }

  /** Lower render scale, shadow detail and effects after sustained slow frames. */
  private reduceQuality(): void {
    if (this.adaptiveReduced) return;
    this.adaptiveReduced = true;
    this.controls.enableDamping = false;
    this.updateSize();
    if (this.keyLight !== null) {
      const size = this.shadowSize();
      this.keyLight.shadow.mapSize.set(size, size);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
      this.shadowDirty = true;
    }
    this.dirty = true;
    this.calls.onAdaptiveQuality?.(this.adaptive.state());
  }

  /**
   * Frame loop. Rendering is on demand: frames are only drawn when the camera
   * moved (orbit damping / preset animation), an animation is running, a
   * highlight pulse is due, or state changed. The shadow map (2048 wide
   * hardware / 1024 compact or software) is cached (`shadowMap.autoUpdate =
   * false`) and refreshed only when pieces move. Compact/coarse stages and
   * software WebGL use a lower pixel ratio so phones/tablets spend less time
   * shading each frame; software also gets static highlights and no orbit
   * inertia. An idle table costs no frames at all.
   */
  private readonly tick = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    if (document.hidden) return;
    this.pollGpuQuery();

    const wasAnimating =
      this.cameraAnim !== null ||
      this.dieAnims[0] !== null ||
      this.dieAnims[1] !== null ||
      this.cubeAnim !== null ||
      this.checkerAnims.length > 0;
    const piecesAnimating =
      this.dieAnims[0] !== null ||
      this.dieAnims[1] !== null ||
      this.cubeAnim !== null ||
      this.checkerAnims.length > 0;
    this.stepCamera(now);
    this.stepDice(now);
    this.stepCube(now);
    this.stepCheckers(now);
    if (this.controls.enabled) this.controls.update();
    if (piecesAnimating) this.shadowDirty = true;
    const stillAnimating =
      this.cameraAnim !== null ||
      this.dieAnims[0] !== null ||
      this.dieAnims[1] !== null ||
      this.cubeAnim !== null ||
      this.checkerAnims.length > 0;

    const t = now * 0.001;
    const highlightsAlive =
      this.built &&
      this.state.interactive &&
      (this.state.highlights ?? true) &&
      this.hasVisibleHighlights();
    // Software WebGL, an adaptive reduction, or an animation frame interval
    // above ~55 ms gets static highlights, so an idle table costs no frames.
    const slow =
      this.softwareQuality || this.adaptiveReduced || (this.adaptive.frameAverageMs ?? 0) > 55;
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    const pulseMs = highlightPulseMs(focused, this.lowPower);
    let pulseNow = false;
    if (highlightsAlive) {
      if (slow) {
        if (!this.pulseFrozen) {
          this.setPulse(t, true);
          this.pulseFrozen = true;
          pulseNow = true;
        }
      } else if (now - this.lastPulseAt >= pulseMs) {
        this.setPulse(t, false);
        this.lastPulseAt = now;
        this.pulseFrozen = false;
        pulseNow = true;
      }
    }

    // Thresholds sit just below one pixel of motion so a slowly decaying
    // orbit inertia stops costing frames once it is invisible.
    const camMoved =
      !Number.isFinite(this.lastCamPos.x) ||
      this.camera.position.distanceToSquared(this.lastCamPos) > 1e-9 ||
      this.camera.quaternion.angleTo(this.lastCamQuat) > 1e-4 ||
      Math.abs(this.camera.fov - this.lastCamFov) > 1e-3;

    // Real frame pacing while something is moving: animation presets, dice and
    // cube motion, or manual orbit/zoom. An idle table's pulse-only frames do
    // not count as animation.
    const animatingForPerf = wasAnimating || stillAnimating || camMoved;
    if (animatingForPerf && !this.softwareQuality) {
      if (this.lastPerfFrameAt !== null) {
        const interval = now - this.lastPerfFrameAt;
        if (interval > 0 && interval < 2000) {
          if (this.adaptive.observeFrame(interval)) this.reduceQuality();
        }
      }
      this.lastPerfFrameAt = now;
    } else {
      this.lastPerfFrameAt = null;
    }

    if (!this.dirty && !wasAnimating && !stillAnimating && !camMoved && !pulseNow) return;

    if (this.shadowDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }
    let query: WebGLQuery | null = null;
    const timerExt = this.gpuTimerExt;
    const startTimer =
      timerExt !== null &&
      this.pendingGpuQuery === null &&
      !this.adaptiveReduced &&
      (animatingForPerf || this.renders < 2);
    if (startTimer) {
      query = this.gl.createQuery();
      if (query !== null) this.gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query);
    }
    const renderStart = performance.now();
    this.renderer.render(this.scene, this.camera);
    const renderCost = performance.now() - renderStart;
    this.emaRenderMs = this.emaRenderMs === 0 ? renderCost : this.emaRenderMs * 0.7 + renderCost * 0.3;
    if (query !== null && timerExt !== null) {
      this.gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      this.pendingGpuQuery = query;
    }
    this.renders += 1;
    this.dirty = false;
    this.lastCamPos.copy(this.camera.position);
    this.lastCamQuat.copy(this.camera.quaternion);
    this.lastCamFov = this.camera.fov;

    if (this.pendingReady && !this.readySignalled) {
      this.pendingReady = false;
      this.readySignalled = true;
      this.calls.onReady();
    }
  };
}
