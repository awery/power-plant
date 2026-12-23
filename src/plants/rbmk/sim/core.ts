// The reactor core: neutrons, fuel, coolant, graphite and xenon, node by node.
//
// The flux solver (physics/kinetics) knows nothing about reactors of any kind: it is handed an
// absorption and a production cross-section for every node and returns the flux. This file is
// where an RBMK is put into those two numbers. For a node of a fuel channel:
//
//   absorption = base * (1 + water * (coolant density / reference - 1)      water absorbs: steam adds reactivity
//                          + doppler * (sqrt(T fuel) - sqrt(T reference)))   hot fuel absorbs more: the brake
//                + xenon
//   production = base * k(burn-up) * (1 + graphite * (T graphite - reference))
//
// and for a node of a control channel, whatever stands there at that height: absorber, graphite
// displacer or water (see rods.ts). Those few lines hold every feedback of the reactor. Whether
// the reactor is stable at full power and treacherous at low power is not written anywhere: it
// follows from how much steam, fuel temperature and flux shape change in each case.

import { pack, unpack } from '../../../core/pack';
import { DECAY_HEAT_SHARE, DecayHeat } from '../../../physics/kinetics/decayHeat';
import { delayedGroups } from '../../../physics/kinetics/delayed';
import { Diffusion } from '../../../physics/kinetics/diffusion';
import { layers as equalLayers } from '../../../physics/kinetics/lattice';
import { SpaceKinetics } from '../../../physics/kinetics/spaceKinetics';
import { XenonField } from '../../../physics/kinetics/xenon';
import { BoilingChannels, type ChannelGeometry } from '../../../physics/thermal/channels';
import { saturationTemperature, waterEnthalpy } from '../../../physics/thermal/water';
import { ABSORBER, AR, DETECTOR, FUEL, LAR, RR, USP, buildLayout, type CoreLayout } from '../layout';
import { CIRCUIT, CORE, DAMAGE, FUEL_CHANNEL, LAYERS, NEUTRONICS, OPERATION, REGULATION, RODS, paramsDigest } from '../params';
import { Rods } from './rods';

const NZ = LAYERS;
const DZ = CORE.height / NZ;
/** Joules per fission neutron. */
export const ENERGY_PER_NEUTRON = NEUTRONICS.fissionEnergy / NEUTRONICS.neutronsPerFission;
/** Volume of one lattice cell node, m3. */
const CELL = CORE.pitch * CORE.pitch * DZ;
/** Full power of an average fuel node, W. */
export const NODE_POWER = CORE.thermalPower / (CORE.fuelChannels * NZ);

/** Graphite of one node: heat capacity J/K, and conductance to the channel's coolant W/K. */
const GRAPHITE_CAPACITY = (CORE.pitch * CORE.pitch - Math.PI * 0.057 * 0.057) * DZ * 1650 * 1700;
const GRAPHITE_CONDUCTANCE = (NEUTRONICS.graphiteHeat * NODE_POWER) / NEUTRONICS.graphiteRise;

/**
 * In time-lapse the graphite is not hurried by more than this: it has to stay slow next to the
 * fuel and the coolant for the picture to stay right. Beyond it, graphite lags as if it were heavier.
 */
export const GRAPHITE_WARP = 60;
/** (dn/dt)/n above which xenon and decay heat are stepped with every step, 1/s. */
const BURST_RATE = 0.1;
/** Design search, once the burn-up's contrast is in: the share of the usual step along the height that is taken. */
const SHARP_STEP = 0.1;
/** A saved state with less reactivity than this (a hundredth of beta) is taken as steady. */
const STEADY_REACTIVITY = 5e-5;

/** Temperature of everything in the core at zero power and working pressure, C: that of boiling water. */
export const ZERO_POWER_T = saturationTemperature(CIRCUIT.drumPressure);

export function channelGeometry(): ChannelGeometry {
  const f = FUEL_CHANNEL;
  const area = (Math.PI / 4) * (f.tubeBore ** 2 - f.rods * f.rodDiameter ** 2 - f.carrierDiameter ** 2);
  const wetted = Math.PI * (f.tubeBore + f.rods * f.rodDiameter + f.carrierDiameter);
  // uranium dioxide plus its zirconium cladding
  const uo2PerMetre = ((f.uranium / CORE.height) * 270) / 238;
  return {
    height: CORE.height,
    nodes: NZ,
    flowArea: area,
    hydraulicDiameter: (4 * area) / wetted,
    heatedPerimeter: Math.PI * f.rods * f.rodDiameter,
    frictionFactor: f.frictionFactor,
    spacerLoss: f.spacerLoss,
    fuelHeatCapacity: uo2PerMetre * DAMAGE.specificHeat + 1400,
    fuelConductance: f.fuelConductance,
    htcWater: 31000,
    htcMassFlux: 2800,
    htcFilm: 2000,
    riserHeight: CIRCUIT.riserHeight,
    inertance: f.inertance,
  };
}

export interface SteadyOptions {
  /** Thermal power wanted, W. */
  power: number;
  /** How criticality is reached: by moving the manual rods ('rods'), or leaving the rods and scaling production ('scale'). */
  search?: 'rods' | 'scale';
  /** Xenon: in equilibrium with the power found, as it stands, or none. */
  xenon?: 'equilibrium' | 'keep' | 'none';
  /** Graphite temperature: in equilibrium with the power found, or as it stands. */
  graphite?: 'equilibrium' | 'keep';
  /** Set each channel's inlet throttle for this power distribution, as is done for full power. */
  trimFlows?: boolean;
  passes?: number;
  /** Receives a line per pass, for calibration. */
  trace?: (line: string) => void;
}

export interface SteadyResult {
  k: number;
  passes: number;
  converged: boolean;
  /** Manual rods inserted by the search, in whole rods. */
  rodsIn: number;
}

/** Reactivity held by each effect, relative to the reference state of the cross-sections. */
export interface ReactivityBalance {
  rods: number;
  xenon: number;
  steam: number;
  fuel: number;
  graphite: number;
}

/**
 * The criticality search on the manual rods: a secant search that measures what a rod is worth
 * as it goes, takes most but not all of each step (the feedbacks will move k again), and never
 * moves more than a few rods at a time.
 */
class RodSearch {
  private worth = 3e-4;
  private lastK = 0;
  private lastRods = 0;
  private started = false;

  constructor(
    private rods: number,
    private readonly most: number,
  ) {}

  next(k: number): number {
    if (this.started && Math.abs(this.rods - this.lastRods) > 0.05) {
      const measured = -(k - this.lastK) / (this.rods - this.lastRods);
      if (measured > 3e-5 && measured < 3e-3) this.worth += 0.5 * (measured - this.worth);
    }
    this.started = true;
    this.lastK = k;
    this.lastRods = this.rods;
    if (Math.abs(k - 1) < 1e-5) return this.rods;
    const step = Math.min(8, Math.max(-8, (0.7 * (k - 1)) / this.worth));
    this.rods = Math.min(this.most, Math.max(0, this.rods + step));
    return this.rods;
  }
}

export class RbmkCore {
  readonly layout: CoreLayout;
  readonly kinetics: SpaceKinetics;
  readonly rods: Rods;
  /** The channels of the two circulation loops. */
  readonly banks: [BoilingChannels, BoilingChannels];
  readonly xenon: XenonField;
  readonly decay: DecayHeat;
  readonly fuelCount: number;

  // Per fuel node (fuel channel * NZ + layer, bottom to top).
  /** Burn-up, MWd/kg. */
  readonly burnup: Float64Array;
  /** Graphite temperature, C. */
  readonly graphiteT: Float64Array;
  /** Fission power and total heat (fission less the delayed part, plus decay heat), W. */
  readonly fission: Float64Array;
  readonly heat: Float64Array;
  /** Mirrors of the channel banks, in fuel-channel order. */
  readonly coolantDensity: Float64Array;
  readonly void: Float64Array;
  readonly fuelT: Float64Array;
  readonly coolantT: Float64Array;
  /** Share of the fuel still in its place: 1, until a power excursion scatters it (see damage.ts). */
  readonly fuelLeft: Float32Array;

  // Per fuel channel.
  /** Heat made in the channel, W, and the part of it that fission is making now: what a neutron detector beside it follows. */
  readonly channelPower: Float64Array;
  readonly channelFission: Float64Array;
  /** 1 where an additional absorber stands in place of fuel. */
  readonly absorberIn: Uint8Array;
  /**
   * The burn-up map, in two parts that the design of the reference core settles (designReference):
   * what refuelling adds to or takes from each region's burn-up to keep the power flat, MWd/kg,
   * and the shape of burn-up along the height (mean 1), which follows the power that made it.
   */
  readonly burnupOffset: Float64Array;
  readonly burnupAxial: Float64Array;
  /** What each local regulator zone's detectors read in the reference state at full power (see zoneSignals): what the regulators hold. */
  readonly zoneTargets = new Float64Array(12);

  /** Totals, W. */
  thermalPower = 0;
  fissionPower = 0;
  decayPower = 0;
  /** Largest channel power, W, and where. */
  peakChannelPower = 0;
  peakChannel = 0;
  /** Flux-squared weighted mean steam fraction: what the neutrons see. */
  meanVoid = 0;
  /** 1 with cooling water in the control channels, 0 with none. */
  controlWater = 1;
  readonly balance: ReactivityBalance = { rods: 0, xenon: 0, steam: 0, fuel: 0, graphite: 0 };
  /**
   * Operating reactivity margin (ORM), in rods: how much absorber stands in the core, counted in
   * rods fully inserted (see countMargin). It is the operator's reserve (what is left to
   * withdraw) and, in this reactor, also the measure of how the emergency protection will act:
   * with few rods in, the first metres of a scram add reactivity.
   */
  margin = 0;
  /** Order in which a criticality search inserts the manual rods: spread over the core. */
  readonly sequence: number[];

  private readonly sa0: Float64Array;
  private readonly nf0: Float64Array;
  private readonly fuelNode: Int32Array;
  /** Which bank each fuel channel belongs to, and where its first node is in that bank's arrays. */
  readonly bankOf: Uint8Array;
  readonly bankNode: Int32Array;
  /** Fuel channels beside each column (up to four), -1 where there is none. */
  private readonly beside: Int32Array;
  /** The same for each fuel channel. */
  private readonly fuelBeside: Int32Array;
  private readonly weights: Float64Array;
  private readonly fissionRate: Float64Array;
  private readonly burnout: Float64Array;
  /** How far beyond the core's edge the flux would reach zero, m: the side reflector, as the core sees it. */
  private readonly sideSaving: number;
  private xenonCoefficient = 0;
  private xenonEquilibrium = 1;
  private slowClock = 0;
  /**
   * Time-lapse. The slow things (xenon and iodine, decay heat, graphite temperature) run this
   * many times faster than the clock the rest keeps. While nothing quick is going on, the quick
   * things simply follow the slow ones, and an hour of xenon can be watched in a minute with
   * every regulator, valve and pump still working exactly as it does in real time.
   */
  warp = 1;
  /** How far the graphite is, on average, from the temperature that belongs to the power as it is now, K. */
  graphiteLag = 0;
  private readonly sqrtReference = Math.sqrt(NEUTRONICS.fuelReference + 273.15);

  constructor() {
    const layout = buildLayout(equalLayers(CORE.height, NZ));
    this.layout = layout;
    const lat = layout.lattice;
    const n = NEUTRONICS;

    // The graphite reflector is not meshed: seen from the core it is a boundary that sends back
    // most of the neutrons entering it. For a slab of thickness T and diffusion length L, that is
    // the same as the flux reaching zero L tanh(T/L) beyond the core's edge.
    const reflectorLength = Math.sqrt(n.diffusion / n.reflectorAbsorption);
    const saving = (t: number): number => reflectorLength * Math.tanh(t / reflectorLength);
    const diffusion = new Diffusion(lat, lat.field().fill(n.diffusion), {
      side: saving(CORE.sideReflector),
      bottom: saving(CORE.endReflector),
      top: saving(CORE.endReflector),
    });
    this.sideSaving = saving(CORE.sideReflector);
    const sa = n.diffusion / n.migrationArea;
    this.kinetics = new SpaceKinetics(diffusion, {
      delayed: delayedGroups(n.beta),
      speed: 1 / (n.generation * sa * 0.94),
      maxShapeInterval: 2,
      minShapeInterval: 0.02,
    });
    this.rods = new Rods(layout, NZ);

    const fuelCount = layout.fuel.length;
    this.fuelCount = fuelCount;
    const geometry = channelGeometry();
    this.banks = [new BoilingChannels(layout.loopChannels[0].length, geometry), new BoilingChannels(layout.loopChannels[1].length, geometry)];
    const nodes = fuelCount * NZ;
    this.xenon = new XenonField(nodes);
    this.decay = new DecayHeat(nodes);
    this.burnup = new Float64Array(nodes);
    this.graphiteT = new Float64Array(nodes).fill(n.graphiteReference);
    this.fission = new Float64Array(nodes);
    this.heat = new Float64Array(nodes);
    this.coolantDensity = new Float64Array(nodes).fill(n.waterDensity);
    this.void = new Float64Array(nodes);
    this.fuelT = new Float64Array(nodes).fill(n.fuelReference);
    this.coolantT = new Float64Array(nodes).fill(CIRCUIT.inletTemperature);
    this.fuelLeft = new Float32Array(nodes).fill(1);
    this.channelPower = new Float64Array(fuelCount);
    this.channelFission = new Float64Array(fuelCount);
    this.absorberIn = new Uint8Array(fuelCount);
    this.burnupOffset = new Float64Array(fuelCount);
    this.burnupAxial = new Float64Array(NZ);
    let axialSum = 0;
    for (let k = 0; k < NZ; k++) {
      this.burnupAxial[k] = Math.pow(Math.sin((Math.PI * ((k + 0.5) * DZ + n.burnupEnds)) / (CORE.height + 2 * n.burnupEnds)), n.burnupPower);
      axialSum += this.burnupAxial[k]!;
    }
    for (let k = 0; k < NZ; k++) this.burnupAxial[k]! *= NZ / axialSum;
    this.sa0 = new Float64Array(nodes).fill(sa);
    this.nf0 = new Float64Array(nodes);
    this.fissionRate = new Float64Array(nodes);
    this.regionError = new Float64Array(lat.columns);
    this.channelK = new Float64Array(fuelCount).fill(1);
    this.channelFlux = new Float64Array(fuelCount);
    this.regionLog = new Float64Array(lat.columns);
    this.burnout = new Float64Array(nodes);
    this.weights = lat.field();

    this.fuelNode = new Int32Array(fuelCount);
    this.bankOf = new Uint8Array(fuelCount);
    this.bankNode = new Int32Array(fuelCount);
    for (let f = 0; f < fuelCount; f++) {
      this.fuelNode[f] = layout.fuel[f]! * NZ;
      this.bankOf[f] = layout.loop[f]!;
      this.bankNode[f] = layout.bankIndex[f]! * NZ;
    }
    this.fuelBeside = new Int32Array(fuelCount * 4).fill(-1);
    for (let f = 0; f < fuelCount; f++) {
      for (let s = 0; s < 4; s++) {
        const nb = lat.neighbour[layout.fuel[f]! * 4 + s]!;
        if (nb >= 0) this.fuelBeside[f * 4 + s] = layout.fuelAt[nb]!;
      }
    }
    this.beside = new Int32Array(lat.columns * 4).fill(-1);
    for (let c = 0; c < lat.columns; c++) {
      for (let s = 0; s < 4; s++) {
        const nb = lat.neighbour[c * 4 + s]!;
        if (nb >= 0) this.beside[c * 4 + s] = layout.fuelAt[nb]!;
      }
    }

    // Xenon: its effect on absorption per atom is set so that equilibrium at full power holds the published reactivity.
    const meanFission = NODE_POWER / n.fissionEnergy / CELL;
    const equilibrium = this.xenon.equilibriumXenon(meanFission, n.xenonBurnout);
    this.xenonCoefficient = (n.xenonWorth * sa) / equilibrium;
    this.xenonEquilibrium = equilibrium;

    this.setBurnup();
    // Manual rods in an order that keeps the rods already in evenly spread, however many they
    // are: the rod lattice is a square one turned 45 degrees, and the order is that of an ordered
    // dither on it (every other position first, then the ones between, and so on).
    const dither = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const golden = 0.6180339887498949;
    this.sequence = this.rods
      .ofKind(RR)
      .map((r, j) => {
        const c = this.rods.column[r]!;
        const a = (lat.colX[c]! + lat.colY[c]!) / 4;
        const b = (lat.colX[c]! - lat.colY[c]!) / 4;
        return { r, key: dither[(((a % 4) + 4) % 4) * 4 + (((b % 4) + 4) % 4)]! + ((j * golden) % 1) };
      })
      .sort((p, q) => p.key - q.key)
      .map((e) => e.r);

    for (const bank of this.banks) {
      bank.pOut = CIRCUIT.drumPressure;
      bank.pIn = CIRCUIT.headerPressure;
      bank.fill(waterEnthalpy(CIRCUIT.inletTemperature), CIRCUIT.coreFlow / fuelCount);
      bank.inletLoss.fill(FUEL_CHANNEL.inletLoss);
      bank.outletLoss.fill(FUEL_CHANNEL.outletLoss);
    }
    this.readChannels();
    this.updateCrossSections();
  }

  // -------------------------------------------------------------------------------------------
  // The fuel

  /**
   * A synthetic equilibrium core. A plant refuelled on power holds assemblies of every age from
   * fresh to spent, mixed so that neighbours differ; the mean is the published one. On top of
   * that pattern come the two parts of the map that follow from how the core has been run: the
   * regional offset and the shape along the height (see burnupOffset).
   */
  setBurnup(mean: number = NEUTRONICS.burnup): void {
    const n = NEUTRONICS;
    const lat = this.layout.lattice;
    for (let f = 0; f < this.fuelCount; f++) {
      const c = this.layout.fuel[f]!;
      // age of the assembly, 0 to 1: a low-discrepancy pattern over the lattice, so that neighbours differ
      const age = (lat.colX[c]! * 0.7548776662466927 + lat.colY[c]! * 0.5698402909980532) % 1;
      const channel = mean * (1 + n.burnupSpread * (2 * age - 1)) + this.burnupOffset[f]!;
      let kSum = 0;
      for (let k = 0; k < NZ; k++) {
        const b = Math.max(0, channel * this.burnupAxial[k]!);
        this.burnup[f * NZ + k] = b;
        this.nf0[f * NZ + k] = this.absorberIn[f] ? 0 : this.sa0[f * NZ + k]! * (n.kFresh - n.kSlope * b);
        kSum += n.kFresh - n.kSlope * b;
      }
      this.channelK[f] = kSum / NZ;
    }
  }

  /** Put additional absorbers in place of `count` fuel assemblies, spread evenly (0 removes them). */
  setAdditionalAbsorbers(count: number): void {
    this.absorberIn.fill(0);
    if (count > 0) {
      const stride = this.fuelCount / count;
      for (let j = 0; j < count; j++) this.absorberIn[Math.floor((j + 0.5) * stride)] = 1;
    }
    this.setBurnup();
  }

  // -------------------------------------------------------------------------------------------
  // Cross-sections from the state of the core

  /** Copy the channel banks' state into fuel-channel order. */
  readChannels(): void {
    for (let f = 0; f < this.fuelCount; f++) {
      const bank = this.banks[this.bankOf[f]!]!;
      const b = this.bankNode[f]!;
      const o = f * NZ;
      for (let k = 0; k < NZ; k++) {
        this.coolantDensity[o + k] = bank.density[b + k]!;
        this.void[o + k] = bank.void[b + k]!;
        this.fuelT[o + k] = bank.fuelT[b + k]!;
        this.coolantT[o + k] = bank.coolantT[b + k]!;
      }
    }
  }

  /** Mean steam fraction in the fuel channels beside column c at layer k. */
  private voidBeside(c: number, k: number): number {
    let sum = 0;
    let count = 0;
    for (let s = 0; s < 4; s++) {
      const f = this.beside[c * 4 + s]!;
      if (f < 0) continue;
      sum += this.void[f * NZ + k]!;
      count++;
    }
    return count ? sum / count : 0;
  }

  updateCrossSections(): void {
    const n = NEUTRONICS;
    const { sigA, nuSigF } = this.kinetics;
    const { sa0, nf0, coolantDensity, fuelT, graphiteT } = this;
    const xe = this.xenon.xenon;
    const xc = this.xenonCoefficient;
    for (let f = 0; f < this.fuelCount; f++) {
      const base = this.fuelNode[f]!;
      const o = f * NZ;
      if (this.absorberIn[f]) {
        const c = this.layout.fuel[f]!;
        for (let k = 0; k < NZ; k++) {
          sigA[base + k] = n.additionalAbsorber * (1 + n.voidOnAbsorbers * this.voidBeside(c, k));
          nuSigF[base + k] = 0;
        }
        continue;
      }
      for (let k = 0; k < NZ; k++) {
        const m = o + k;
        const s0 = sa0[m]!;
        sigA[base + k] =
          s0 * (1 + n.waterShare * (coolantDensity[m]! / n.waterDensity - 1) + n.doppler * (Math.sqrt(fuelT[m]! + 273.15) - this.sqrtReference)) + xc * xe[m]!;
        nuSigF[base + k] = nf0[m]! * (1 + n.graphite * (graphiteT[m]! - n.graphiteReference));
        const left = this.fuelLeft[m]!;
        if (left < 1) {
          // fuel scattered out of its channel: it neither multiplies nor absorbs here any more; the graphite and the tube remain
          sigA[base + k]! *= DAMAGE.absorptionLeft + (1 - DAMAGE.absorptionLeft) * left;
          nuSigF[base + k]! *= left;
        }
      }
    }
    const rods = this.rods;
    const waterColumn = n.emptyChannelAbsorption + (n.waterColumnAbsorption - n.emptyChannelAbsorption) * this.controlWater;
    for (let r = 0; r < rods.count; r++) {
      const c = rods.column[r]!;
      const o = r * NZ;
      for (let k = 0; k < NZ; k++) {
        const a = rods.absorber[o + k]!;
        const w = rods.water[o + k]!;
        const absorber = a > 0 ? a * n.absorberAbsorption * (1 + n.voidOnAbsorbers * this.voidBeside(c, k)) : 0;
        sigA[c * NZ + k] = (1 - a - w) * n.displacerAbsorption + w * waterColumn + absorber;
        nuSigF[c * NZ + k] = 0;
      }
    }
    for (const c of this.layout.detectors) {
      for (let k = 0; k < NZ; k++) {
        sigA[c * NZ + k] = n.detectorAbsorption;
        nuSigF[c * NZ + k] = 0;
      }
    }
  }

  /**
   * How much reactivity each effect holds at this moment, weighted by the present flux shape.
   * Each is counted from its own zero: rods from all withdrawn, xenon from none, steam from
   * channels full of water, fuel and graphite from the temperature of the coolant.
   */
  updateBalance(): void {
    const n = NEUTRONICS;
    const sqrtZero = Math.sqrt(ZERO_POWER_T + 273.15);
    const w = this.kinetics.reactivityWeights(this.weights);
    const xe = this.xenon.xenon;
    let xenon = 0;
    let steam = 0;
    let fuel = 0;
    let graphite = 0;
    let voidSum = 0;
    let weightSum = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      if (this.absorberIn[f]) continue;
      const base = this.fuelNode[f]!;
      const o = f * NZ;
      for (let k = 0; k < NZ; k++) {
        const m = o + k;
        const wi = w[base + k]!;
        const s0 = this.sa0[m]!;
        xenon -= wi * this.xenonCoefficient * xe[m]!;
        steam -= wi * s0 * n.waterShare * (this.coolantDensity[m]! / n.waterDensity - 1);
        fuel -= wi * s0 * n.doppler * (Math.sqrt(this.fuelT[m]! + 273.15) - sqrtZero);
        graphite += wi * this.nf0[m]! * n.graphite * (this.graphiteT[m]! - ZERO_POWER_T);
        voidSum += wi * this.void[m]!;
        weightSum += wi;
      }
    }
    // Rods: against every rod withdrawn (displacer in mid-core, water above and below). An
    // absorber is too strong for the weights above: the flux dips in its cell, and what the rod
    // takes from the chain reaction is its absorption at that dipped flux, weighted by the
    // undisturbed flux round it.
    const rods = this.rods;
    const { shape, sigA } = this.kinetics;
    const lat = this.layout.lattice;
    let norm = 0;
    for (let i = 0; i < shape.length; i++) norm += shape[i]! * shape[i]! * this.kinetics.nuSigF[i]!;
    norm *= this.kinetics.productionScale;
    let rod = 0;
    for (let r = 0; r < rods.count; r++) {
      const c = rods.column[r]!;
      for (let k = 0; k < NZ; k++) {
        let round = 0;
        let count = 0;
        for (let s = 0; s < 4; s++) {
          const nb = lat.neighbour[c * 4 + s]!;
          if (nb < 0) continue;
          round += shape[nb * NZ + k]!;
          count++;
        }
        round /= count;
        const here = shape[c * NZ + k]!;
        const a = rods.absorber[r * NZ + k]!;
        const w0 = rods.waterWithdrawn[r * NZ + k]!;
        const withdrawn = (1 - w0) * n.displacerAbsorption + w0 * n.waterColumnAbsorption;
        const now = sigA[c * NZ + k]!;
        // the part of the steam effect that acts through the absorbers
        const viaSteam = a > 0 ? a * n.absorberAbsorption * n.voidOnAbsorbers * this.voidBeside(c, k) : 0;
        rod -= ((now - viaSteam) * here * round - withdrawn * round * round) / norm;
        steam -= (viaSteam * here * round) / norm;
      }
    }
    this.balance.rods = rod;
    this.balance.xenon = xenon;
    this.balance.steam = steam;
    this.balance.fuel = fuel;
    this.balance.graphite = graphite;
    this.margin = this.countMargin();
    this.meanVoid = weightSum > 0 ? voidSum / weightSum : 0;
  }

  private readonly layerWeight = new Float64Array(NZ);

  /**
   * The operating reactivity margin as the unit's computer counted it: from where each rod
   * stands and how the power is spread along the height. A length of absorber counts by the
   * square of the power at its level (that is what it is worth, to first order), and the sum is
   * given in rods fully inserted. INSAG-7 Annex II, Table II-III: for 01:22:30 the calculation
   * "using the standard axial power distribution curve ... yielded a value of 1.9 manual control
   * rods; the calculations using real data on the axial power distribution yielded an ORM value
   * of 6-8": the same rods, barely in at the top, counted for three times as much once the power
   * was known to stand at the top.
   */
  private countMargin(): number {
    const w = this.layerWeight.fill(0);
    const fission = this.fission;
    for (let f = 0; f < this.fuelCount; f++) {
      const o = f * NZ;
      for (let k = 0; k < NZ; k++) w[k]! += fission[o + k]!;
    }
    let total = 0;
    for (let k = 0; k < NZ; k++) {
      w[k] = w[k]! * w[k]!;
      total += w[k]!;
    }
    if (!(total > 0)) return this.rods.equivalentInserted();
    const absorber = this.rods.absorber;
    let sum = 0;
    for (let r = 0; r < this.rods.count; r++) {
      const o = r * NZ;
      for (let k = 0; k < NZ; k++) sum += absorber[o + k]! * w[k]!;
    }
    return sum / total;
  }

  private previewAbsorber: Float64Array | null = null;
  private previewWater: Float64Array | null = null;
  private previewWork: Float64Array | null = null;
  /** The core collapsed onto its height, layer by layer: losses, coupling to the layer above, production, and the change being tried. */
  private readonly previewLayers = { loss: new Float64Array(NZ), up: new Float64Array(NZ), production: new Float64Array(NZ), change: new Float64Array(NZ) };

  /**
   * What an emergency insertion would do over its first `travel` metres, from where the rods
   * stand now and with nothing else changing: the reactivity it adds (positive) or takes out.
   *
   * Rods going in change the top and the bottom of the core in opposite ways, and a core seven
   * metres tall lets its flux slide towards whichever end has gained: weighing the change with
   * the flux as it stands (as the balance above does) can miss even the sign. So the flux is left
   * free to move along the height. The core is collapsed onto its layers, each keeping the shape
   * the flux has across it now; that makes a small problem, one unknown a layer, whose
   * multiplication is found exactly before and after the change.
   *
   * How far the flux dips in a rod's own cell goes with what stands there; that is read off the
   * rod channels as they are (the more a cell absorbs, the deeper the dip) and applied to what
   * would stand there.
   */
  scramPreview(travel: number): number {
    const n = NEUTRONICS;
    const rods = this.rods;
    const kin = this.kinetics;
    const { shape, sigA, nuSigF } = kin;
    const lat = this.layout.lattice;
    const diffusion = kin.solver.diffusion;
    const cells = rods.count * NZ;
    const absorber = (this.previewAbsorber ??= new Float64Array(cells));
    const water = (this.previewWater ??= new Float64Array(cells));
    const work = (this.previewWork ??= new Float64Array(shape.length));
    const { loss, up, production, change } = this.previewLayers;

    // the core by layers: <e_k, (L + absorption) e_k'> and <e_k, production e_k>, with e_k the present flux in layer k alone
    diffusion.apply(null, shape, work);
    loss.fill(0);
    up.fill(0);
    production.fill(0);
    change.fill(0);
    const { czm, czp } = diffusion;
    const scale = kin.productionScale;
    for (let c = 0; c < lat.columns; c++) {
      const base = c * NZ;
      for (let k = 0; k < NZ; k++) {
        const i = base + k;
        const here = shape[i]!;
        const below = k > 0 ? czm[i]! * shape[i - 1]! : 0;
        const above = k < NZ - 1 ? czp[i]! * shape[i + 1]! : 0;
        const volume = lat.volume(k);
        loss[k]! += here * (work[i]! + below + above) + volume * here * here * sigA[i]!;
        up[k]! += here * above;
        production[k]! += volume * here * here * scale * nuSigF[i]!;
      }
    }
    let total = 0;
    for (let k = 0; k < NZ; k++) total += production[k]!;
    if (!(total > 0)) return 0;

    const roundOf = (c: number, k: number): number => {
      let round = 0;
      let count = 0;
      for (let s = 0; s < 4; s++) {
        const nb = lat.neighbour[c * 4 + s]!;
        if (nb < 0) continue;
        round += shape[nb * NZ + k]!;
        count++;
      }
      return count ? round / count : 0;
    };
    // the dip: flux round a cell over flux in it, less one, taken as proportional to the cell's absorption
    let sxx = 0;
    let sxy = 0;
    for (let r = 0; r < rods.count; r++) {
      const c = rods.column[r]!;
      for (let k = 0; k < NZ; k++) {
        const here = shape[c * NZ + k]!;
        const round = roundOf(c, k);
        if (!(here > 0) || !(round > 0)) continue;
        const x = sigA[c * NZ + k]!;
        const weight = round * round;
        sxx += weight * x * x;
        sxy += weight * x * (round / here - 1);
      }
    }
    const steepness = sxx > 0 ? Math.max(0, sxy / sxx) : 0;
    const taken = (absorption: number): number => absorption / (1 + steepness * absorption);
    const waterColumn = n.emptyChannelAbsorption + (n.waterColumnAbsorption - n.emptyChannelAbsorption) * this.controlWater;
    for (let r = 0; r < rods.count; r++) {
      if (!rods.scrams(r) || rods.stuck[r]) continue;
      const c = rods.column[r]!;
      rods.contentAt(r, rods.position[r]! + travel, absorber, water);
      for (let k = 0; k < NZ; k++) {
        const round = roundOf(c, k);
        const a = absorber[r * NZ + k]!;
        const w = water[r * NZ + k]!;
        const then = (1 - a - w) * n.displacerAbsorption + w * waterColumn + (a > 0 ? a * n.absorberAbsorption * (1 + n.voidOnAbsorbers * this.voidBeside(c, k)) : 0);
        change[k]! += lat.volume(k) * (taken(then) - taken(sigA[c * NZ + k]!)) * round * round;
      }
    }
    const before = this.layeredMultiplication(false);
    const after = this.layeredMultiplication(true);
    return before > 0 && after > 0 ? 1 / before - 1 / after : 0;
  }

  private readonly layerFlux = new Float64Array(NZ);
  private readonly layerRhs = new Float64Array(NZ);
  private readonly layerDiagonal = new Float64Array(NZ);

  /** Multiplication of the core collapsed onto its layers, with or without the change being tried: the largest k of T a = P a / k, T tridiagonal. */
  private layeredMultiplication(changed: boolean): number {
    const { loss, up, production, change } = this.previewLayers;
    const a = this.layerFlux;
    const b = this.layerRhs;
    const d = this.layerDiagonal;
    a.fill(1);
    let k = 0;
    for (let pass = 0; pass < 4000; pass++) {
      let was = 0;
      for (let z = 0; z < NZ; z++) {
        b[z] = production[z]! * a[z]!;
        was += b[z]!;
      }
      // T x = b by elimination (T is symmetric, positive definite: -up either side of the diagonal)
      d[0] = loss[0]! + (changed ? change[0]! : 0);
      for (let z = 1; z < NZ; z++) {
        const m = -up[z - 1]! / d[z - 1]!;
        d[z] = loss[z]! + (changed ? change[z]! : 0) + m * up[z - 1]!;
        b[z]! -= m * b[z - 1]!;
      }
      a[NZ - 1] = b[NZ - 1]! / d[NZ - 1]!;
      for (let z = NZ - 2; z >= 0; z--) a[z] = (b[z]! + up[z]! * a[z + 1]!) / d[z]!;
      let now = 0;
      for (let z = 0; z < NZ; z++) now += production[z]! * a[z]!;
      if (!(was > 0) || !(now > 0)) return 0;
      const next = now / was;
      for (let z = 0; z < NZ; z++) a[z]! /= now;
      if (Math.abs(next - k) < 1e-12 * next) return next;
      k = next;
    }
    return k;
  }

  // -------------------------------------------------------------------------------------------
  // Power

  /** Fission power of every fuel node from the flux, and the heat that goes with it. */
  computePower(): void {
    const kin = this.kinetics;
    const share = 1 - DECAY_HEAT_SHARE;
    let fissionSum = 0;
    let heatSum = 0;
    let decaySum = 0;
    let peak = 0;
    let peakAt = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      const base = this.fuelNode[f]!;
      const o = f * NZ;
      let channel = 0;
      let prompt = 0;
      for (let k = 0; k < NZ; k++) {
        const p = ENERGY_PER_NEUTRON * kin.productionAt(base + k);
        const d = this.decay.at(o + k);
        const h = share * p + d;
        this.fission[o + k] = p;
        this.heat[o + k] = h;
        fissionSum += p;
        decaySum += d;
        channel += h;
        prompt += p;
      }
      this.channelPower[f] = channel;
      this.channelFission[f] = prompt;
      heatSum += channel;
      if (channel > peak) {
        peak = channel;
        peakAt = f;
      }
    }
    this.fissionPower = fissionSum;
    this.decayPower = decaySum;
    this.thermalPower = heatSum;
    this.peakChannelPower = peak;
    this.peakChannel = peakAt;
  }

  /** Heat released in the graphite of a fuel node, W, for a power distribution: part from its own channel, part from the channels round it. */
  private graphiteSource(power: Float64Array, f: number, k: number): number {
    const own = power[f * NZ + k]!;
    let round = 0;
    for (let s = 0; s < 4; s++) {
      const g = this.fuelBeside[f * 4 + s]!;
      round += g >= 0 ? power[g * NZ + k]! : own;
    }
    const share = NEUTRONICS.graphiteOwnShare;
    return NEUTRONICS.graphiteHeat * (share * own + (1 - share) * 0.25 * round);
  }

  /**
   * Hand the heat to the channels: most is made in the fuel; the graphite's share reaches the
   * coolant through the graphite, which takes the best part of an hour to follow a change of
   * power. With dt = 0 the graphite keeps its temperature; with `settled` given (steady-state
   * search) it is put at the temperature that belongs to that power distribution.
   */
  private deliverHeat(dt: number, settled?: Float64Array): void {
    const g = NEUTRONICS.graphiteHeat;
    let lag = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      const bank = this.banks[this.bankOf[f]!]!;
      const b = this.bankNode[f]!;
      const o = f * NZ;
      for (let k = 0; k < NZ; k++) {
        const tc = this.coolantT[o + k]!;
        let tg: number;
        if (settled) tg = tc + this.graphiteSource(settled, f, k) / GRAPHITE_CONDUCTANCE;
        else if (dt > 0) {
          const source = this.graphiteSource(this.heat, f, k);
          tg = (GRAPHITE_CAPACITY * this.graphiteT[o + k]! + dt * (source + GRAPHITE_CONDUCTANCE * tc)) / (GRAPHITE_CAPACITY + dt * GRAPHITE_CONDUCTANCE);
          lag += Math.abs(tc + source / GRAPHITE_CONDUCTANCE - tg);
        } else tg = this.graphiteT[o + k]!;
        this.graphiteT[o + k] = tg;
        // a little is released in the water itself, the less of it the less water there is
        const inWater = NEUTRONICS.coolantHeat * Math.min(1, this.coolantDensity[o + k]! / NEUTRONICS.waterDensity) * this.heat[o + k]!;
        bank.direct[b + k] = GRAPHITE_CONDUCTANCE * (tg - tc) + inWater;
        bank.power[b + k] = (1 - g) * this.heat[o + k]! - inWater;
      }
    }
    if (dt > 0 && !settled) this.graphiteLag = lag / (this.fuelCount * NZ);
  }

  /**
   * Power of the fuel channels round a column (its neighbours, and theirs), against the mean
   * channel: what the power map shows about a rod's surroundings.
   */
  powerRound(column: number): number {
    let sum = 0;
    let count = 0;
    for (let s = 0; s < 4; s++) {
      const f = this.beside[column * 4 + s]!;
      if (f < 0) continue;
      sum += 2 * this.channelPower[f]!;
      count += 2;
      for (let t = 0; t < 4; t++) {
        const g = this.fuelBeside[f * 4 + t]!;
        if (g < 0) continue;
        sum += this.channelPower[g]!;
        count++;
      }
    }
    const mean = this.thermalPower / this.fuelCount;
    return count && mean > 0 ? sum / count / mean : 1;
  }

  /**
   * How much xenon-135 there is in the core, against what a core at full power settles at (1).
   * Unlike its worth in reactivity, which shifts with the shape of the flux, this only moves as
   * xenon is made and lost: the figure to read its trend from.
   */
  get xenonInventory(): number {
    const xe = this.xenon.xenon;
    let sum = 0;
    for (let m = 0; m < xe.length; m++) sum += xe[m]!;
    return sum / (xe.length * this.xenonEquilibrium);
  }

  /** Which way that amount is going, and how fast: its rate of change per hour, from the balance of what makes xenon and what removes it at this moment. */
  get xenonTrend(): number {
    this.xenonRates();
    return (this.xenon.trend(this.fissionRate, this.burnout) * 3600) / (this.xenon.nodes * this.xenonEquilibrium);
  }

  /** Fission rate density and xenon burn-out rate of every fuel node, for the xenon equations. */
  private xenonRates(power: Float64Array = this.fission): void {
    const n = NEUTRONICS;
    for (let m = 0; m < power.length; m++) {
      const p = power[m]!;
      this.fissionRate[m] = p / n.fissionEnergy / CELL;
      this.burnout[m] = (n.xenonBurnout * p) / NODE_POWER;
    }
  }

  /** Fuel channels beside each local regulator rod, where its detectors stand. */
  private zoneChannels: Int32Array[] | null = null;

  /**
   * What the detectors of each of the twelve local regulator zones read: the mean fission power
   * of the fuel channels beside the zone's rod, as a multiple of the mean channel power at full
   * power. They follow the neutrons: the heat that fission products go on giving off after the
   * power has fallen is not theirs to see.
   */
  zoneSignals(out: Float64Array): Float64Array {
    if (!this.zoneChannels) {
      const lat = this.layout.lattice;
      this.zoneChannels = this.rods.ofKind(LAR).map((r) => {
        const c = this.rods.column[r]!;
        const list: number[] = [];
        for (let f = 0; f < this.fuelCount; f++) {
          const d = this.layout.fuel[f]!;
          if (Math.hypot(lat.x(c) - lat.x(d), lat.y(c) - lat.y(d)) <= REGULATION.detectorReach) list.push(f);
        }
        return Int32Array.from(list);
      });
    }
    const unit = CORE.thermalPower / this.fuelCount;
    this.zoneChannels.forEach((channels, z) => {
      let sum = 0;
      for (const f of channels) sum += this.channelFission[f]!;
      out[z] = sum / channels.length / unit;
    });
    return out;
  }

  /** How the power is divided along the height: the share made in the upper half less the share made in the lower half. */
  axialOffset(): number {
    let top = 0;
    let bottom = 0;
    const half = NZ >> 1;
    const fission = this.fission;
    for (let f = 0; f < this.fuelCount; f++) {
      const o = f * NZ;
      for (let k = 0; k < half; k++) bottom += fission[o + k]!;
      for (let k = NZ - half; k < NZ; k++) top += fission[o + k]!;
    }
    return top + bottom > 0 ? (top - bottom) / (top + bottom) : 0;
  }

  // -------------------------------------------------------------------------------------------
  // Time stepping

  /**
   * Advance the core by dt. The boundary conditions of the channels (pressures, inlet enthalpy)
   * are whatever the circuit model last set on the banks.
   */
  step(dt: number): void {
    this.rods.step(dt);
    this.readChannels();
    this.updateCrossSections();
    this.kinetics.step(dt);
    this.computePower();
    this.deliverHeat(dt * Math.min(this.warp, GRAPHITE_WARP));
    for (const bank of this.banks) bank.step(dt);

    // Xenon and decay heat move slowly: once a second is plenty, and they take the elapsed time in one go.
    // In a burst they are fed step by step: a second that held most of a burst is not the power at its end.
    this.slowClock += dt * this.warp;
    if (this.slowClock >= this.warp || Math.abs(this.kinetics.rate) > BURST_RATE) {
      this.xenonRates();
      this.xenon.step(this.slowClock, this.fissionRate, this.burnout);
      this.decay.step(this.slowClock, this.fission);
      this.slowClock = 0;
    }
  }

  /** Total power as a multiple of full power. */
  get relativePower(): number {
    return this.thermalPower / CORE.thermalPower;
  }

  /** Reactivity in units of beta, and the reactor period in seconds (infinite when steady). */
  get reactivityBeta(): number {
    return this.kinetics.reactivity / NEUTRONICS.beta;
  }

  get period(): number {
    const r = this.kinetics.rate;
    return Math.abs(r) < 1e-9 ? Infinity : 1 / r;
  }

  // -------------------------------------------------------------------------------------------
  // Steady states

  /**
   * Put `count` manual rods' worth of travel into the core (fractions allowed), the way a core
   * is run: many rods part of the way in from the top, spread over the core, before any goes
   * deeper. Steam makes the top of the core the more reactive end, and this is what holds it down.
   */
  setManualRods(count: number): void {
    const rods = this.rods;
    const d = OPERATION.shimDepth;
    const n = this.sequence.length;
    const first = Math.min(n, count / d);
    const second = d < 1 ? Math.max(0, (count - n * d) / (1 - d)) : 0;
    this.sequence.forEach((r, j) => {
      const f = d * Math.min(1, Math.max(0, first - j)) + (1 - d) * Math.min(1, Math.max(0, second - j));
      rods.position[r] = f * rods.travel(r);
    });
    rods.compose();
  }

  /** Manual rods' worth of travel in the core, in whole rods. */
  get manualRodsIn(): number {
    let sum = 0;
    for (const r of this.sequence) sum += this.rods.inserted(r);
    return sum;
  }

  /** The usual positions of the regulators and shortened rods in power operation. */
  setRegulatorsNominal(): void {
    const rods = this.rods;
    for (let r = 0; r < rods.count; r++) {
      const kind = rods.kind[r]!;
      if (kind === LAR) rods.position[r] = OPERATION.localRegulators * RODS.travel;
      else if (kind === AR) rods.position[r] = this.layout.rods[r]!.group === 1 ? OPERATION.automaticRegulator * RODS.travel : 0;
      else if (kind === USP) rods.position[r] = OPERATION.shortRods * RODS.shortTravel;
      else if (kind !== RR) rods.position[r] = 0;
    }
    rods.compose();
  }

  /** Fuel node that changed most in the last pass of a search. */
  changeAt = 0;
  /** Time spent in the parts of the steady-state searches, ms: flux, channels. */
  readonly searchTime = { flux: 0, channels: 0 };

  /**
   * One pass of the fast loop: the flux shape for the cross-sections as they stand, scaled to the
   * power wanted, then fuel, coolant and steam for that power. Steam and flux push each other, so
   * the heat handed to the channels moves only half-way to the new shape each pass (`fast` holds
   * it). Graphite: at the temperature belonging to `slow` if given, otherwise left as it is.
   * Returns k and the largest change of node power, W.
   */
  private fastPass(power: number, fast: Float64Array, slow: Float64Array | null, loose: boolean): { k: number; change: number } {
    const kin = this.kinetics;
    let t0 = performance.now();
    this.readChannels();
    this.updateCrossSections();
    const k = kin.solveCriticality(loose ? { tolerance: 1e-6, shapeTolerance: 3e-4 } : { tolerance: 2e-7, shapeTolerance: 3e-5 }).k;
    kin.settle(power / ENERGY_PER_NEUTRON);
    this.computePower();
    this.searchTime.flux += performance.now() - t0;
    let change = 0;
    for (let m = 0; m < fast.length; m++) {
      const p = this.fission[m]!;
      const d = Math.abs(p - fast[m]!);
      if (d > change) {
        change = d;
        this.changeAt = m;
      }
      fast[m] = 0.5 * (p + fast[m]!);
      this.heat[m] = fast[m]!;
    }
    t0 = performance.now();
    this.deliverHeat(0, slow ?? undefined);
    for (const bank of this.banks) bank.settle(8);
    this.readChannels();
    this.searchTime.channels += performance.now() - t0;
    return { k, change };
  }

  /** Close a steady-state search: exact criticality, precursors and decay heat in balance, instruments read. */
  private finishSteady(power: number, search: 'rods' | 'scale'): number {
    const kin = this.kinetics;
    this.rods.compose();
    this.readChannels();
    this.updateCrossSections();
    const k = kin.solveCriticality({ tolerance: 1e-7, shapeTolerance: 1e-5 }).k;
    if (search === 'scale') kin.productionScale = 1 / k;
    kin.settle(power / ENERGY_PER_NEUTRON);
    kin.makeCritical();
    kin.settle(power / ENERGY_PER_NEUTRON);
    this.computePower();
    this.decay.equilibrium(this.fission);
    this.computePower();
    this.updateBalance();
    this.slowClock = 0;
    return k;
  }

  /**
   * Find the steady state at a given power: flux shape, steam and temperatures consistent with
   * one another, the reactor critical; and, if asked, graphite and xenon in balance with that
   * power too.
   *
   * That last part has a catch which belongs to this reactor. Hot graphite raises the local
   * multiplication, so a region that makes more power comes to make still more, over an hour or
   * so: near full power the power distribution, left to itself, is not stable, and a search that
   * lets graphite follow the power runs away exactly as the core would. The plant holds its
   * shape with regulators and with its operator. So: with graphite 'equilibrium' this converges
   * at low power, where the graphite hardly matters; for full power see designReference, and
   * other operating points are reached from there in time, as the plant reaches them.
   */
  solveSteady(options: SteadyOptions): SteadyResult {
    const search = options.search ?? 'rods';
    const xenonMode = options.xenon ?? 'equilibrium';
    const graphiteMode = options.graphite ?? 'equilibrium';
    const passes = options.passes ?? 60;
    const scale = options.power / CORE.thermalPower;
    const nodes = this.fission.length;
    const unit = NODE_POWER * Math.max(scale, 1e-3);
    const slow = new Float64Array(nodes);
    const fast = new Float64Array(nodes);
    // start from the power distribution the core has, if it has one
    const present = this.fissionPower > 0 ? options.power / this.fissionPower : 0;
    for (let f = 0; f < this.fuelCount; f++) {
      if (this.absorberIn[f]) continue;
      for (let j = 0; j < NZ; j++) slow[f * NZ + j] = fast[f * NZ + j] = present > 0 ? this.fission[f * NZ + j]! * present : NODE_POWER * scale;
    }
    this.kinetics.productionScale = 1;
    if (xenonMode === 'none') {
      this.xenon.xenon.fill(0);
      this.xenon.iodine.fill(0);
    } else if (xenonMode === 'equilibrium') {
      this.xenonRates(slow);
      this.xenon.equilibrium(this.fissionRate, this.burnout);
    }
    let rodsIn = this.manualRodsIn;
    const rodSearch = new RodSearch(rodsIn, this.sequence.length);
    let k = 1;
    let converged = false;
    let pass = 0;
    for (pass = 1; pass <= passes; pass++) {
      const r = this.fastPass(options.power, fast, graphiteMode === 'equilibrium' ? slow : null, pass < 3);
      k = r.k;
      if (options.trimFlows) this.trimFlows();
      let gap = 0;
      for (let m = 0; m < nodes; m++) {
        gap = Math.max(gap, Math.abs(this.fission[m]! - slow[m]!));
        slow[m]! += 0.3 * (Math.min(this.fission[m]!, 3 * unit) - slow[m]!);
      }
      if (xenonMode === 'equilibrium') {
        this.xenonRates(slow);
        this.xenon.equilibrium(this.fissionRate, this.burnout);
      }
      const needGap = xenonMode === 'equilibrium' || graphiteMode === 'equilibrium';
      const settled = pass > 2 && r.change < 3e-3 * unit && (!needGap || gap < 1e-2 * unit);
      options.trace?.(
        `pass ${String(pass).padStart(3)}: k ${k.toFixed(5)} rods ${rodsIn.toFixed(2)} peak x${(this.peakChannelPower / (this.thermalPower / this.fuelCount)).toFixed(2)} ` +
          `change ${(r.change / unit).toFixed(4)} gap ${(gap / unit).toFixed(4)} flow ${(this.coreFlow * 3.6).toFixed(0)}`,
      );
      if (settled && (search === 'scale' || Math.abs(k - 1) < 1.5e-5)) {
        converged = true;
        break;
      }
      if (search === 'rods') {
        rodsIn = rodSearch.next(k);
        this.setManualRods(rodsIn);
      }
    }
    k = this.finishSteady(options.power, search);
    return { k, passes: Math.min(pass, passes), converged, rodsIn };
  }

  /**
   * Settle the reference core: full power, xenon and graphite in balance, and a burn-up map that
   * belongs to that state.
   *
   * A core that has run for years at full power, refuelled a channel or two a day, has a burn-up
   * map shaped by its own history: fuel is most burnt where the power has been highest, and the
   * refuelling has been steered to keep the power level across the core. That map is the unknown
   * here. The search holds the power to a level design shape by shifting burn-up between regions,
   * lets the shape of burn-up along the height follow the power along the height, and moves the
   * manual rods to keep the reactor critical, until nothing changes any more. Being held to a
   * shape is also what keeps the search from running away with the graphite (see solveSteady).
   *
   * Takes some tens of seconds; its result is kept as a snapshot.
   */
  designReference(options: { passes?: number; trace?: (line: string) => void } = {}): SteadyResult {
    const n = NEUTRONICS;
    const power = CORE.thermalPower;
    const passes = options.passes ?? 150;
    const nodes = this.fission.length;
    const shape = this.designShape();
    const slow = new Float64Array(nodes);
    const fast = new Float64Array(nodes);
    for (let f = 0; f < this.fuelCount; f++) for (let j = 0; j < NZ; j++) slow[f * NZ + j] = fast[f * NZ + j] = NODE_POWER * shape[f]! * this.burnupAxial[j]!;
    this.kinetics.productionScale = 1;
    this.xenonRates(slow);
    this.xenon.equilibrium(this.fissionRate, this.burnout);
    this.searchTime.flux = this.searchTime.channels = 0;
    let rodsIn = this.manualRodsIn;
    const rodSearch = new RodSearch(rodsIn, this.sequence.length);
    const axial = new Float64Array(NZ);
    const wanted = new Float64Array(NZ);
    const sharp = new Float64Array(NZ);
    let k = 1;
    let converged = false;
    let pass = 0;
    // once fuel and rods are where they belong, a few passes more with both left alone
    let polish = 0;
    // whether the burn-up along the height has been given its contrast, at which pass, and the last pass allowed
    let sharpened = false;
    let since = 0;
    let last = passes;
    for (pass = 1; pass <= last; pass++) {
      const r = this.fastPass(power, fast, slow, pass < 4);
      k = r.k;
      this.trimFlows();

      let shapeError = 0;
      let axialChange = 0;
      if (polish > 0) shapeError = this.measureShape(shape);
      else {
        // the fuel: burn-up shifted between regions towards the level shape,
        shapeError = this.arrangeFuel(shape);
        // and along the height towards the power that makes it
        axial.fill(0);
        let total = 0;
        for (let f = 0; f < this.fuelCount; f++) for (let j = 0; j < NZ; j++) axial[j]! += this.fission[f * NZ + j]!;
        for (let j = 0; j < NZ; j++) total += axial[j]!;
        const even = 0.5 * OPERATION.burnupSymmetry;
        let sum = 0;
        for (let j = 0; j < NZ; j++) {
          const made = ((1 - even) * axial[j]! + even * axial[NZ - 1 - j]!) / total;
          // (with the contrast in, only how the two ends differ still follows the power: see below)
          sum += wanted[j] = sharpened ? (sharp[j]! * made) / (0.5 * (axial[j]! + axial[NZ - 1 - j]!) / total) : made * NZ;
        }
        // (a core with a poor middle answers a small difference between its ends with a large one in its power: smaller steps then)
        const share = sharpened ? SHARP_STEP * n.designAxialStep : n.designAxialStep;
        for (let j = 0; j < NZ; j++) {
          const step = share * ((wanted[j]! * NZ) / sum - this.burnupAxial[j]!);
          axialChange = Math.max(axialChange, Math.abs(step) / share);
          this.burnupAxial[j]! += step;
        }
        this.setBurnup();
      }

      // Graphite and xenon follow the power, part of the way each pass: the power as it will be
      // once each region is back on the design shape, so that a region running high does not
      // heat its own graphite and run higher still.
      let gap = 0;
      for (let f = 0; f < this.fuelCount; f++) {
        const back = 1 / (1 + this.regionError[this.layout.fuel[f]!]!);
        for (let j = 0; j < NZ; j++) {
          const m = f * NZ + j;
          const p = Math.min(this.fission[m]! * back, 3 * NODE_POWER);
          gap = Math.max(gap, Math.abs(p - slow[m]!));
          slow[m]! += 0.3 * (p - slow[m]!);
        }
      }
      this.xenonRates(slow);
      this.xenon.equilibrium(this.fissionRate, this.burnout);

      options.trace?.(
        `pass ${String(pass).padStart(3)}${polish ? '*' : ' '} k ${k.toFixed(5)} rods ${rodsIn.toFixed(2)} peak x${(this.peakChannelPower / (this.thermalPower / this.fuelCount)).toFixed(2)} ` +
          `change ${(r.change / NODE_POWER).toFixed(4)} gap ${(gap / NODE_POWER).toFixed(4)} shape ${shapeError.toFixed(4)} axial ${axialChange.toFixed(4)} flow ${(this.coreFlow * 3.6).toFixed(0)} ${this.tilt()} at ${this.describeNode(this.changeAt)}`,
      );
      if (polish > 0) {
        polish++;
        if (r.change < 3e-3 * NODE_POWER && gap < 1e-2 * NODE_POWER) {
          converged = true;
          break;
        }
        continue;
      }
      if (pass > since + 8 && Math.abs(k - 1) < 3e-5 && shapeError < n.designTolerance && axialChange < 3e-3) {
        if (!sharpened && OPERATION.burnupContrast !== 1) {
          // The shape of burn-up along the height that this state makes for itself is found. The
          // core's own is more uneven than that between the middle and the ends (see
          // OPERATION.burnupContrast): that is put in and held, and the search goes on for the
          // rods, the fuel across the core, and how the top differs from the bottom, which goes
          // on following the power.
          let sum = 0;
          for (let j = 0; j < NZ; j++) {
            const both = 0.5 * (this.burnupAxial[j]! + this.burnupAxial[NZ - 1 - j]!);
            sharp[j] = Math.pow(both, OPERATION.burnupContrast);
            sum += wanted[j] = (sharp[j]! * this.burnupAxial[j]!) / both;
          }
          for (let j = 0; j < NZ; j++) this.burnupAxial[j] = (wanted[j]! * NZ) / sum;
          this.setBurnup();
          sharpened = true;
          since = pass;
          last = Math.min(pass + passes, 2 * passes);
          continue;
        }
        polish = 1;
        continue;
      }
      rodsIn = rodSearch.next(k);
      this.setManualRods(rodsIn);
    }
    k = this.finishSteady(power, 'rods');
    this.zoneSignals(this.zoneTargets);
    return { k, passes: Math.min(pass, last), converged, rodsIn };
  }

  /**
   * The flux shape a core is refuelled to keep: level over the inner part, then falling to the
   * edge the way flux falls in a uniform ring of fuel next to a reflector (a quarter cosine that
   * would reach zero a little way into the reflector). Any other fall would need fuel fresher
   * than fresh, or more burnt than spent, somewhere in that ring. Relative values, mean 1 over
   * the fuel channels.
   */
  private designShape(): Float64Array {
    const edge = Math.max(...this.layout.radius) + 0.5 * CORE.pitch;
    const level = NEUTRONICS.plateau * edge;
    const b = (0.5 * Math.PI) / (edge + this.sideSaving - level);
    const shape = new Float64Array(this.fuelCount);
    let sum = 0;
    let count = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      if (this.absorberIn[f]) continue;
      const r = this.layout.radius[this.layout.fuel[f]!]!;
      shape[f] = r <= level ? 1 : Math.cos(b * (r - level));
      sum += shape[f]!;
      count++;
    }
    for (let f = 0; f < this.fuelCount; f++) shape[f]! *= count / sum;
    return shape;
  }

  /** Fuel channels round each column and their weights, for local averages; and the two fields the fuel is arranged by. */
  private nearby: { channels: Int32Array; weights: Float32Array }[] | null = null;
  readonly regionError: Float64Array;
  private readonly regionLog: Float64Array;
  /** Mean k-infinity of each channel's fuel, and channel power over it: the flux, near enough. */
  private readonly channelK: Float64Array;
  private readonly channelFlux: Float64Array;

  /**
   * How far the flux is from the design shape, region by region, and what to do about it. The error is the flux of each
   * region (power over multiplication, so that a fresh assembly beside an old one is not counted
   * as an error; averaged with a bell-shaped weight a metre wide, so that single rods are not
   * chased) against the shape. How
   * much multiplication has to change to remove it follows from the diffusion equation itself:
   * for a flux that is to change by the fraction e, k-infinity must change by
   * M2 (lap e + 2 grad e . grad ln flux), M2 being the migration area. A hot spot, where lap e is
   * negative, gets more burnt fuel. The mean burn-up of the core stays what it is. Returns the
   * largest error.
   */
  private measureShape(shape: Float64Array): number {
    const lat = this.layout.lattice;
    if (!this.nearby) {
      // A bell-shaped weight and not a plain disc: a disc average sees ripples about its own
      // size upside down, and the correction would then feed them.
      const width = NEUTRONICS.designRegion;
      const reach = 3 * width;
      const lists: { channels: Int32Array; weights: Float32Array }[] = [];
      for (let c = 0; c < lat.columns; c++) {
        const channels: number[] = [];
        const weights: number[] = [];
        for (let g = 0; g < this.fuelCount; g++) {
          const d = this.layout.fuel[g]!;
          const r = Math.hypot(lat.x(c) - lat.x(d), lat.y(c) - lat.y(d));
          if (r > reach) continue;
          channels.push(g);
          weights.push(Math.exp((-0.5 * r * r) / (width * width)));
        }
        lists.push({ channels: Int32Array.from(channels), weights: Float32Array.from(weights) });
      }
      this.nearby = lists;
    }
    const nearby = this.nearby;
    const flux = this.channelFlux;
    let fluxSum = 0;
    let shapeSum = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      flux[f] = this.absorberIn[f] ? 0 : this.channelPower[f]! / this.channelK[f]!;
      fluxSum += flux[f]!;
      shapeSum += shape[f]!;
    }
    const mean = fluxSum / shapeSum;
    const e = this.regionError;
    const u = this.regionLog;
    // The outermost metre is corrected like the rest but not counted: fuel cannot be fresher than fresh, and there it may need to be.
    const held = Math.max(...this.layout.radius) - 1.0;
    let worst = 0;
    for (let c = 0; c < lat.columns; c++) {
      const { channels, weights } = nearby[c]!;
      let have = 0;
      let wanted = 0;
      let weight = 0;
      for (let j = 0; j < channels.length; j++) {
        const g = channels[j]!;
        if (this.absorberIn[g]) continue;
        const w = weights[j]!;
        have += w * flux[g]!;
        wanted += w * shape[g]!;
        weight += w;
      }
      e[c] = have / (wanted * mean) - 1;
      u[c] = Math.log(Math.max(1e-9, have / (weight * mean)));
      if (this.layout.radius[c]! < held) worst = Math.max(worst, Math.abs(e[c]!));
    }
    return worst;
  }

  /** One step of arranging the fuel towards the design shape (see measureShape). Returns the largest error before the step. */
  private arrangeFuel(shape: Float64Array): number {
    const worst = this.measureShape(shape);
    const lat = this.layout.lattice;
    const n = NEUTRONICS;
    const nearby = this.nearby!;
    const e = this.regionError;
    const u = this.regionLog;
    // The correction, column by column, then averaged over each region with the same weight the
    // error was: a correction the error cannot see is one it could never take back.
    const nb = lat.neighbour;
    const slope = (a: Float64Array, c: number, minus: number, plus: number): number =>
      minus >= 0 && plus >= 0 ? 0.5 * (a[plus]! - a[minus]!) : plus >= 0 ? a[plus]! - a[c]! : minus >= 0 ? a[c]! - a[minus]! : 0;
    const perCell = n.migrationArea / (CORE.pitch * CORE.pitch);
    const perBurnup = (n.kFresh - n.kSlope * n.burnup) / n.kSlope;
    const raw = this.channelFlux; // reused: the flux is no longer needed
    for (let f = 0; f < this.fuelCount; f++) {
      const c = this.layout.fuel[f]!;
      const xm = nb[c * 4]!;
      const xp = nb[c * 4 + 1]!;
      const ym = nb[c * 4 + 2]!;
      const yp = nb[c * 4 + 3]!;
      let lap = 0;
      if (xm >= 0) lap += e[xm]! - e[c]!;
      if (xp >= 0) lap += e[xp]! - e[c]!;
      if (ym >= 0) lap += e[ym]! - e[c]!;
      if (yp >= 0) lap += e[yp]! - e[c]!;
      const cross = slope(e, c, xm, xp) * slope(u, c, xm, xp) + slope(e, c, ym, yp) * slope(u, c, ym, yp);
      raw[f] = -n.designStep * perBurnup * perCell * (lap + 2 * cross) + n.designGain * e[c]!;
    }
    const limit = 0.6 * n.burnup;
    let sum = 0;
    let count = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      if (this.absorberIn[f]) continue;
      const { channels, weights } = nearby[this.layout.fuel[f]!]!;
      let step = 0;
      let weight = 0;
      for (let j = 0; j < channels.length; j++) {
        step += weights[j]! * raw[channels[j]!]!;
        weight += weights[j]!;
      }
      this.burnupOffset[f] = Math.min(limit, Math.max(-limit, this.burnupOffset[f]! + step / weight));
      sum += this.burnupOffset[f]!;
      count++;
    }
    for (let f = 0; f < this.fuelCount; f++) if (!this.absorberIn[f]) this.burnupOffset[f]! -= sum / count;
    return worst;
  }

  /** A fuel node in words, for the search traces. */
  private describeNode(m: number): string {
    const f = Math.floor(m / NZ);
    const c = this.layout.fuel[f]!;
    const bank = this.banks[this.bankOf[f]!]!;
    const j = this.layout.bankIndex[f]!;
    let rods = '';
    for (let s = 0; s < 4; s++) {
      const nb = this.layout.lattice.neighbour[c * 4 + s]!;
      if (nb >= 0 && this.layout.rodAt[nb]! >= 0) rods += ` rod ${this.layout.rodAt[nb]} at ${this.rods.position[this.layout.rodAt[nb]!]!.toFixed(2)} m`;
    }
    return `channel ${f} layer ${m % NZ} r ${this.layout.radius[c]!.toFixed(2)} power x${(this.channelPower[f]! / (this.thermalPower / this.fuelCount)).toFixed(2)} flow ${bank.flowIn[j]!.toFixed(2)} kg/s xe ${(bank.exitQuality[j]! * 100).toFixed(1)} % burn-up ${this.burnup[m]!.toFixed(1)}${rods}`;
  }

  /** Where the power sits, for the search traces: its centre across the core as a fraction of the radius (x, y), and top half less bottom half over the total. */
  private tilt(): string {
    const lat = this.layout.lattice;
    let x = 0;
    let y = 0;
    let top = 0;
    let total = 0;
    for (let f = 0; f < this.fuelCount; f++) {
      const c = this.layout.fuel[f]!;
      for (let j = 0; j < NZ; j++) {
        const p = this.fission[f * NZ + j]!;
        x += p * lat.x(c);
        y += p * lat.y(c);
        top += j >= NZ / 2 ? p : -p;
        total += p;
      }
    }
    const r = 0.5 * CORE.gridSize * CORE.pitch;
    return `x ${(x / total / r).toFixed(3)} y ${(y / total / r).toFixed(3)} top ${(top / total).toFixed(3)}`;
  }

  /**
   * Set every channel's inlet throttle so that its flow suits its power, as the plant's staff do
   * with the isolating and regulating valve of each channel: more water for the channels that make
   * more power, and the published total.
   */
  trimFlows(): void {
    const meanPower = this.thermalPower / this.fuelCount;
    const meanFlow = CIRCUIT.coreFlow / this.fuelCount;
    for (let f = 0; f < this.fuelCount; f++) {
      const bank = this.banks[this.bankOf[f]!]!;
      const j = this.layout.bankIndex[f]!;
      const wanted = meanFlow * (FUEL_CHANNEL.flowFloor + (1 - FUEL_CHANNEL.flowFloor) * (this.channelPower[f]! / meanPower));
      const actual = bank.flowIn[j]!;
      if (actual > 0) bank.inletLoss[j] = Math.min(2000, Math.max(1, bank.inletLoss[j]! * Math.pow(actual / wanted, 1.2)));
    }
  }

  /**
   * k for the core exactly as it stands (rods, temperatures, steam, xenon as the arrays have
   * them), without letting anything answer: 1 for a state that was settled critical, so that
   * k - 1 is what a change is worth. Replaces the flux shape; reload or settle afterwards.
   */
  multiplication(): number {
    this.rods.compose();
    this.updateCrossSections();
    return this.kinetics.solveCriticality({ tolerance: 1e-7, shapeTolerance: 1e-5 }).k;
  }

  /**
   * Fit the rods with or without the water column under their displacers, in the core as it
   * stands. The rods then put other things in the same places, which is worth some reactivity
   * one way or the other; a core designed for the other rods would have been loaded to suit.
   * So the core is kept exactly as critical as it was: the difference is taken up in the
   * production, as the last parts in 100,000 of any state are. Power and precursors stay as
   * they are; the shape of the flux is found again.
   */
  refitRods(noWaterColumn: boolean): void {
    const rods = this.rods;
    if (rods.design.noWaterColumn === noWaterColumn) return;
    const kin = this.kinetics;
    const options = { tolerance: 1e-7, shapeTolerance: 1e-5 };
    this.readChannels();
    this.updateCrossSections();
    const before = kin.solveCriticality(options).k;
    rods.design.noWaterColumn = noWaterColumn;
    rods.composeWithdrawn();
    rods.compose();
    this.updateCrossSections();
    const after = kin.solveCriticality(options).k;
    kin.productionScale *= before / after;
    kin.evaluate();
    this.computePower();
    this.updateBalance();
  }

  /** The loss coefficient at the inlet of fuel channel f (its flow regulating valve), and a way to change it. */
  inletLoss(f: number): number {
    return this.banks[this.bankOf[f]!]!.inletLoss[this.layout.bankIndex[f]!]!;
  }

  setInletLoss(f: number, value: number): void {
    this.banks[this.bankOf[f]!]!.inletLoss[this.layout.bankIndex[f]!] = value;
  }

  // -------------------------------------------------------------------------------------------
  // Saved states

  /**
   * The state of the core as one binary block: the fuel as arranged, the rods, the channel
   * throttles, and the slow things that remember the past (xenon, iodine, graphite temperature,
   * and decay heat unless it is simply that of long steady running). The quick things are saved
   * only as far as needed to find them again at once: the flux shape and the power of each node.
   */
  save(equilibriumDecay = true): ArrayBuffer {
    const { meta, sections } = this.collect(equilibriumDecay);
    return pack('rbmk-core', meta, sections);
  }

  /** What save() packs, for a caller that packs more round it. */
  collect(equilibriumDecay = true): { meta: Record<string, number | string>; sections: Record<string, ArrayLike<number>> } {
    const losses = new Float64Array(this.fuelCount);
    for (let f = 0; f < this.fuelCount; f++) losses[f] = this.banks[this.bankOf[f]!]!.inletLoss[this.layout.bankIndex[f]!]!;
    const sections: Record<string, ArrayLike<number>> = {
      burnupOffset: this.burnupOffset,
      burnupAxial: this.burnupAxial,
      absorbers: this.absorberIn,
      zoneTargets: this.zoneTargets,
      rods: this.rods.position,
      inletLoss: losses,
      xenon: this.xenon.xenon,
      iodine: this.xenon.iodine,
      graphite: this.graphiteT,
      shape: this.kinetics.shape,
      fission: this.fission,
    };
    if (!equilibriumDecay) sections.decay = this.decay.heat;
    const meta = {
      version: 1,
      params: paramsDigest(),
      power: this.fissionPower,
      // how far from critical the state is, and each group of precursors against its balance with the flux
      reactivity: this.kinetics.reactivity,
      ...Object.fromEntries(this.kinetics.precursorExcess().map((v, g) => [`precursors${g}`, v])),
      controlWater: this.controlWater,
      // what the circuit was giving the channels
      inletEnthalpy0: this.banks[0].inletEnthalpy[0]!,
      inletEnthalpy1: this.banks[1].inletEnthalpy[0]!,
      pIn0: this.banks[0].pIn,
      pIn1: this.banks[1].pIn,
      pOut0: this.banks[0].pOut,
      pOut1: this.banks[1].pOut,
    };
    return { meta, sections };
  }

  /**
   * Take up a saved state and settle the quick things round it: channels for the saved power,
   * then the flux for those channels. Returns how well the state still holds together under the
   * present model: k as found (1 for a state saved critical), the largest change of a node's
   * power against the saved one as a fraction of the mean, and whether the figures in params.ts
   * are those it was saved with.
   */
  load(buffer: ArrayBuffer): { k: number; drift: number; sameParams: boolean } {
    const { kind, meta, sections } = unpack(buffer);
    if (kind !== 'rbmk-core') throw new Error(`not a saved RBMK core: ${kind}`);
    return this.restore(meta, sections);
  }

  /** What load() does with an unpacked state. */
  restore(meta: Record<string, number | string>, sections: Record<string, Float32Array>): { k: number; drift: number; sameParams: boolean } {
    const need = (name: string, length: number): Float32Array => {
      const a = sections[name];
      if (!a || a.length !== length) throw new Error(`saved core: section ${name} missing or of the wrong size`);
      return a;
    };
    const nodes = this.fission.length;
    this.burnupOffset.set(need('burnupOffset', this.fuelCount));
    this.burnupAxial.set(need('burnupAxial', NZ));
    this.absorberIn.set(need('absorbers', this.fuelCount));
    this.zoneTargets.set(need('zoneTargets', 12));
    this.setBurnup();
    this.rods.position.set(need('rods', this.rods.count));
    this.rods.compose();
    this.controlWater = Number(meta.controlWater ?? 1);
    const losses = need('inletLoss', this.fuelCount);
    for (let f = 0; f < this.fuelCount; f++) this.banks[this.bankOf[f]!]!.inletLoss[this.layout.bankIndex[f]!] = losses[f]!;
    this.banks.forEach((bank, i) => {
      bank.inletEnthalpy.fill(Number(meta[`inletEnthalpy${i}`]));
      bank.pIn = Number(meta[`pIn${i}`]);
      bank.pOut = Number(meta[`pOut${i}`]);
    });
    this.rods.scram = false;
    this.rods.frozen = false;
    this.rods.drive.fill(0);
    this.fuelLeft.fill(1);
    for (const bank of this.banks) {
      bank.contact.fill(0);
      bank.choked.fill(0);
      bank.breached.fill(0);
    }
    this.xenon.xenon.set(need('xenon', nodes));
    this.xenon.iodine.set(need('iodine', nodes));
    this.graphiteT.set(need('graphite', nodes));
    const saved = need('fission', nodes);
    const power = Number(meta.power);

    // channels for the saved power; twice, because the graphite's heat depends on the coolant temperature found
    if (sections.decay) this.decay.heat.set(need('decay', this.decay.heat.length));
    else this.decay.equilibrium(saved);
    for (let m = 0; m < nodes; m++) this.heat[m] = (1 - DECAY_HEAT_SHARE) * saved[m]! + this.decay.at(m);
    for (let i = 0; i < 2; i++) {
      this.deliverHeat(0);
      for (const bank of this.banks) bank.settle(30);
      this.readChannels();
    }
    // the flux for those channels
    const kin = this.kinetics;
    kin.shape.set(need('shape', kin.shape.length));
    kin.productionScale = 1;
    this.updateCrossSections();
    const k = kin.solveCriticality({ tolerance: 1e-7, shapeTolerance: 1e-5 }).k;
    kin.productionScale = 1 / k;
    kin.settle(power / ENERGY_PER_NEUTRON);
    kin.makeCritical();
    kin.settle(power / ENERGY_PER_NEUTRON);
    // A state saved while the power was moving is given back the reactivity it had and its
    // precursors as far from balance as they were; one saved steady is exactly critical.
    const reactivity = Number(meta.reactivity ?? 0);
    if (Number.isFinite(reactivity) && Math.abs(reactivity) > STEADY_REACTIVITY && reactivity < 1) {
      kin.productionScale /= 1 - reactivity;
      const excess: number[] = [];
      for (let g = 0; `precursors${g}` in meta; g++) excess.push(Number(meta[`precursors${g}`]));
      kin.scalePrecursors(excess);
      kin.evaluate();
    }
    this.computePower();
    let drift = 0;
    for (let m = 0; m < nodes; m++) drift = Math.max(drift, Math.abs(this.fission[m]! - saved[m]!));
    this.deliverHeat(0);
    this.updateBalance();
    this.slowClock = 0;
    return { k, drift: drift / (power / nodes), sameParams: meta.params === paramsDigest() };
  }

  /** Total flow through the fuel channels, kg/s, and total steam leaving them, kg/s. */
  get coreFlow(): number {
    return this.banks[0].totalFlowIn + this.banks[1].totalFlowIn;
  }

  get steamFlow(): number {
    return this.banks[0].steamOut + this.banks[1].steamOut;
  }

  /** Whether a column holds fuel, for views. */
  isFuel(column: number): boolean {
    const kind = this.layout.kind[column]!;
    return kind === FUEL || kind === ABSORBER;
  }

  /** Whether a column is an axial detector channel. */
  isDetector(column: number): boolean {
    return this.layout.kind[column] === DETECTOR;
  }
}
