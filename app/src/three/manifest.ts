/**
 * Runtime manifest contract (app/public/3d/manifest.json) and its tolerant
 * normalisation into a scene-ready description.
 *
 * The Blender build owns the file; this module never hard-codes geometry that
 * the manifest can supply, and ignores unknown keys so the artist can add
 * bakes/props without breaking the runtime. Pure data code: safe in Node.
 */

export type Vec3 = [number, number, number];

export const MATERIAL_NAMES = [
  'FrameWalnut',
  'BarWalnut',
  'EmeraldFelt',
  'OakPoint',
  'DarkPoint',
  'CheckerLight',
  'CheckerDark',
  'DieIvory',
  'PipDark',
  'CubeBrass',
  'CubeFace',
  'Brass',
  'DarkTrim',
  'TableLinen',
  'Plaque',
] as const;

export type MaterialName = (typeof MATERIAL_NAMES)[number];

/** A material spec as it appears in `manifest.materials[name]`. */
export interface RawMaterialSpec {
  albedo?: unknown;
  map?: unknown;
  texture?: unknown;
  normal?: unknown;
  normalMap?: unknown;
  roughness?: unknown;
  roughnessMap?: unknown;
  roughnessFactor?: unknown;
  metalness?: unknown;
  metalnessMap?: unknown;
  metalnessFactor?: unknown;
  normalScale?: unknown;
  clearcoat?: unknown;
  clearcoatRoughness?: unknown;
  sheen?: unknown;
  sheenColor?: unknown;
  sheenRoughness?: unknown;
  color?: unknown;
  tint?: unknown;
  envMapIntensity?: unknown;
  aoIntensity?: unknown;
  lightMapIntensity?: unknown;
  [key: string]: unknown;
}

/** Normalised material description consumed by the material library. */
export interface SceneMaterialSpec {
  albedo?: string;
  normal?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  /** Optional packed ORM map (R=AO, G=roughness, B=metalness). */
  orm?: string;
  roughness?: number;
  metalness?: number;
  normalScale?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: string;
  sheenRoughness?: number;
  color?: string;
  envMapIntensity?: number;
  aoIntensity?: number;
  lightMapIntensity?: number;
  hasAlbedoSpec: boolean;
}

export interface RawManifest {
  board?: Record<string, unknown>;
  points?: Record<string, unknown>;
  stack?: Record<string, unknown>;
  die?: Record<string, unknown>;
  cube?: Record<string, unknown>;
  bar?: Record<string, unknown>;
  materials?: Record<string, RawMaterialSpec>;
  textures?: unknown;
  ao?: unknown;
  aoMap?: unknown;
  lightmap?: unknown;
  lightMap?: unknown;
  bakes?: Record<string, unknown>;
  files?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SceneManifest {
  /** true when a manifest.json was actually loaded. */
  hasManifest: boolean;
  board: {
    width: number;
    depth: number;
    frameTopY: number;
    feltY: number;
    barTopY: number;
    barWidth: number;
  };
  points: {
    columnsX: number[];
    baseZ: number;
    tipZ: number;
    baseWidth: number;
    topY: number;
    /** Point numbers (1..24) using the honey/light oak veneer. */
    honey: number[];
  };
  stack: {
    checkerRadius: number;
    checkerHeight: number;
    gap: number;
    firstEdgeInset: number;
    firstCenterZAbs: number;
    spacing: number;
    baseY: number;
    barBaseY: number;
  };
  die: { size: number; faceNormals: Record<string, Vec3> };
  cube: { size: number; faceNormals: Record<string, Vec3> };
  materials: Record<string, SceneMaterialSpec>;
  /** AO map path relative to the `3d/` base (always a textures/-less 3d-root path). */
  ao?: string;
  lightmap?: { path: string; intensity: number };
  /** GLB file names from manifest.files (relative to the 3d base). */
  files: { board: string; pieces: string };
  /** Extras for the debug/HUD layer; ignored otherwise. */
  preview?: string;
}

/* ------------------------------------------------------------------ */
/* Defaults — docs/3d-art-direction.md §3. The manifest overrides them. */
/* ------------------------------------------------------------------ */

export const DEFAULT_DIE_FACE_NORMALS: Record<string, Vec3> = {
  '1': [0, 1, 0],
  '6': [0, -1, 0],
  '2': [1, 0, 0],
  '5': [-1, 0, 0],
  '3': [0, 0, 1],
  '4': [0, 0, -1],
};

/** Opposite pairs 2/64, 4/32, 8/16; 64 is up when unused (value 0/1). */
export const DEFAULT_CUBE_FACE_NORMALS: Record<string, Vec3> = {
  '64': [0, 1, 0],
  '2': [0, -1, 0],
  '4': [1, 0, 0],
  '32': [-1, 0, 0],
  '8': [0, 0, 1],
  '16': [0, 0, -1],
};

const BASE_DEFAULTS = {
  width: 14.0,
  depth: 9.6,
  frameTopY: 0.72,
  feltY: 0.30,
  barTopY: 0.58,
  barWidth: 0.86,
  baseZ: 4.15,
  tipZ: 0.26,
  baseWidth: 0.9,
  checkerRadius: 0.36,
  checkerHeight: 0.15,
  gap: 0.035,
  firstEdgeInset: 0.08,
  dieSize: 0.5,
  cubeSize: 0.56,
} as const;

/** Default column centres for a 14-wide board with a 0.86 bar and 0.65 rails. */
export function defaultColumnsX(
  width: number = BASE_DEFAULTS.width,
  barWidth: number = BASE_DEFAULTS.barWidth,
): number[] {
  const rail = 0.65;
  const fieldHalfX = width / 2 - rail;
  const halfWidth = fieldHalfX - barWidth / 2;
  const pitch = halfWidth / 6;
  const out: number[] = [];
  for (let i = 0; i < 6; i += 1) out.push(-(barWidth / 2) - halfWidth + pitch * (i + 0.5));
  for (let i = 0; i < 6; i += 1) out.push(barWidth / 2 + pitch * (i + 0.5));
  return out;
}

const DEFAULT_MATERIAL_SPECS: Record<string, SceneMaterialSpec> = {
  FrameWalnut: { albedo: 'tex_background_1k.webp', hasAlbedoSpec: true },
  BarWalnut: { albedo: 'tex_background_1k.webp', hasAlbedoSpec: true },
  EmeraldFelt: { albedo: 'tex_playing_surface_1k.webp', hasAlbedoSpec: true },
  OakPoint: { albedo: 'tex_point_light_1k.webp', hasAlbedoSpec: true },
  DarkPoint: { albedo: 'tex_point_dark_1k.webp', hasAlbedoSpec: true },
  CheckerLight: { albedo: 'tex_checker_light_1k.webp', hasAlbedoSpec: true },
  CheckerDark: { albedo: 'tex_checker_dark_1k.webp', hasAlbedoSpec: true },
  DieIvory: { albedo: 'tex_checker_light_1k.webp', hasAlbedoSpec: true },
  PipDark: { color: '#17110d', hasAlbedoSpec: false },
  CubeBrass: { color: '#b89252', hasAlbedoSpec: false },
  CubeFace: { color: '#d8b25c', hasAlbedoSpec: false },
  Brass: { color: '#c8a258', hasAlbedoSpec: false },
  DarkTrim: { color: '#1a1512', hasAlbedoSpec: false },
  TableLinen: { albedo: 'env_backdrop_2k.webp', hasAlbedoSpec: true },
  Plaque: { color: '#b89252', hasAlbedoSpec: false },
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positive(value: unknown, fallback: number): number {
  const n = num(value, fallback);
  return n > 0 ? n : fallback;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function vec3(value: unknown, fallback: Vec3): Vec3 {
  if (Array.isArray(value) && value.length >= 3) {
    const x = value[0];
    const y = value[1];
    const z = value[2];
    if (
      typeof x === 'number' &&
      typeof y === 'number' &&
      typeof z === 'number' &&
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(z)
    ) {
      const len = Math.hypot(x, y, z);
      if (len > 1e-6) return [x / len, y / len, z / len];
    }
  }
  const r = record(value);
  if (r !== null) return vec3([r.x, r.y, r.z], fallback);
  return fallback;
}

function normalizeFaceNormals(
  value: unknown,
  defaults: Record<string, Vec3>,
  faces: readonly string[],
): Record<string, Vec3> {
  const raw = record(value);
  const out: Record<string, Vec3> = {};
  for (const face of faces) {
    out[face] = vec3(raw?.[face], defaults[face] ?? [0, 1, 0]);
  }
  return out;
}

function normalizeMaterialSpec(raw: RawMaterialSpec | undefined): SceneMaterialSpec {
  if (raw === undefined) return { hasAlbedoSpec: false };
  const albedo =
    str(raw.albedo) ?? str(raw.map) ?? str(raw.texture) ?? str(raw.baseColorTexture);
  const normal = str(raw.normal) ?? str(raw.normalMap);
  const roughnessMap =
    str(raw.roughnessMap) ?? (typeof raw.roughness === 'string' ? raw.roughness : undefined);
  const metalnessMap =
    str(raw.metalnessMap) ?? (typeof raw.metalness === 'string' ? raw.metalness : undefined);
  const orm = str(raw.orm);
  const roughness =
    typeof raw.roughnessFactor === 'number'
      ? raw.roughnessFactor
      : typeof raw.roughness === 'number'
        ? raw.roughness
        : undefined;
  const metalness =
    typeof raw.metalnessFactor === 'number'
      ? raw.metalnessFactor
      : typeof raw.metalness === 'number'
        ? raw.metalness
        : undefined;
  const normalScale =
    typeof raw.normalScale === 'number'
      ? raw.normalScale
      : Array.isArray(raw.normalScale) && typeof raw.normalScale[0] === 'number'
        ? raw.normalScale[0]
        : undefined;
  return {
    albedo,
    normal,
    roughnessMap,
    metalnessMap,
    orm,
    roughness,
    metalness,
    normalScale,
    clearcoat: typeof raw.clearcoat === 'number' ? raw.clearcoat : undefined,
    clearcoatRoughness:
      typeof raw.clearcoatRoughness === 'number' ? raw.clearcoatRoughness : undefined,
    sheen: typeof raw.sheen === 'number' ? raw.sheen : undefined,
    sheenColor: str(raw.sheenColor),
    sheenRoughness: typeof raw.sheenRoughness === 'number' ? raw.sheenRoughness : undefined,
    color: str(raw.color) ?? str(raw.tint),
    envMapIntensity:
      typeof raw.envMapIntensity === 'number' ? raw.envMapIntensity : undefined,
    aoIntensity: typeof raw.aoIntensity === 'number' ? raw.aoIntensity : undefined,
    lightMapIntensity:
      typeof raw.lightMapIntensity === 'number' ? raw.lightMapIntensity : undefined,
    hasAlbedoSpec: albedo !== undefined,
  };
}

/** Resolve a path from the manifest against the `3d/` base URL. */
export function resolve3dPath(baseUrl: string, path: string): string {
  if (/^(?:[a-z]+:)?\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  let p = path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (p.startsWith('3d/')) p = p.slice(3);
  const rootish =
    p.startsWith('textures/') ||
    p.startsWith('board_') ||
    p.startsWith('preview_') ||
    p.startsWith('manifest');
  if (!rootish) p = `textures/${p}`;
  return `${baseUrl}${p}`;
}

/** Derive the base URL for `3d/` from the Vite base and the document URL. */
export function sceneBaseUrl(documentBase: string, viteBase: string): string {
  const base = new URL(viteBase.length > 0 ? viteBase : './', documentBase);
  return new URL('3d/', base).toString();
}

const DIE_FACES = ['1', '2', '3', '4', '5', '6'] as const;
const CUBE_FACES = ['2', '4', '8', '16', '32', '64'] as const;

/**
 * Normalise a raw manifest object, filling gaps with the documented defaults.
 * `hasManifest` controls whether default texture files are assumed: when the
 * manifest is absent we go fully procedural rather than probing missing files.
 */
export function normalizeManifest(raw: RawManifest | null): SceneManifest {
  const hasManifest = raw !== null;
  const src: RawManifest = raw ?? {};
  const boardRaw = record(src.board) ?? {};
  const pointsRaw = record(src.points) ?? {};
  const stackRaw = record(src.stack) ?? {};
  const dieRaw = record(src.die) ?? {};
  const cubeRaw = record(src.cube) ?? {};

  const width = positive(boardRaw.width, BASE_DEFAULTS.width);
  const depth = positive(boardRaw.depth, BASE_DEFAULTS.depth);
  const barWidth = positive(boardRaw.barWidth, BASE_DEFAULTS.barWidth);
  const frameTopY = positive(boardRaw.frameTopY, BASE_DEFAULTS.frameTopY);
  const feltY = positive(boardRaw.feltY, BASE_DEFAULTS.feltY);
  const barTopY = positive(boardRaw.barTopY, BASE_DEFAULTS.barTopY);

  const baseZ = positive(pointsRaw.baseZ, BASE_DEFAULTS.baseZ);
  const tipZ = positive(pointsRaw.tipZ, BASE_DEFAULTS.tipZ);
  const baseWidth = positive(pointsRaw.baseWidth, BASE_DEFAULTS.baseWidth);
  const topY = num(pointsRaw.topY, feltY + 0.018);

  let columnsX: number[];
  const rawCols = pointsRaw.columnsX;
  if (
    Array.isArray(rawCols) &&
    rawCols.length >= 12 &&
    rawCols.slice(0, 12).every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    columnsX = (rawCols as number[]).slice(0, 12);
  } else {
    columnsX = defaultColumnsX(width, barWidth);
  }

  let honey: number[];
  const rawHoney = pointsRaw.honey;
  if (Array.isArray(rawHoney)) {
    honey = rawHoney.filter(
      (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 24,
    );
  } else {
    honey = Array.from({ length: 12 }, (_, i) => i * 2 + 1);
  }

  const checkerRadius = positive(stackRaw.checkerRadius, BASE_DEFAULTS.checkerRadius);
  const checkerHeight = positive(stackRaw.checkerHeight, BASE_DEFAULTS.checkerHeight);
  const gap = num(stackRaw.gap, BASE_DEFAULTS.gap);
  const firstEdgeInset = num(stackRaw.firstEdgeInset, BASE_DEFAULTS.firstEdgeInset);
  const firstCenterZAbs = num(
    stackRaw.firstCenterZAbs,
    baseZ - firstEdgeInset - checkerRadius,
  );
  const spacing = positive(stackRaw.spacing, 2 * checkerRadius + gap);
  const baseY = num(stackRaw.baseY, topY);
  const barBaseY = num(stackRaw.barBaseY, barTopY);

  const materialRaw = record(src.materials) ?? {};
  const materials: Record<string, SceneMaterialSpec> = {};
  for (const [name, spec] of Object.entries(materialRaw)) {
    materials[name] = normalizeMaterialSpec(record(spec) as RawMaterialSpec | undefined);
  }
  if (hasManifest) {
    for (const [name, spec] of Object.entries(DEFAULT_MATERIAL_SPECS)) {
      if (materials[name] === undefined) materials[name] = { ...spec };
    }
  }

  // Bakes: explicit references only; never probe for files that may not exist.
  const bakesRaw = record(src.bakes) ?? {};
  const filesRaw = record(src.files) ?? {};
  const aoBake = record(bakesRaw.ao);
  const lightBake = record(bakesRaw.light) ?? record(bakesRaw.lightmap);
  const ao =
    str(src.ao) ??
    str(src.aoMap) ??
    str(filesRaw.ao) ??
    str(aoBake?.file) ??
    str(bakesRaw.ao) ??
    str(bakesRaw.aoMap) ??
    undefined;
  let lightmap: SceneManifest['lightmap'];
  const rawLight =
    str(src.lightmap) ??
    str(src.lightMap) ??
    str(filesRaw.lightmap) ??
    str(filesRaw.lightMap) ??
    str(bakesRaw.lightmap) ??
    str(bakesRaw.lightMap);
  if (rawLight !== undefined) {
    lightmap = { path: rawLight, intensity: num(lightBake?.recommendedLightMapIntensity, 0.25) };
  } else {
    const lm = record(src.lightmap) ?? record(src.lightMap);
    if (lm !== null) {
      const file = str(lm.file) ?? str(lm.path) ?? str(lm.map);
      if (file !== undefined) {
        lightmap = {
          path: file,
          intensity: num(lm.intensity, num(lightBake?.recommendedLightMapIntensity, 0.25)),
        };
      }
    } else if (lightBake !== null) {
      const file = str(lightBake.file);
      if (file !== undefined) {
        lightmap = {
          path: file,
          intensity: num(lightBake.recommendedLightMapIntensity, 0.25),
        };
      }
    }
  }
  // A per-material lightmap hint (e.g. EmeraldFelt.lightmap) also enables it.
  for (const spec of Object.values(materialRaw)) {
    const r = record(spec);
    const lm = str(r?.lightmap) ?? str(r?.lightMap);
    if (lightmap === undefined && lm !== undefined) lightmap = { path: lm, intensity: 0.28 };
  }

  const dieFaceNormals = normalizeFaceNormals(
    dieRaw.faceNormals,
    DEFAULT_DIE_FACE_NORMALS,
    DIE_FACES,
  );
  const cubeFaceNormals = normalizeFaceNormals(
    cubeRaw.faceNormals,
    DEFAULT_CUBE_FACE_NORMALS,
    CUBE_FACES,
  );

  return {
    hasManifest,
    board: { width, depth, frameTopY, feltY, barTopY, barWidth },
    points: { columnsX, baseZ, tipZ, baseWidth, topY, honey },
    stack: {
      checkerRadius,
      checkerHeight,
      gap,
      firstEdgeInset,
      firstCenterZAbs,
      spacing,
      baseY,
      barBaseY,
    },
    die: {
      size: positive(dieRaw.size, BASE_DEFAULTS.dieSize),
      faceNormals: dieFaceNormals,
    },
    cube: {
      size: positive(cubeRaw.size, BASE_DEFAULTS.cubeSize),
      faceNormals: cubeFaceNormals,
    },
    materials,
    ao,
    lightmap,
    files: {
      board: str(filesRaw.board) ?? 'board.glb',
      pieces: str(filesRaw.pieces) ?? 'pieces.glb',
    },
    preview: str(record(src.board)?.preview) ?? str(filesRaw.preview),
  };
}

export const DEFAULT_MANIFEST: SceneManifest = normalizeManifest(null);
