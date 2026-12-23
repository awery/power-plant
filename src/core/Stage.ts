import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

/**
 * The 3D hall the plant stands in: renderer, camera, lights, floor and orbit
 * controls. Plants add their models to `scene` and never touch the renderer.
 *
 * A plant is anything from a test rig a few metres across to a unit two
 * hundred metres long, so nothing here has a fixed size: the plant states the
 * radius of its scene and the camera's range, the haze, the shadows and the
 * floor are all laid out from that (`setExtent`).
 */
/** width over height of the window the plants' viewpoints are composed for */
const DESIGN_ASPECT = 1.6;
/** The camera's field of view from top to bottom, degrees, in a view at least as wide as it is tall; and the most it opens to in a taller one. */
const FOV = 36;
const FOV_TALL = 72;

/** The backdrop the bench starts with: a dark studio. */
export const DEFAULT_BACKDROP = '#12161b';

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Blend a colour toward black (`to` = 0) or white (`to` = 255). */
function toward(c: Rgb, to: number, t: number): Rgb {
  return [c[0] + (to - c[0]) * t, c[1] + (to - c[1]) * t, c[2] + (to - c[2]) * t];
}

function css(c: Rgb): string {
  return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
}

/** The coarsest the scene is ever drawn: below this the picture is not worth having. */
const MIN_RESOLUTION = 0.5;
/** Seconds the camera must have stood still before the picture counts as at rest. */
const REST_AFTER = 0.3;

/**
 * What the resolution is steered by, while the camera moves and while it rests (see `pace`).
 * Times are of a frame, in milliseconds: over `slow` the picture is drawn coarser, by what
 * should bring the frames to `aim`. A step finer that has to be taken back within `regret`
 * seconds is not tried again for `hold` seconds, and at rest for twice as long each time it
 * fails again.
 */
interface Pace {
  slow: number;
  aim: number;
  regret: number;
  hold: number;
}
// A picture that moves has to come at the screen's own pace, or all but: it is tried a step
// finer when its frames come faster than QUICK, WAIT seconds after the last change.
const MOVING: Pace = { slow: 30, aim: 23, regret: 4, hold: 20 };
const QUICK = 19.5;
const WAIT = 2;
// One that stands still may come at half that pace, and be the finer for it. (On a screen
// that shows 60 frames a second a frame takes 17, 33 or 50 ms and nothing between: the figures
// stand clear of those.) Its frames have to be slow for SLOW_FOR seconds on end before it gives way.
const RESTING: Pace = { slow: 40, aim: 26, regret: 8, hold: 300 };
const SLOW_FOR = 2;

/** The resolution found for one of the two states, and what is known about going higher. */
interface Level {
  value: number;
  /** not to be passed for now: it was too slow up there */
  ceiling: number;
  ceilingAge: number;
  ceilingFor: number;
  /** how long the next ceiling will stand */
  hold: number;
  /** where the last step up started from, while it is still on trial */
  raisedFrom: number;
}

function level(pace: Pace): Level {
  return { value: 1, ceiling: 1, ceilingAge: 0, ceilingFor: pace.hold, hold: pace.hold, raisedFrom: 0 };
}

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly controls: OrbitControls;
  /** height of the floor below the model's origin */
  floorY = 0;
  /** radius of the scene, metres */
  extent = 2;

  /** base colour of the backdrop, as '#rrggbb' */
  backdrop = DEFAULT_BACKDROP;
  /** how light the backdrop is: 0 black, 1 white */
  lightness = 0;
  /** a colour that stands out against the backdrop, for arrows and other marks drawn in the scene */
  readonly ink = new THREE.Color(0xefefef);

  private key: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  /** half-width of the shadow map's footprint when it was last laid out, metres */
  private shadowHalf = 0;
  /**
   * For a scene in which nothing large moves: the shadows are drawn again only when the light
   * has moved, when asked (`shadowsChanged`), and now and then for the sake of the small things
   * that do turn. Drawing them is a second pass over the whole scene, which a large plant
   * cannot afford every frame.
   */
  staticShadows = false;
  /**
   * The share of the screen's own resolution the scene is drawn at. A large plant in section
   * costs a modest graphics card about as much as it has pixels to fill, so when the frames come
   * too slowly the picture is drawn coarser, and finer again once there is time to spare.
   */
  resolution = 1;
  /** Set to false to draw at full resolution whatever it costs. */
  adaptive = true;
  /** Told of every change of `resolution`: what is drawn to a size in pixels has to follow. */
  onResolution: (share: number) => void = () => {};
  private readonly fullRatio: number;
  private frameMs = MOVING.aim;
  private sinceChange = 0;
  private readonly inMotion = level(MOVING);
  private readonly atRest = level(RESTING);
  private resting = false;
  /** seconds since the picture last moved as a whole */
  private still = 0;
  /** seconds the frames of a picture at rest have been slow without a break */
  private slowFor = 0;
  /** seconds still to pass before frame times count again (see `settle`) */
  private grace = 0;
  private readonly seenAt = new THREE.Vector3(NaN, NaN, NaN);
  private readonly seenTurn = new THREE.Quaternion();
  private shadowStale = true;
  private shadowAge = 0;
  private readonly shadowFrom = new THREE.Vector3(NaN, NaN, NaN);
  private floor: THREE.Group;
  private floorCanvas = document.createElement('canvas');
  private floorMap: THREE.CanvasTexture | null = null;
  private backdropCanvas = document.createElement('canvas');
  private backdropMap: THREE.CanvasTexture | null = null;
  private fly: { t: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3 } | null = null;
  private resizeObserver: ResizeObserver;
  /** How far the picture is moved out from under an overlay, right and down, in pixels: where it is, and where it is going. */
  private shift = { x: 0, y: 0, toX: 0, toY: 0 };
  /** How much of a whole the chosen viewpoint shows: 0 for a close look at one thing, 1 for the scene from afar. */
  private overview = 1;

  constructor(readonly container: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.fullRatio = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(this.fullRatio);
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;
    container.appendChild(renderer.domElement);
    renderer.domElement.classList.add('stage-canvas');

    this.labels = new CSS2DRenderer();
    this.labels.domElement.classList.add('stage-labels');
    container.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 80);
    this.camera.position.set(1.7, 0.75, 2.1);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomSpeed = 0.9;
    // never look up at the plant from under the floor
    this.controls.maxPolarAngle = Math.PI * 0.497;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener('start', () => (this.fly = null));

    // reflections: a neutral studio, so the metal reads as metal
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();
    this.scene.fog = new THREE.Fog(0x0e1114, 9, 26);

    this.hemi = new THREE.HemisphereLight(0xcfe0ff, 0x2a2622, 0.3);
    this.scene.add(this.hemi);
    const key = new THREE.DirectionalLight(0xfff2e0, 2.1);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    this.key = key;
    this.scene.add(key, key.target);
    this.rim = new THREE.DirectionalLight(0x9fc4ff, 0.7);
    this.scene.add(this.rim, this.rim.target);
    this.fillLight = new THREE.DirectionalLight(0xffffff, 0.3);
    this.scene.add(this.fillLight, this.fillLight.target);

    this.floor = this.makeFloor();
    this.scene.add(this.floor);
    this.setBackdrop(DEFAULT_BACKDROP);
    this.setExtent(2, -1.3);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /**
   * Lay the hall out for a scene of the given radius: how far the camera may
   * go, where the haze begins, how large the floor is.
   *
   * @param extent radius of the scene, metres
   * @param floorY height of the ground relative to the model's origin, metres
   */
  setExtent(extent: number, floorY = 0): void {
    this.extent = extent;
    this.floorY = floorY;
    this.floor.position.y = floorY;
    this.floor.scale.setScalar(extent * 4);
    if (this.floorMap) this.floorMap.repeat.setScalar(Math.max(1, Math.round(extent / 8)));
    this.controls.minDistance = Math.max(0.12, extent * 0.004);
    this.controls.maxDistance = extent * 4.5;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = extent * 4.5;
    fog.far = extent * 13;
    this.shadowHalf = 0;
    this.layOut();
  }

  /**
   * The clip planes and the shadow map follow the camera: close to a part
   * they are tight round it, which is what gives a sharp shadow and a deep
   * depth buffer at a hand's breadth as well as from across the site.
   */
  private layOut(): void {
    const target = this.controls.target;
    const dist = this.camera.position.distanceTo(target);
    const near = Math.max(0.01, Math.min(dist * 0.02, this.extent * 0.05));
    const far = dist + this.extent * 14;
    if (Math.abs(near - this.camera.near) > near * 0.05 || Math.abs(far - this.camera.far) > far * 0.05) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }

    // lights stand off from whatever is being looked at
    const reach = this.extent * 2.2;
    this.key.target.position.copy(target);
    this.key.position.set(target.x + 0.44 * reach, target.y + 0.72 * reach, target.z + 0.54 * reach);
    this.rim.target.position.copy(target);
    this.rim.position.set(target.x - 0.72 * reach, target.y + 0.38 * reach, target.z - 0.6 * reach);
    this.fillLight.target.position.copy(target);
    this.fillLight.position.set(target.x - 0.44 * reach, target.y - 0.15 * reach, target.z + 0.88 * reach);

    // the shadow map covers what is in view, in a few steps of size so that it does not shimmer with every zoom
    const want = Math.min(this.extent * 1.15, Math.max(this.extent * 0.03, dist * 0.75));
    const step = Math.pow(1.5, Math.ceil(Math.log(want) / Math.log(1.5)));
    const half = Math.min(this.extent * 1.15, step);
    if (half !== this.shadowHalf) {
      this.shadowHalf = half;
      const sc = this.key.shadow.camera;
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.near = Math.max(0.1, reach - this.extent * 1.6);
      sc.far = reach + this.extent * 1.6;
      sc.updateProjectionMatrix();
      this.key.shadow.bias = -0.0001 * (half / 2.2);
      this.key.shadow.normalBias = 0.012 * (half / 2.2);
      this.key.shadow.needsUpdate = true;
    }
  }

  /**
   * Viewpoints are composed for a wide window. In a narrower viewport the
   * camera backs away along its line of sight so the same width stays in frame.
   */
  private fitted(position: [number, number, number], target: [number, number, number]): THREE.Vector3 {
    const t = new THREE.Vector3(...target);
    // only part of the way: a little cropping at the sides beats a small model.
    // (A view taller than wide takes in what a square one does: see resize.)
    const back = Math.min(1.6, Math.max(1, Math.pow(DESIGN_ASPECT / Math.max(1, this.camera.aspect), 0.55)));
    return new THREE.Vector3(...position).sub(t).multiplyScalar(back).add(t);
  }

  /**
   * Say how much of the top left corner of the view an overlay covers, in pixels. When that
   * is a good part of the view the picture is moved part of the way out from under it: what
   * the camera looks at then sits off the middle of the view. A scene seen from afar is wide,
   * and goes down into the strip below the overlay; a close look at one thing goes less far
   * down and a little to the right.
   */
  setCover(width: number, height: number): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const covers = width > 0.3 * w && height > 0.25 * h;
    const f = this.overview;
    this.shift.toX = covers ? Math.round(Math.min(0.08 * (1 - f) * w, 0.2 * width)) : 0;
    this.shift.toY = covers ? Math.round(Math.min((0.1 + 0.1 * f) * h, 0.4 * height)) : 0;
  }

  private applyShift(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    if (this.shift.x === 0 && this.shift.y === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, -this.shift.x, -this.shift.y, w, h);
  }

  private viewpoint(position: [number, number, number], target: [number, number, number]): void {
    const far = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]) / this.extent;
    this.overview = Math.min(1, Math.max(0, (far - 0.5) / 0.5));
  }

  /** Move the camera smoothly to a new viewpoint. */
  flyTo(position: [number, number, number], target: [number, number, number], seconds = 0.9): void {
    this.viewpoint(position, target);
    this.fly = {
      t: 0,
      dur: seconds,
      p0: this.camera.position.clone(),
      p1: this.fitted(position, target),
      t0: this.controls.target.clone(),
      t1: new THREE.Vector3(...target),
    };
  }

  jumpTo(position: [number, number, number], target: [number, number, number]): void {
    this.viewpoint(position, target);
    this.fly = null;
    this.camera.position.copy(this.fitted(position, target));
    this.controls.target.set(...target);
    this.controls.update();
  }

  render(dt: number): void {
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / f.dur);
      const k = f.t * f.t * (3 - 2 * f.t);
      this.camera.position.lerpVectors(f.p0, f.p1, k);
      this.controls.target.lerpVectors(f.t0, f.t1, k);
      if (f.t >= 1) this.fly = null;
    }
    this.controls.update();
    const s = this.shift;
    if (s.x !== s.toX || s.y !== s.toY) {
      const k = Math.min(1, dt * 6);
      s.x = Math.abs(s.toX - s.x) < 0.5 ? s.toX : s.x + (s.toX - s.x) * k;
      s.y = Math.abs(s.toY - s.y) < 0.5 ? s.toY : s.y + (s.toY - s.y) * k;
      this.applyShift();
    }
    this.layOut();
    this.pace(dt);
    const shadows = this.renderer.shadowMap;
    if (this.staticShadows) {
      shadows.autoUpdate = false;
      const moved = this.shadowFrom.distanceToSquared(this.key.position) > 1e-6;
      if (moved || this.shadowStale || ++this.shadowAge >= 40 || this.key.shadow.needsUpdate) {
        shadows.needsUpdate = true;
        this.shadowFrom.copy(this.key.position);
        this.shadowStale = false;
        this.shadowAge = 0;
      }
    } else shadows.autoUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  /**
   * Keeps the frames coming, and the picture still. Every change of resolution redraws the whole
   * scene on another grid of pixels, which shows as a small jump of everything at once: nothing
   * to notice while the camera moves, but a fault in a picture that stands still, and one that
   * came back every few seconds when a single resolution was steered by the frame times alone,
   * since those waver about any limit they are held to. So there are two resolutions. While the
   * camera moves, the one that keeps the frames near the screen's own pace, followed freely.
   * Once it rests, the finest that still gives some 30 frames a second, taken in one step as the
   * camera stops. A picture at rest is only ever made coarser, and only when its frames have
   * been really slow for a while; a step finer is tried as the camera comes to rest, and what
   * did not hold is left alone for minutes.
   */
  private pace(dt: number): void {
    if (dt <= 0) return;
    if (!this.adaptive) {
      if (this.resolution !== 1) this.setResolution(1);
      return;
    }
    const cam = this.camera;
    const s = this.shift;
    const moved = this.fly !== null || s.x !== s.toX || s.y !== s.toY || !cam.position.equals(this.seenAt) || !cam.quaternion.equals(this.seenTurn);
    this.seenAt.copy(cam.position);
    this.seenTurn.copy(cam.quaternion);
    this.still = moved ? 0 : this.still + dt;
    const resting = this.still >= REST_AFTER;
    if (this.grace > 0) {
      this.grace -= dt;
      this.resting = resting;
      return;
    }
    const rest = this.atRest;
    const motion = this.inMotion;
    for (const l of [motion, rest]) {
      l.ceilingAge += dt;
      if (l.ceilingAge > l.ceilingFor) l.ceiling = 1;
    }
    if (resting !== this.resting) {
      this.resting = resting;
      // each state is judged on its own frames
      this.frameMs = (resting ? RESTING : MOVING).aim;
      this.slowFor = 0;
      if (resting && rest.raisedFrom === 0 && rest.value < rest.ceiling - 0.01) {
        rest.raisedFrom = rest.value;
        rest.value = Math.min(rest.ceiling, rest.value * 1.15);
      }
      // in motion the picture is never finer than at rest
      this.setResolution(resting ? rest.value : Math.min(motion.value, rest.value));
      return;
    }
    this.frameMs += (dt * 1000 - this.frameMs) * 0.08;
    this.sinceChange += dt;
    if (this.sinceChange < 1) return;
    const pace = resting ? RESTING : MOVING;
    const found = resting ? rest : motion;
    if (found.raisedFrom > 0 && this.sinceChange >= pace.regret) {
      // the step up has stood
      found.raisedFrom = 0;
      found.hold = pace.hold;
    }
    const slow = this.frameMs > pace.slow && this.resolution > MIN_RESOLUTION;
    this.slowFor = slow && resting ? this.slowFor + dt : 0;
    if (slow && (!resting || this.slowFor >= SLOW_FOR)) {
      found.value = Math.max(MIN_RESOLUTION, this.resolution * Math.max(0.6, Math.sqrt(pace.aim / this.frameMs)));
      if (resting) {
        // what was too slow is not gone back to for a while, whether it was a step up or where the picture stood
        found.ceiling = found.raisedFrom > 0 ? found.raisedFrom : found.value;
        found.ceilingAge = 0;
        found.ceilingFor = found.hold;
        if (found.raisedFrom > 0) {
          found.value = found.raisedFrom;
          found.hold = Math.min(3600, found.hold * 2);
        }
        motion.value = Math.min(motion.value, found.value);
      } else if (found.raisedFrom > 0) {
        found.ceiling = found.raisedFrom;
        found.ceilingAge = 0;
      }
      found.raisedFrom = 0;
      this.frameMs = pace.aim;
      this.slowFor = 0;
      this.setResolution(found.value);
    } else if (!resting && this.frameMs < QUICK && this.sinceChange > WAIT && this.resolution < Math.min(motion.ceiling, rest.value) - 0.01) {
      motion.raisedFrom = this.resolution;
      motion.value = Math.min(motion.ceiling, rest.value, this.resolution * 1.15);
      this.frameMs = pace.aim;
      this.setResolution(motion.value);
    }
  }

  /**
   * A new scene has just been put up. Its first seconds say nothing of what it costs to draw
   * (shaders are being built, the plant is still arriving): the resolution starts again from
   * the finest and takes no notice of frame times for a moment.
   */
  settle(seconds = 5): void {
    this.grace = seconds;
    for (const [l, pace] of [
      [this.inMotion, MOVING],
      [this.atRest, RESTING],
    ] as [Level, Pace][]) Object.assign(l, level(pace));
    this.frameMs = MOVING.aim;
    this.slowFor = 0;
    if (this.adaptive) this.setResolution(1);
  }

  private setResolution(share: number): void {
    this.sinceChange = 0;
    if (share === this.resolution) return;
    this.resolution = share;
    this.renderer.setPixelRatio(this.fullRatio * share);
    this.onResolution(share);
  }

  /** Something that casts a shadow has changed: a section moved, a part was hidden. */
  shadowsChanged(): void {
    this.shadowStale = true;
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    // A view taller than it is wide (a phone held upright) keeps the width of its field: the camera
    // opens up and down instead of closing in at the sides, which would leave a strip of the plant.
    const half = Math.tan((FOV * Math.PI) / 360);
    this.camera.fov = w >= h ? FOV : Math.min(FOV_TALL, (Math.atan((half * h) / w) * 360) / Math.PI);
    this.camera.updateProjectionMatrix();
    this.applyShift();
  }

  /**
   * Repaint the hall round one colour: the backdrop, the floor, the haze
   * in the distance and the light the room throws back on the plant all
   * follow it, so a pale backdrop also means a brighter, airier scene.
   */
  setBackdrop(color: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(color)) color = DEFAULT_BACKDROP;
    this.backdrop = color.toLowerCase();
    const base = parseHex(this.backdrop);
    const L = (0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2]) / 255;
    this.lightness = L;
    this.ink.set(L > 0.5 ? 0x20242a : 0xefefef);

    // backdrop: a soft gradient, a little lighter overhead and darker toward the ground
    const bc = this.backdropCanvas;
    bc.width = 16;
    bc.height = 256;
    const bg = bc.getContext('2d')!;
    const grad = bg.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, css(toward(base, 255, 0.04 + 0.3 * L)));
    grad.addColorStop(0.55, css(base));
    grad.addColorStop(1, css(toward(base, 0, 0.38 - 0.24 * L)));
    bg.fillStyle = grad;
    bg.fillRect(0, 0, 16, 256);
    if (!this.backdropMap) {
      this.backdropMap = new THREE.CanvasTexture(bc);
      this.backdropMap.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = this.backdropMap;
    }
    this.backdropMap.needsUpdate = true;

    // floor: painted in the same colour, with a faint grid that contrasts with it
    const fc = this.floorCanvas;
    const size = 1024;
    fc.width = fc.height = size;
    const g = fc.getContext('2d')!;
    g.fillStyle = css(toward(toward(base, 255, 0.04), 0, 0.22 * L));
    g.fillRect(0, 0, size, size);
    g.strokeStyle = L > 0.45 ? 'rgba(0,0,0,0.085)' : 'rgba(255,255,255,0.055)';
    g.lineWidth = 2;
    const cells = 16;
    for (let i = 0; i <= cells; i++) {
      const p = (i / cells) * size;
      g.beginPath();
      g.moveTo(p, 0);
      g.lineTo(p, size);
      g.moveTo(0, p);
      g.lineTo(size, p);
      g.stroke();
    }
    if (this.floorMap) this.floorMap.needsUpdate = true;

    // the room: haze of the backdrop colour, and more bounced light the paler it is
    (this.scene.fog as THREE.Fog).color.set(this.backdrop);
    this.hemi.intensity = 0.3 + 0.75 * L;
    this.hemi.groundColor.set(0x2a2622).lerp(new THREE.Color(this.backdrop), 0.85 * L);
    this.scene.environmentIntensity = 0.42 + 0.22 * L;
  }

  private makeFloor(): THREE.Group {
    const group = new THREE.Group();
    group.position.y = this.floorY;

    // The floor is painted by setBackdrop. Its edge fades to nothing, so it
    // melts into whatever backdrop is behind it.
    this.floorCanvas.width = this.floorCanvas.height = 1024;
    const tex = new THREE.CanvasTexture(this.floorCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.floorMap = tex;

    const size = 256;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const rg = g.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.5);
    rg.addColorStop(0, '#ffffff');
    rg.addColorStop(1, '#000000');
    g.fillStyle = '#000000';
    g.fillRect(0, 0, size, size);
    g.fillStyle = rg;
    g.fillRect(0, 0, size, size);
    const fade = new THREE.CanvasTexture(c);

    const floor = new THREE.Mesh(
      // of unit radius: setExtent scales it to the scene
      new THREE.CircleGeometry(1, 64),
      new THREE.MeshStandardMaterial({ map: tex, alphaMap: fade, transparent: true, depthWrite: false, roughness: 0.82, metalness: 0.05, envMapIntensity: 0.35 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    // scaled with the group, so it stays flat
    // drawn before every other see-through thing, so they all sit on top of it
    floor.renderOrder = -10;
    group.add(floor);
    return group;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
