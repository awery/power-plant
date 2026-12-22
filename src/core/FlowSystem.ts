import * as THREE from 'three';

/**
 * Shows fluids as particles travelling along paths.
 *
 * A plant describes each pipe, header or duct as a path through space and
 * then, every frame, tells each path how fast its fluid is moving, how much of
 * it there is and what colour it has. All particles of all paths are drawn in
 * one draw call. A second, faint pass draws the particles that are hidden
 * behind metal, so a flow can still be followed through a closed housing.
 */

export interface FlowPathOptions {
  /** group id, used by the legend toggles */
  group: string;
  /** control points of the path, in the plant's coordinates */
  points: THREE.Vector3[];
  /** how far particles spread sideways from the centre line, m */
  radius?: number;
  /**
   * The share of that radius about the centre line that is left empty, 0..1. A flow inside a
   * closed pipe cannot be seen; with its particles kept outside the pipe's wall it rides along
   * the pipe instead, which is how the flows of a plant full of pipes are shown.
   */
  hollow?: number;
  /** number of particles */
  count: number;
  /** diameter of a particle, m */
  size?: number;
  /** colour stops along the path (hex); one colour or several */
  colors?: number[];
  /** fraction of the path over which particles fade in and out */
  fadeIn?: number;
  fadeOut?: number;
  /** follow the control points as straight segments instead of a smooth curve */
  straight?: boolean;
  /** radius can change along the path: multiplier at the start and at the end */
  taper?: [number, number];
  /** distance between the samples the centre line is stored at, m (default: a fifth of the radius, no fewer than 12 samples and no more than 240) */
  sampleStep?: number;
}

const tmpColor = new THREE.Color();

export class FlowPath {
  /** visual speed along the path, m/s; negative runs backwards */
  speed = 0;
  /** fraction of the particles that are shown, 0..1 */
  density = 1;
  /** overall opacity, 0..1 */
  alpha = 1;
  /** colour stops, may be changed every frame */
  readonly colors: THREE.Color[];
  readonly group: string;
  readonly length: number;
  visible = true;

  readonly count: number;
  readonly radius: number;
  readonly hollow: number;
  readonly size: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  readonly taper: [number, number];

  // sampled centre line and frames
  readonly n: number;
  readonly P: Float32Array;
  readonly N: Float32Array;
  readonly B: Float32Array;

  // particles
  readonly u: Float32Array;
  readonly ox: Float32Array;
  readonly oy: Float32Array;
  readonly rank: Float32Array;
  readonly pace: Float32Array;

  constructor(o: FlowPathOptions) {
    this.group = o.group;
    this.count = o.count;
    this.radius = o.radius ?? 0.006;
    this.hollow = Math.min(1, Math.max(0, o.hollow ?? 0));
    this.size = o.size ?? 0.012;
    this.fadeIn = o.fadeIn ?? 0.06;
    this.fadeOut = o.fadeOut ?? 0.06;
    this.taper = o.taper ?? [1, 1];
    this.colors = (o.colors ?? [0xffffff]).map((c) => new THREE.Color(c));

    const curve: THREE.Curve<THREE.Vector3> = o.straight
      ? (() => {
          const path = new THREE.CurvePath<THREE.Vector3>();
          for (let i = 0; i < o.points.length - 1; i++) path.add(new THREE.LineCurve3(o.points[i], o.points[i + 1]));
          return path;
        })()
      : new THREE.CatmullRomCurve3(o.points, false, 'centripetal');
    this.length = curve.getLength();
    const n = (this.n = Math.max(12, Math.min(240, Math.ceil(this.length / (o.sampleStep ?? Math.max(0.012, this.radius * 2))))));
    this.P = new Float32Array(n * 3);
    this.N = new Float32Array(n * 3);
    this.B = new Float32Array(n * 3);
    const frames = curve.computeFrenetFrames(n - 1, false);
    const p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      curve.getPointAt(i / (n - 1), p);
      p.toArray(this.P, i * 3);
      frames.normals[i].toArray(this.N, i * 3);
      frames.binormals[i].toArray(this.B, i * 3);
    }

    this.u = new Float32Array(this.count);
    this.ox = new Float32Array(this.count);
    this.oy = new Float32Array(this.count);
    this.rank = new Float32Array(this.count);
    this.pace = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      this.u[i] = (i + Math.random()) / this.count;
      this.rank[i] = Math.random();
      this.pace[i] = 0.8 + 0.4 * Math.random();
      this.reseed(i);
    }
  }

  reseed(i: number): void {
    // uniform over a disc, or over the ring that is left of it
    const a = Math.random() * Math.PI * 2;
    const h = this.hollow * this.hollow;
    const r = Math.sqrt(h + (1 - h) * Math.random());
    this.ox[i] = Math.cos(a) * r;
    this.oy[i] = Math.sin(a) * r;
  }

  setColor(...hex: number[]): void {
    for (let i = 0; i < this.colors.length; i++) this.colors[i].setHex(hex[Math.min(i, hex.length - 1)]);
  }

  colorAt(t: number, out: THREE.Color): THREE.Color {
    const c = this.colors;
    if (c.length === 1) return out.copy(c[0]);
    const x = t * (c.length - 1);
    const i = Math.min(c.length - 2, Math.floor(x));
    return out.copy(c[i]).lerp(c[i + 1], x - i);
  }
}

const VERT = /* glsl */ `
  attribute vec4 pcolor;
  attribute float psize;
  uniform float uScale;
  uniform float uMinPx;
  uniform float uMinRef;
  varying vec4 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // a particle that is shown never shrinks to nothing, however far away it is
    // the smallest particles are let off part of the minimum, or a bundle of thin lines would be a haze from afar
    float least = uMinPx * (uMinRef > 0.0 ? clamp(psize / uMinRef, 0.3, 1.0) : 1.0);
    gl_PointSize = psize > 0.0 ? clamp(psize * uScale / max(0.05, -mv.z), least, 64.0) : 0.0;
    gl_Position = projectionMatrix * mv;
    vColor = pcolor;
  }
`;

const FRAG = /* glsl */ `
  uniform float uAlpha;
  uniform float uRim;
  varying vec4 vColor;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = dot(d, d) * 4.0;
    if (r > 1.0) discard;
    float a = 1.0 - r;
    // on a dark backdrop a soft glowing dot; on a pale one a firmer dot with a
    // darker rim, which is what keeps a light-coloured particle readable there
    float soft = a * (0.55 + 0.45 * a);
    float firm = smoothstep(0.0, 0.3, a);
    vec3 rgb = mix(vColor.rgb, vColor.rgb * 0.3, uRim * smoothstep(0.3, 0.95, r));
    gl_FragColor = vec4(rgb, vColor.a * mix(soft, firm, uRim) * uAlpha);
    #include <colorspace_fragment>
  }
`;

export class FlowSystem {
  readonly object = new THREE.Group();
  readonly paths: FlowPath[] = [];
  /** show particles hidden behind metal as a faint trace */
  xray = true;
  /** when set, a particle at a point for which this is true is not drawn: it has been cut away with everything round it */
  removed: ((x: number, y: number, z: number) => boolean) | null = null;
  /** radius of the scene the paths lie in, m */
  extent = 2;
  /** the smallest a shown particle is drawn, in device pixels: keeps the flows of a large plant visible from across the site */
  set minPixels(px: number) {
    this.uMinPx.value = px;
  }
  /** particles of this size (m) and larger get the whole of `minPixels`, smaller ones in proportion; 0 gives it to all */
  set minPixelsFrom(size: number) {
    this.uMinRef.value = size;
  }
  /** 0 on a dark backdrop, 1 on a pale one: how firmly the particles are outlined */
  set contrast(v: number) {
    this.uRim.value = Math.min(1, Math.max(0, v));
    this.uBehind.value = 0.16 + 0.14 * this.uRim.value;
  }

  private geometry: THREE.BufferGeometry | null = null;
  private position!: THREE.BufferAttribute;
  private color!: THREE.BufferAttribute;
  private psize!: THREE.BufferAttribute;
  private front: THREE.Points | null = null;
  private behind: THREE.Points | null = null;
  private hiddenGroups = new Set<string>();
  private uScale = { value: 800 };
  private uMinPx = { value: 0 };
  private uMinRef = { value: 0 };
  private uRim = { value: 0 };
  private uFront = { value: 1 };
  private uBehind = { value: 0.16 };
  private dirty = false;

  addPath(options: FlowPathOptions): FlowPath {
    const p = new FlowPath(options);
    p.visible = !this.hiddenGroups.has(p.group);
    this.paths.push(p);
    this.dirty = true;
    return p;
  }

  clear(): void {
    this.paths.length = 0;
    this.hiddenGroups.clear();
    this.uMinPx.value = 0;
    this.uMinRef.value = 0;
    this.dirty = true;
    this.rebuild();
  }

  setGroupVisible(group: string, visible: boolean): void {
    if (visible) this.hiddenGroups.delete(group);
    else this.hiddenGroups.add(group);
    for (const p of this.paths) if (p.group === group) p.visible = visible;
  }

  private rebuild(): void {
    this.dirty = false;
    if (this.front) this.object.remove(this.front);
    if (this.behind) this.object.remove(this.behind);
    this.geometry?.dispose();
    (this.front?.material as THREE.Material | undefined)?.dispose();
    (this.behind?.material as THREE.Material | undefined)?.dispose();
    this.front = this.behind = null;
    this.geometry = null;
    let total = 0;
    for (const p of this.paths) total += p.count;
    if (total === 0) return;

    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.color = new THREE.BufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.psize = new THREE.BufferAttribute(new Float32Array(total), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.position);
    g.setAttribute('pcolor', this.color);
    g.setAttribute('psize', this.psize);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(50, this.extent * 20));
    this.geometry = g;

    const make = (behind: boolean) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uScale: this.uScale, uMinPx: this.uMinPx, uMinRef: this.uMinRef, uRim: this.uRim, uAlpha: behind ? this.uBehind : this.uFront },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        depthFunc: behind ? THREE.GreaterDepth : THREE.LessEqualDepth,
        blending: THREE.NormalBlending,
      });
    this.front = new THREE.Points(g, make(false));
    this.behind = new THREE.Points(g, make(true));
    this.front.frustumCulled = this.behind.frustumCulled = false;
    this.front.renderOrder = 20;
    this.behind.renderOrder = 19;
    this.object.add(this.behind, this.front);
  }

  /**
   * @param dt wall-clock seconds since the previous frame
   * @param camera used to size the sprites
   * @param viewportHeight in device pixels
   */
  update(dt: number, camera: THREE.PerspectiveCamera, viewportHeight: number): void {
    if (this.dirty) this.rebuild();
    if (!this.geometry) return;
    this.uScale.value = (viewportHeight * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
    if (this.behind) this.behind.visible = this.xray;

    const pos = this.position.array as Float32Array;
    const col = this.color.array as Float32Array;
    const siz = this.psize.array as Float32Array;
    const removed = this.removed;
    let k = 0;
    for (const path of this.paths) {
      const { count, P, N, B, n, u, ox, oy, rank, pace } = path;
      const show = path.visible && path.alpha > 0.003 && path.density > 0.003;
      if (!show) {
        for (let i = 0; i < count; i++) siz[k + i] = 0;
        k += count;
        continue;
      }
      const du = (path.speed * dt) / path.length;
      const stops = path.colors.length;
      const fi = path.fadeIn;
      const fo = path.fadeOut;
      const r0 = path.radius * path.taper[0];
      const r1 = path.radius * path.taper[1];
      for (let i = 0; i < count; i++, k++) {
        let t = u[i] + du * pace[i];
        if (t >= 1) {
          t -= Math.floor(t);
          path.reseed(i);
        } else if (t < 0) {
          t -= Math.floor(t);
          path.reseed(i);
        }
        u[i] = t;
        if (rank[i] > path.density) {
          siz[k] = 0;
          continue;
        }
        const x = t * (n - 1);
        const i0 = Math.min(n - 2, x | 0);
        const f = x - i0;
        const a = i0 * 3;
        const b = a + 3;
        const r = r0 + (r1 - r0) * t;
        const sx = ox[i] * r;
        const sy = oy[i] * r;
        const k3 = k * 3;
        pos[k3] = P[a] + (P[b] - P[a]) * f + N[a] * sx + B[a] * sy;
        pos[k3 + 1] = P[a + 1] + (P[b + 1] - P[a + 1]) * f + N[a + 1] * sx + B[a + 1] * sy;
        pos[k3 + 2] = P[a + 2] + (P[b + 2] - P[a + 2]) * f + N[a + 2] * sx + B[a + 2] * sy;
        if (removed && removed(pos[k3], pos[k3 + 1], pos[k3 + 2])) {
          siz[k] = 0;
          continue;
        }
        let fade = 1;
        if (fi > 0 && t < fi) fade = t / fi;
        else if (fo > 0 && t > 1 - fo) fade = (1 - t) / fo;
        const k4 = k * 4;
        if (stops === 1) {
          const c = path.colors[0];
          col[k4] = c.r;
          col[k4 + 1] = c.g;
          col[k4 + 2] = c.b;
        } else {
          path.colorAt(t, tmpColor);
          col[k4] = tmpColor.r;
          col[k4 + 1] = tmpColor.g;
          col[k4 + 2] = tmpColor.b;
        }
        col[k4 + 3] = path.alpha * fade;
        siz[k] = path.size;
      }
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
    this.psize.needsUpdate = true;
  }

  dispose(): void {
    this.paths.length = 0;
    this.rebuild();
  }
}
