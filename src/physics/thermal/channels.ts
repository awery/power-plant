// A bank of boiling channels: fuel cooled by water that boils on its way up.
//
// Each channel is cut into nodes from bottom to top. In every node:
//
//   coolant   M dh/dt = w_in (h_below - h) + Q           enthalpy carried up by the flow
//   steam     quality x = (h - hf) / (hg - hf); the void fraction follows from a drift-flux
//             correlation, because steam rises faster than the water it shares the channel with
//   fuel      C dT/dt = fission heat - G (T_fuel - T_cladding)
//   cladding  wetted (convection, then nucleate boiling) or, past the critical heat flux, blanketed
//             in steam, which cools some twenty times worse
//
// and for each channel as a whole, the flow follows from the pressure difference across it:
//
//   I dw/dt = p_in - p_out - weight of the fluid column - friction(w, steam content)
//
// More steam means a lighter column but more friction. Channels in parallel between the same two
// pressures therefore share the flow according to their power, and a channel that boils harder
// can starve itself.
//
// Simplifications: no boiling in subcooled water (steam appears when the bulk reaches saturation);
// homogeneous two-phase friction; the cladding has no heat capacity of its own; flow never
// reverses at the inlet (check valves upstream).

import { clamp } from '../../core/mathx';
import { newSaturation, saturationAtP, steamSpecificHeat, surfaceTension, waterDensityAtEnthalpy, waterTemperature } from './water';

const G0 = 9.80665;

export interface ChannelGeometry {
  /** Heated height, m, and the number of nodes along it. */
  height: number;
  nodes: number;
  /** Flow area, m2, and hydraulic diameter, m. */
  flowArea: number;
  hydraulicDiameter: number;
  /** Cladding surface per metre of channel, m. */
  heatedPerimeter: number;
  /** Darcy friction factor of the bundle. */
  frictionFactor: number;
  /** Sum of the loss coefficients of the spacer grids over the whole height. */
  spacerLoss: number;
  /** Fuel heat capacity per metre of channel, J/(m K). */
  fuelHeatCapacity: number;
  /** Conductance from the fuel's mean temperature to the cladding surface, per metre of channel, W/(m K). */
  fuelConductance: number;
  /** Heat transfer coefficient to water at the reference mass flux, W/(m2 K), and that mass flux, kg/(m2 s). */
  htcWater: number;
  htcMassFlux: number;
  /** Heat transfer coefficient through a steam film at the reference mass flux, W/(m2 K). */
  htcFilm: number;
  /** Height of the pipe from the top of the heated length to where the pressure p_out is taken (the steam drum), m. */
  riserHeight: number;
  /** Inertia of the water in a channel and its pipes, sum of length/area, 1/m. */
  inertance: number;
}

/** How the cladding is being cooled. */
export const WETTED = 0;
export const BOILING = 1;
export const DRY = 2;

export class BoilingChannels {
  readonly nodes: number;
  readonly dz: number;

  // Per node (channel * nodes + node), bottom to top.
  /** Coolant enthalpy, J/kg. */
  readonly enthalpy: Float64Array;
  /** Steam quality by mass (flowing), void fraction by volume, mixture density kg/m3. */
  readonly quality: Float64Array;
  readonly void: Float64Array;
  readonly density: Float64Array;
  /** Temperatures, C. */
  readonly coolantT: Float64Array;
  readonly claddingT: Float64Array;
  readonly fuelT: Float64Array;
  /** Heat flux from cladding to coolant, W/m2. */
  readonly heatFlux: Float64Array;
  /** WETTED, BOILING or DRY. */
  readonly regime: Uint8Array;
  /** Heat generated in the fuel of each node, W (input). */
  readonly power: Float64Array;
  /** Heat arriving in the coolant by other routes, W (input): from the moderator, from gamma rays. */
  readonly direct: Float64Array;

  // Per channel.
  /** Mass flow in at the bottom and out at the top, kg/s. */
  readonly flowIn: Float64Array;
  readonly flowOut: Float64Array;
  /** Loss coefficients at the inlet (throttle valve and pipe) and outlet (riser), referred to the flow area (inputs). */
  readonly inletLoss: Float64Array;
  readonly outletLoss: Float64Array;
  /** Enthalpy of the water entering, J/kg (input). */
  readonly inletEnthalpy: Float64Array;
  /** Quality and enthalpy leaving. */
  readonly exitQuality: Float64Array;
  readonly exitEnthalpy: Float64Array;
  /** Smallest margin to the critical heat flux along the channel (critical over actual; below 1 the cladding dries out). */
  readonly dryoutMargin: Float64Array;

  // Boundary pressures, Pa (inputs): at the channel inlets (upstream of the inlet loss) and where the risers end.
  pIn = 8e6;
  pOut = 7e6;

  // Totals, refreshed by step().
  totalFlowIn = 0;
  totalFlowOut = 0;
  /** Steam leaving, kg/s, and the mean enthalpy of everything leaving, J/kg. */
  steamOut = 0;
  mixtureEnthalpyOut = 0;
  /** Heat passed to the coolant, W. */
  heatToCoolant = 0;
  /** Water and steam held in the heated length of all channels, kg. */
  mass = 0;
  /** Mean void fraction, and pressure at the bottom of the heated length, Pa. */
  meanVoid = 0;
  pBottom = 8e6;

  private readonly satTop = newSaturation();
  private readonly satBottom = newSaturation();

  constructor(
    readonly count: number,
    readonly geometry: ChannelGeometry,
  ) {
    const k = geometry.nodes;
    this.nodes = k;
    this.dz = geometry.height / k;
    const n = count * k;
    this.enthalpy = new Float64Array(n);
    this.quality = new Float64Array(n);
    this.void = new Float64Array(n);
    this.density = new Float64Array(n);
    this.coolantT = new Float64Array(n);
    this.claddingT = new Float64Array(n);
    this.fuelT = new Float64Array(n);
    this.heatFlux = new Float64Array(n);
    this.regime = new Uint8Array(n);
    this.power = new Float64Array(n);
    this.direct = new Float64Array(n);
    this.flowIn = new Float64Array(count);
    this.flowOut = new Float64Array(count);
    this.inletLoss = new Float64Array(count).fill(10);
    this.outletLoss = new Float64Array(count).fill(2);
    this.inletEnthalpy = new Float64Array(count);
    this.exitQuality = new Float64Array(count);
    this.exitEnthalpy = new Float64Array(count);
    this.dryoutMargin = new Float64Array(count).fill(99);
  }

  /** Fill every channel with water at the given enthalpy, at rest and cold fuel: a starting point for settle(). */
  fill(h: number, flow: number): void {
    const t = waterTemperature(h);
    this.enthalpy.fill(h);
    this.quality.fill(0);
    this.void.fill(0);
    this.density.fill(waterDensityAtEnthalpy(h));
    this.coolantT.fill(t);
    this.claddingT.fill(t);
    this.fuelT.fill(t);
    this.heatFlux.fill(0);
    this.regime.fill(WETTED);
    this.inletEnthalpy.fill(h);
    this.flowIn.fill(flow);
    this.flowOut.fill(flow);
  }

  /**
   * Bring the bank to the steady state that belongs to its present inputs. Each pass is a step of
   * unlimited length: storage terms drop out and only the balances remain.
   */
  settle(passes = 60): void {
    for (let i = 0; i < passes; i++) this.step(1e9, 0.5);
  }

  /**
   * Advance by dt seconds. `relax` below 1 damps the flow update, for use by settle() only.
   */
  step(dt: number, relax = 1): void {
    const g = this.geometry;
    const { nodes, dz, count } = this;
    const area = g.flowArea;
    const volume = area * dz;
    const heated = g.heatedPerimeter * dz;
    const cFuel = g.fuelHeatCapacity * dz;
    const gFuel = g.fuelConductance * dz;
    const invDt = 1 / dt;

    // Saturation properties vary with height through the pressure; taken linear between the ends.
    const top = saturationAtP(this.pOut, this.satTop);
    const bottom = saturationAtP(Math.max(this.pOut, this.pBottom), this.satBottom);
    const pMean = 0.5 * (top.p + bottom.p);
    const tSatMean = 0.5 * (top.t + bottom.t);
    // drift velocity of steam through water (Rouhani-Axelsson), without its (1 - x) factor
    const sigma = surfaceTension(tSatMean);
    const rhofMean = 0.5 * (top.rhof + bottom.rhof);
    const rhogMean = 0.5 * (top.rhog + bottom.rhog);
    const drift = (1.18 * Math.pow(G0 * sigma * (rhofMean - rhogMean), 0.25)) / Math.sqrt(rhofMean);
    // nucleate boiling wall superheat (Thom): dT = 22.65 sqrt(q in MW/m2) exp(-p / 8.7 MPa)
    const thom = 22.65e-3 * Math.exp(-pMean / 8.7e6);
    // critical heat flux and quality (Levitan and Lantsman, for an 8 mm tube), pressure part
    const pr = clamp(pMean / 9.8e6, 0.3, 2);
    const dFactor = Math.pow(0.008 / g.hydraulicDiameter, 0.5);
    const chfBase = (10.3 - 7.8 * pr + 1.6 * pr * pr) * 1e6 * dFactor;
    const chfExponent = 1.2 * 0.25 * (pr - 1);
    const xCritBase = (0.39 + 1.57 * pr - 2.04 * pr * pr + 0.68 * pr * pr * pr) * Math.pow(0.008 / g.hydraulicDiameter, 0.15);
    const cpSteam = steamSpecificHeat(pMean, 50);

    let sumIn = 0;
    let sumOut = 0;
    let sumSteam = 0;
    let sumEnergyOut = 0;
    let sumHeat = 0;
    let sumMass = 0;
    let sumVoid = 0;
    let sumInternalDrop = 0;

    for (let c = 0; c < count; c++) {
      const base = c * nodes;
      let w = this.flowIn[c]!;
      const flux = Math.max(w, 1e-3) / area;
      const fluxK = clamp(flux, 200, 5000) / 1000;
      const lnFlux = Math.log(fluxK);
      const xCrit = Math.min(0.95, xCritBase / Math.sqrt(fluxK));
      const htc = Math.max(500, g.htcWater * Math.pow(flux / g.htcMassFlux, 0.8));
      const htcFilm = Math.max(150, g.htcFilm * Math.pow(flux / g.htcMassFlux, 0.8));

      let hBelow = this.inletEnthalpy[c]!;
      let weight = 0; // sum of rho g dz
      let friction = 0; // sum of (loss coefficient / density) over the heated length
      let margin = 99;
      const kNode = (g.frictionFactor * dz) / g.hydraulicDiameter + g.spacerLoss / nodes;

      for (let k = 0; k < nodes; k++) {
        const i = base + k;
        const f = (k + 0.5) / nodes; // 0 at the bottom, 1 at the top
        const hf = bottom.hf + (top.hf - bottom.hf) * f;
        const hg = bottom.hg + (top.hg - bottom.hg) * f;
        const rhof = bottom.rhof + (top.rhof - bottom.rhof) * f;
        const rhog = bottom.rhog + (top.rhog - bottom.rhog) * f;
        const tSat = bottom.t + (top.t - bottom.t) * f;

        // --- fuel and cladding, with the coolant as it was
        const hOld = this.enthalpy[i]!;
        const xOld = this.quality[i]!;
        const tCool = hOld < hf ? waterTemperature(hOld) : hOld > hg ? tSat + (hOld - hg) / cpSteam : tSat;
        const q = this.heatFlux[i]!;
        const tFuel = this.fuelT[i]!;
        let regime = this.regime[i]!;
        // Dry-out: past the critical quality, or past the critical heat flux. Once dry, the
        // cladding rewets only when the heat flux it would then pass is safely below critical.
        let tClad = 0;
        if (regime === DRY || q > 4e5 || xOld > 0.6 * xCrit) {
          const xc = clamp(xOld, -0.3, 1);
          const qCrit = chfBase * Math.exp((chfExponent - 1.2 * xc) * lnFlux - 1.5 * xc);
          const m = xOld >= xCrit ? 0.5 : q > 0 ? qCrit / q : 99;
          if (m < margin) margin = m;
          if (m < 1) regime = DRY;
          else if (regime === DRY) {
            const wetted = (gFuel * (tFuel - tSat)) / heated;
            if (xOld < 0.9 * xCrit && wetted < 0.7 * qCrit) regime = WETTED;
          }
        }
        if (xOld >= 1) regime = DRY;
        if (regime === DRY) {
          const sink = Math.max(tSat, tCool);
          tClad = (gFuel * tFuel + htcFilm * heated * sink) / (gFuel + htcFilm * heated);
        } else {
          const convective = (gFuel * tFuel + htc * heated * tCool) / (gFuel + htc * heated);
          const boiling = tSat + thom * Math.sqrt(q > 0 ? q : 0);
          if (convective > boiling && convective > tSat) {
            tClad = boiling;
            regime = BOILING;
          } else {
            tClad = convective;
            regime = WETTED;
          }
        }
        const tFuelNew = (cFuel * invDt * tFuel + this.power[i]! + gFuel * tClad) / (cFuel * invDt + gFuel);
        const toCoolant = gFuel * (tFuelNew - tClad);
        this.fuelT[i] = tFuelNew;
        this.claddingT[i] = tClad;
        this.heatFlux[i] = toCoolant / heated;
        this.regime[i] = regime;
        const heat = toCoolant + this.direct[i]!;
        sumHeat += heat;

        // --- coolant: enthalpy carried in from below, heat added
        const mOld = this.density[i]! * volume;
        const h = (mOld * invDt * hOld + w * hBelow + heat) / (mOld * invDt + w + 1e-12);
        let x = 0;
        let alpha = 0;
        let rho: number;
        let rhoFriction: number;
        if (h <= hf) {
          rho = waterDensityAtEnthalpy(h);
          rhoFriction = rho;
        } else if (h >= hg) {
          x = 1;
          alpha = 1;
          const superheat = (h - hg) / cpSteam;
          rho = (rhog * (tSat + 273.15)) / (tSat + superheat + 273.15);
          rhoFriction = rho;
        } else {
          x = (h - hf) / (hg - hf);
          const volumetric = x / rhog + (1 - x) / rhof;
          alpha = x / rhog / ((1 + 0.12 * (1 - x)) * volumetric + (drift * (1 - x)) / flux);
          if (alpha > 0.9999) alpha = 0.9999;
          rho = alpha * rhog + (1 - alpha) * rhof;
          rhoFriction = 1 / volumetric;
        }
        this.enthalpy[i] = h;
        this.quality[i] = h <= hf ? (h - hf) / (hg - hf) : x;
        this.void[i] = alpha;
        this.density[i] = rho;
        this.coolantT[i] = h < hf ? waterTemperature(h) : h > hg ? tSat + (h - hg) / cpSteam : tSat;

        // what the node no longer holds leaves at the top
        const mNew = rho * volume;
        w -= (mNew - mOld) * invDt;
        if (w < 0) w = 0;
        hBelow = h;
        weight += rho * G0 * dz;
        friction += kNode / rhoFriction;
        sumMass += mNew;
        sumVoid += alpha;
      }

      // --- what leaves
      const top0 = base + nodes - 1;
      const hExit = this.enthalpy[top0]!;
      const xExit = clamp(this.quality[top0]!, 0, 1);
      this.flowOut[c] = w;
      this.exitQuality[c] = xExit;
      this.exitEnthalpy[c] = hExit;
      this.dryoutMargin[c] = margin;
      sumOut += w;
      sumSteam += w * xExit;
      sumEnergyOut += w * hExit;

      // --- momentum: the flow the pressure difference can push through
      const rhoIn = waterDensityAtEnthalpy(this.inletEnthalpy[c]!);
      const rhoExitFriction = xExit > 0 ? 1 / (xExit / top.rhog + (1 - xExit) / top.rhof) : this.density[top0]!;
      const riser = this.density[top0]! * G0 * g.riserHeight;
      const outlet = this.outletLoss[c]! / rhoExitFriction;
      const resistance = (this.inletLoss[c]! / rhoIn + friction + outlet) / (2 * area * area);
      const wOld = this.flowIn[c]!;
      const inertia = g.inertance * invDt;
      const push = this.pIn - this.pOut - weight - riser + inertia * wOld;
      let wNew = push > 0 ? (-inertia + Math.sqrt(inertia * inertia + 4 * resistance * push)) / (2 * resistance) : 0;
      if (relax < 1) wNew = wOld + relax * (wNew - wOld);
      this.flowIn[c] = wNew;
      sumIn += wNew;
      // pressure at the bottom of the heated length: outlet pressure plus everything above it
      sumInternalDrop += weight + riser + ((friction + outlet) * wNew * wNew) / (2 * area * area);
    }

    this.totalFlowIn = sumIn;
    this.totalFlowOut = sumOut;
    this.steamOut = sumSteam;
    this.mixtureEnthalpyOut = sumOut > 0 ? sumEnergyOut / sumOut : 0;
    this.heatToCoolant = sumHeat;
    this.mass = sumMass;
    this.meanVoid = sumVoid / (count * nodes);
    this.pBottom = this.pOut + sumInternalDrop / count;
  }
}
