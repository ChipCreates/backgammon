/**
 * PBR material library for the Tabula table.
 *
 * All maps come from the user's asset pack via the Blender build's manifest
 * (`manifest.materials[name] = { albedo, normal, roughness, orm, ... }`); we do
 * NOT derive normals at runtime. GLBs are texture-free, so the renderer must
 * bind the library by semantic material slot name (docs §4).
 *
 * Baked maps: AO (linear, UV1) and the optional lightmap are applied only
 * to board GLB meshes that actually carry `uv1`, via per-mesh material clones.
 */

import * as THREE from 'three';
import type { SceneManifest, SceneMaterialSpec } from './manifest';
import { resolve3dPath } from './manifest';

export type MaterialName = string;

interface Recipe {
  color: number;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenColor: number;
  sheenRoughness: number;
  envMapIntensity: number;
  wrap: 'repeat' | 'clamp';
}

const BASE_RECIPE: Recipe = {
  color: 0x808080,
  roughness: 0.6,
  metalness: 0,
  clearcoat: 0,
  clearcoatRoughness: 0.2,
  sheen: 0,
  sheenColor: 0xffffff,
  sheenRoughness: 0.5,
  envMapIntensity: 0.8,
  wrap: 'repeat',
};

/**
 * Fallback look per semantic slot, used for scalar hints the manifest does not
 * supply and for the fully procedural (no-manifest) path. Colours are the
 * design-system material tokens; the manifest's maps and factors override them.
 */
const RECIPES: Record<string, Partial<Recipe>> = {
  FrameWalnut: {
    color: 0x6b442a,
    roughness: 0.55,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
    envMapIntensity: 0.8,
  },
  BarWalnut: {
    color: 0x6b442a,
    roughness: 0.55,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
    envMapIntensity: 0.8,
  },
  EmeraldFelt: {
    color: 0x1f5c3a,
    roughness: 0.95,
    sheen: 0.3,
    sheenColor: 0xa9d6b8,
    sheenRoughness: 0.5,
    envMapIntensity: 0.45,
  },
  OakPoint: {
    color: 0xb98a58,
    roughness: 0.5,
    clearcoat: 0.15,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.7,
  },
  DarkPoint: {
    color: 0x4a2e1e,
    roughness: 0.5,
    clearcoat: 0.15,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.7,
  },
  CheckerLight: {
    color: 0xd8cbb8,
    roughness: 0.38,
    clearcoat: 0.55,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.0,
  },
  CheckerDark: {
    color: 0x2a231e,
    roughness: 0.36,
    clearcoat: 0.55,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.0,
  },
  DieIvory: {
    color: 0xe6dcc6,
    roughness: 0.34,
    clearcoat: 0.4,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.0,
  },
  PipDark: {
    color: 0x0a0806,
    roughness: 0.36,
    envMapIntensity: 0.6,
    wrap: 'clamp',
  },
  CubeBrass: {
    color: 0xb89252,
    roughness: 0.32,
    metalness: 1,
    envMapIntensity: 1.1,
  },
  CubeFace: {
    color: 0xd8b25c,
    roughness: 0.3,
    metalness: 0.55,
    envMapIntensity: 1.0,
    wrap: 'clamp',
  },
  Brass: {
    color: 0xc8a258,
    roughness: 0.3,
    metalness: 1,
    envMapIntensity: 1.1,
  },
  DarkTrim: {
    color: 0x14100c,
    roughness: 0.52,
    envMapIntensity: 0.5,
    wrap: 'clamp',
  },
  TableLinen: {
    color: 0xffffff,
    roughness: 0.93,
    envMapIntensity: 0.4,
  },
  Plaque: {
    color: 0xb89252,
    roughness: 0.3,
    metalness: 1,
    envMapIntensity: 1.1,
  },
};

export interface TextureOptions {
  colorSpace: THREE.ColorSpace;
  wrap: 'repeat' | 'clamp';
  anisotropy: number;
}

const MAX_ANISO = 8;

function applyTextureOptions(tex: THREE.Texture, opts: TextureOptions): void {
  tex.colorSpace = opts.colorSpace;
  tex.flipY = false; // all UVs here are glTF (top-left origin) UVs
  tex.wrapS = opts.wrap === 'repeat' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = opts.wrap === 'repeat' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = opts.anisotropy;
  tex.needsUpdate = true;
}

/**
 * Owns every texture and material of the table. `load()` is async; the scene
 * shows its loading state until it resolves. Missing files are caught and the
 * material falls back to its tinted recipe so a partial asset drop still works.
 */
export class MaterialLibrary {
  readonly manifest: SceneManifest;
  readonly baseUrl: string;
  private readonly maxAniso: number;
  private readonly loader = new THREE.TextureLoader();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();
  private readonly resolved = new Map<string, THREE.Texture>();
  private readonly raw = new Map<string, THREE.Material>();
  private readonly variants = new Map<string, THREE.Material>();
  private readonly owned = new Set<THREE.Material>();

  /** Table linen texture (already configured for tiling by the scene). */
  linen: THREE.Texture | null = null;
  ao: THREE.Texture | null = null;
  light: THREE.Texture | null = null;
  aoIntensity = 0.85;
  lightIntensity = 0.25;

  constructor(manifest: SceneManifest, baseUrl: string, maxAnisotropy = MAX_ANISO) {
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this.maxAniso = Math.min(MAX_ANISO, Math.max(1, maxAnisotropy));
  }

  private url(path: string): string {
    return resolve3dPath(this.baseUrl, path);
  }

  private loadTexture(path: string, opts: TextureOptions): Promise<THREE.Texture | null> {
    const url = this.url(path);
    const key = `${url}|${opts.colorSpace}|${opts.wrap}`;
    const cached = this.textures.get(key);
    if (cached !== undefined) return cached;
    // One retry: the Blender build may be rewriting a texture while the app
    // loads (transient ERR_CONTENT_LENGTH_MISMATCH); a missing map still falls
    // back to the tinted recipe after the second failure.
    const loadOnce = (): Promise<THREE.Texture | null> =>
      new Promise<THREE.Texture | null>((resolveLoad) => {
        this.loader.load(
          url,
          (tex) => resolveLoad(tex),
          undefined,
          () => resolveLoad(null),
        );
      });
    const promise = (async (): Promise<THREE.Texture | null> => {
      let tex = await loadOnce();
      if (tex === null) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
        tex = await loadOnce();
      }
      if (tex === null) return null;
      applyTextureOptions(tex, opts);
      this.resolved.set(key, tex);
      return tex;
    })();
    this.textures.set(key, promise);
    return promise;
  }

  private async loadLightmap(path: string): Promise<THREE.Texture | null> {
    // Public builds ship the lightmap as a scaled sRGB WebP (linear light
    // x 0.5, decoded by the GPU's sRGB texture path; the manifest doubles the
    // intensity). Keep the HDR path for older local asset drops.
    if (path.toLowerCase().endsWith('.webp')) {
      const tex = await this.loadTexture(path, {
        colorSpace: THREE.SRGBColorSpace,
        wrap: 'clamp',
        anisotropy: 1,
      });
      if (tex === null) return null;
      // UV-mapped diffuse lightmap, not an equirect environment.
      tex.mapping = THREE.UVMapping;
      tex.flipY = false;
      tex.channel = 1;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      return tex;
    }

    try {
      const { HDRLoader } = await import('three/examples/jsm/loaders/HDRLoader.js');
      const loader = new HDRLoader();
      const tex = await loader.loadAsync(this.url(path));
      // This is a UV-mapped diffuse lightmap, not an equirect environment.
      tex.mapping = THREE.UVMapping;
      tex.flipY = false;
      tex.channel = 1;
      tex.colorSpace = THREE.LinearSRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      return tex;
    } catch {
      return null;
    }
  }

  /**
   * Load every map referenced by the manifest, then build the material set.
   * Resolves even if individual files are missing.
   */
  async load(): Promise<void> {
    const { manifest } = this;
    const specs = manifest.materials;

    const jobs: Promise<void>[] = [];
    for (const [name, spec] of Object.entries(specs)) {
      const wrap: 'repeat' | 'clamp' = RECIPES[name]?.wrap ?? 'repeat';
      if (spec.albedo !== undefined) {
        jobs.push(
          this.loadTexture(spec.albedo, {
            colorSpace: THREE.SRGBColorSpace,
            wrap,
            anisotropy: this.maxAniso,
          }).then(() => undefined),
        );
      }
      if (spec.normal !== undefined) {
        jobs.push(
          this.loadTexture(spec.normal, {
            colorSpace: THREE.NoColorSpace,
            wrap,
            anisotropy: this.maxAniso,
          }).then(() => undefined),
        );
      }
      for (const mapPath of [spec.roughnessMap, spec.metalnessMap, spec.orm]) {
        if (mapPath !== undefined) {
          jobs.push(
            this.loadTexture(mapPath, {
              colorSpace: THREE.NoColorSpace,
              wrap,
              anisotropy: this.maxAniso,
            }).then(() => undefined),
          );
        }
      }
    }
    await Promise.all(jobs);

    // Build the materials (all known slots, even if the manifest omits a spec).
    const names = new Set<string>([...Object.keys(specs), ...Object.keys(RECIPES)]);
    for (const name of names) {
      this.raw.set(name, this.buildMaterial(name, specs[name]));
    }

    // Baked maps: only when the manifest actually references them.
    if (manifest.ao !== undefined) {
      this.ao = await this.loadTexture(manifest.ao, {
        colorSpace: THREE.NoColorSpace,
        wrap: 'clamp',
        anisotropy: 1,
      });
      if (this.ao !== null) {
        this.ao.flipY = false;
        this.ao.channel = 1;
        this.ao.wrapS = THREE.ClampToEdgeWrapping;
        this.ao.wrapT = THREE.ClampToEdgeWrapping;
        this.ao.needsUpdate = true;
      }
      const specIntensity = specs.EmeraldFelt?.aoIntensity;
      this.aoIntensity = specIntensity ?? 0.85;
    }
    if (manifest.lightmap !== undefined) {
      this.light = await this.loadLightmap(manifest.lightmap.path);
      this.lightIntensity = manifest.lightmap.intensity;
    }

    // Linen for the table plane: clone so we can tile it independently.
    const linenSpec = specs.TableLinen;
    if (linenSpec?.albedo !== undefined) {
      const baseTex = await this.loadTexture(linenSpec.albedo, {
        colorSpace: THREE.SRGBColorSpace,
        wrap: 'repeat',
        anisotropy: this.maxAniso,
      });
      this.linen = baseTex;
    }
  }

  private loaded(path: string | undefined, colorSpace: THREE.ColorSpace, wrap: 'repeat' | 'clamp'): THREE.Texture | null {
    if (path === undefined) return null;
    const key = `${this.url(path)}|${colorSpace}|${wrap}`;
    return this.resolved.get(key) ?? null;
  }

  private buildMaterial(name: string, spec: SceneMaterialSpec | undefined): THREE.Material {
    const recipe: Recipe = { ...BASE_RECIPE, ...RECIPES[name] };
    const s = spec ?? { hasAlbedoSpec: false };
    const wrap = recipe.wrap;
    const get = (path: string | undefined, colorSpace: THREE.ColorSpace): THREE.Texture | null =>
      this.loaded(path, colorSpace, wrap);

    const albedo = get(s.albedo, THREE.SRGBColorSpace);
    const normal = get(s.normal, THREE.NoColorSpace);
    const roughnessMap = get(s.roughnessMap, THREE.NoColorSpace);
    const metalnessMap = get(s.metalnessMap, THREE.NoColorSpace);
    const orm = get(s.orm, THREE.NoColorSpace);

    const color = new THREE.Color(s.color ?? recipe.color);
    const envMapIntensity = s.envMapIntensity ?? recipe.envMapIntensity;
    const clearcoat = s.clearcoat ?? recipe.clearcoat;
    const clearcoatRoughness = s.clearcoatRoughness ?? recipe.clearcoatRoughness;
    const sheen = s.sheen ?? recipe.sheen;
    const sheenColor = new THREE.Color(s.sheenColor ?? recipe.sheenColor);
    const sheenRoughness = s.sheenRoughness ?? recipe.sheenRoughness;

    // ORM (R=AO, G=roughness, B=metalness) overrides the scalar factors.
    const roughness = orm !== null ? 1 : (s.roughness ?? recipe.roughness);
    const metalness = orm !== null ? 1 : (s.metalness ?? recipe.metalness);
    const normalScaleValue = s.normalScale ?? 1;

    const usePhysical = clearcoat > 0 || sheen > 0;
    const common = {
      name,
      color,
      map: albedo,
      normalMap: normal,
      normalScale: new THREE.Vector2(normalScaleValue, normalScaleValue),
      roughness,
      metalness,
      roughnessMap: orm ?? roughnessMap,
      metalnessMap: orm ?? metalnessMap,
      envMapIntensity,
      aoMapIntensity: 1,
      lightMapIntensity: 1,
    };
    const material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial = usePhysical
      ? new THREE.MeshPhysicalMaterial({
          ...common,
          clearcoat,
          clearcoatRoughness,
          sheen,
          sheenColor,
          sheenRoughness,
        })
      : new THREE.MeshStandardMaterial(common);
    material.name = name;

    // `normalMap` without a normal texture must not stay bound.
    if (normal === null) material.normalMap = null;
    if (albedo === null) material.map = null;
    material.needsUpdate = true;
    this.owned.add(material);
    return material;
  }

  /** Look up a material by GLB slot name (tolerating `.001` suffixes). */
  get(name: string): THREE.Material | null {
    const direct = this.raw.get(name);
    if (direct !== undefined) return direct;
    const stripped = name.replace(/\.\d+$/, '');
    return this.raw.get(stripped) ?? null;
  }

  /**
   * A per-mesh material clone with AO/lightmap bound for board geometry that
   * has UV1. Cached per (name + bake set). Falls back to the base material.
   */
  boardVariant(name: string): THREE.Material | null {
    const key = name;
    const cached = this.variants.get(key);
    if (cached !== undefined) return cached;
    const base = this.get(name);
    if (base === null) return null;
    if (this.ao === null && this.light === null) return base;
    const clone = base.clone();
    clone.name = base.name;
    if (this.ao !== null) {
      (clone as THREE.MeshStandardMaterial).aoMap = this.ao;
      (clone as THREE.MeshStandardMaterial).aoMapIntensity = this.aoIntensity;
    }
    if (this.light !== null) {
      (clone as THREE.MeshStandardMaterial).lightMap = this.light;
      (clone as THREE.MeshStandardMaterial).lightMapIntensity = this.lightIntensity;
    }
    clone.needsUpdate = true;
    this.variants.set(key, clone);
    this.owned.add(clone);
    return clone;
  }

  dispose(): void {
    for (const mat of this.owned) mat.dispose();
    this.owned.clear();
    this.raw.clear();
    this.variants.clear();
    for (const tex of this.resolved.values()) tex.dispose();
    this.resolved.clear();
    if (this.light !== null) this.light.dispose();
    this.ao = null;
    this.light = null;
    this.linen = null;
  }
}
