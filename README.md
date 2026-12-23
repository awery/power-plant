# Power Plant Workbench

A workbench for understanding power plants, in the browser. A plant stands in 3D at its true size; you cut it open, watch the water, the steam and the electricity move through it, read its instruments, and operate it yourself: by hand, by its procedures, or by breaking something and seeing what follows.

**Try it: <https://awery.github.io/power-plant/>**

One plant can be put on the bench so far:

- an **RBMK-1000**, the Soviet graphite-moderated, boiling-water, pressure-tube reactor, as unit 4 of the Chernobyl plant stood in April 1986: 1,661 fuel channels and 211 control rods in a graphite stack twelve metres across, two circulation loops with eight pumps and four drum separators, and two 500 MW turbines.

With it comes a scenario: **the last twenty-four hours of unit 4**, 25 and 26 April 1986, step by step as the records give them. The steps are what the shift did. What the reactor does in answer is not written anywhere in the scenario: it is worked out by the same simulation that runs the plant on any other day.

The bench itself knows nothing about reactors: a plant plugs in through one interface, and others can follow. A pressurised water reactor, a boiling water reactor and a heavy water reactor are listed as planned.

## Running it

Needs Node 20.19 or newer (or 22.12+).

```sh
npm install
npm run dev        # then open the address it prints, usually http://localhost:5183
```

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Type-check and build the static site into `dist/` |
| `npm run preview` | Serve the built site |
| `npm test` | Physics checks, the plant's behaviour, every procedure and fault, the scenario, and the geometry. Takes five to ten minutes |
| `npm run sim:report -- scripts/rbmk.report.ts` | Print what the model gives next to the published figures (any file in `scripts/` that ends in `.report.ts`) |
| `npm run build:states` | Work out the saved plants under `public/rbmk/` again: the reference core, the states the plant opens in, and the chapters of the scenario. Takes about two hours |

A machine with a real GPU is needed for a smooth view. The simulation runs in a worker of its own, beside the page; it is heavy by the standards of a web page (a flux solve over tens of thousands of nodes, many times a second) and wants a recent desktop processor.

The plant opens at full power. To go straight to something else, say so in the address: `?ic=half-power` for the other state it can open in, `?cut=reactor` for a cutaway (`section`, `reactor`, `plan`, `channel`, `loop`, `drum` or `turbine`), `?tab=scenarios` for a tab of the side panel, `?dock=0` (or `side`, `inst`, with 0 or 1) for a panel put away or shown.

## Using the bench

**Look at it first.** The unit stands under its buildings: reactor hall in the middle, the two pump and drum rooms either side of the reactor, the turbine hall alongside. The **View** tab has the cutaways: a section through the whole unit, the reactor with a quarter removed, a plan through the core that the "Move the cut" slider walks up and down the height, one control rod among its fuel channels, one circulation loop, a drum separator along its length, and turbine 8 along its shaft. "Buildings" takes the walls and roofs away. Click any part to read what it is and does; two figures stand by for scale.

**Follow the flows.** Circulation water goes down from the drum separators to the pumps, up through the fuel channels, and back to the drums as a mixture of water and steam. Steam goes from the drums to the turbines and, as condensate and feedwater, back to the drums. Cooling water crosses the condensers; electricity leaves the generators and comes back to the pump motors. Each can be switched off in the **View** tab; their speed and density follow the plant.

**Colour the core.** "Core colours" paints every fuel channel along its height by what is going on in it: power, steam, fuel temperature, graphite temperature, or xenon. In a section the rods can be seen where they stand: absorber, the water-filled link, the graphite displacer, and the column of water below it.

**Read the overlay.** Five tabs on the view:

- **Plant**: the whole unit on one diagram, with live figures.
- **Core map**: the core from above, every channel and every rod. Hover over a channel for its figures; click rods to select them and drive them in or out.
- **Height**: power, steam and xenon along the height of the core, with the rods drawn at their depths.
- **Reactivity**: what adds to the chain reaction and what takes from it, in β (the delayed-neutron fraction: one β of reactivity too much and the power no longer waits for anything), with the period and the reactivity margin.
- **Trends**: the last minutes or hours, the power on a logarithmic scale.

**Operate it.** The console along the bottom has a tab for each system: Reactor, Circulation, Feedwater, Steam, Electrical, Protection. Gauges, warning lights and a log of alarms stand on the right. The reactor is normally left to its regulators: the twelve local ones (LAR) each hold the power of a zone, or one of the automatic regulators (AR) holds the total; "Power setpoint" tells them what to hold. "Rod operator" on AUTO does what the reactor operator did all shift long: moves manual rods so that the regulators' own rods stay near the middle of their travel, and keeps the power in balance between the top and the bottom of the core. Set it to YOU and the rods are yours.

**Mind the time.** Some things in a reactor take milliseconds and some take a day. The speed buttons run from 1/100 to 600×. At 60× and 600× only the slow things are followed in time (xenon, iodine, graphite and metal temperatures, decay heat) and the rest is solved as a balance at each step; the plant drops back to true-rate computing by itself when something fast happens, and the top bar says what rate it is managing. Space pauses; `.` steps.

**Run a procedure.** **Procedures** lists them. Each step says why it is there and outlines the control it needs; a procedure can also be left to carry itself out.

**Break it.** **Conditions** has the faults, the grid, the temperature of the cooling water, and the changes made to every RBMK after 1986, each as its own switch.

**Make room.** Three buttons in the top bar show and put away the panels round the view: the settings at the left, the console along the bottom, the instruments at the right.

**On a phone** the view has the screen to itself and the panels open one at a time: as a sheet under the view when the phone is held upright, as a column beside it when it lies on its side. The plant's own display over the view starts folded, and opens at a tap on one of its tabs. One finger turns the view, two move it and zoom; a tap on a part says what it is, a tap on a gauge or a warning light says what it is about, and a tap on the core map gives a channel's figures. The simulation asks a great deal of a phone's processor: when it cannot keep up with the clock, the top bar says what rate it is managing.

Sound starts with your first click on the page. The speaker button mutes it.

### The RBMK-1000

Light water boils in 1,661 vertical pressure tubes that pass through a stack of graphite blocks; the graphite, not the water, slows the neutrons down. That is the root of what is peculiar to this reactor: to the chain reaction the water is mainly an absorber, so that more steam in the channels means more reactivity, not less.

- **Soviet designations** are kept, and explained where they appear: **AZ-5**, the emergency protection button that sends every rod in; **LAR** and **AR**, the local and the overall automatic regulators; **BRU-K**, the steam bypass to the condensers; **ORM**, the operating reactivity margin, which is the amount of control rod in the core counted in whole rods.
- **Xenon.** Reduce the power and wait: xenon-135, which the reactor's own iodine goes on decaying into, poisons the core for hours, and rods have to come out to hold the power. *Reduce to half power* does it at 600×; watch the margin fall and come back.
- **Steam and reactivity.** The experiment of that name measures what a change of steam content is worth, at full power and at low power: the same reactor that is docile at full power is not at a tenth of it.
- **The rods.** A withdrawn rod of 1986 has a 4.5 m graphite displacer hanging in the middle of the core with 1.25 m of water above and below it. Going in, the first thing it does is push the lower water out with graphite. Section a rod and watch; the **Reactivity** tab shows, live, what the first 1.25 m of AZ-5 would be worth in the present state of the core.
- **Procedures**: reduce to half power; raise to full power; an emergency shutdown and the removal of decay heat. Exercises: a circulation pump trips; a feed pump trips; a turbine trips and is brought back. Experiments: steam and reactivity; the generator rundown test, carried out as its programme intended.
- **Cutaways**: section through the unit; reactor, quarter removed; plan through the core; a control rod among fuel channels; one circulation loop; a drum separator along its length; turbine 8 along the shaft.
- **Faults**: a circulation pump tripping, another seizing; a feed pump tripping; a feed valve sticking; a turbine trip; loss of the grid; eight rods stuck; a regulator running away; a bypass valve and a safety valve stuck open; a condenser losing its cooling water; a blocked fuel channel; a burst pressure tube; failed in-core detectors.
- **Modifications** (under **Conditions**): the rods as rebuilt after 1986, with no water left under the displacer; fast emergency insertion; the shortened rods joining AZ-5; and a reactivity margin that is displayed live, where in 1986 it had to be asked of the unit's computer and came minutes late. (Exchanging the rods moves the power along the height of the core at once: do it at low power or at the start of a scenario chapter, not at full power.)

### 25 and 26 April 1986

**Scenarios** has the night. Six chapters, each opening from a saved plant that the chapter before it left behind:

| Opens | Chapter |
|---|---|
| 25 April, 01:06 | Coming down for the shutdown |
| 03:47 | Half power, and a postponement |
| 23:10 | Down towards the test power |
| 26 April, 00:28 | The power is lost, and brought back |
| 01:00 | Eight pumps, and the feedwater by hand |
| 01:23:04 | The rundown test |

Each step carries its time from the record, what was done, and what the shift could and could not see; it plays by itself, the long hours in time-lapse and the last hour at its true rate. Played straight through it takes about an hour and a half: the day of the 25th goes by in half an hour of time-lapse, but from 00:28 on the plant is worked out second by second, and the faster buttons gain only what the machine has to spare. That is what the chapters are for. Pause anywhere, jump to a chapter, or take the controls and do otherwise. Three **what-ifs** start from the same saved plants: shutting down at 00:33 instead of raising the power again; the same test at 01:23 with the rods as they were rebuilt afterwards; and the same test with the protection on the loss of both turbines left in force, which the reports of 1986 said would have saved the reactor (in the model it presses the button half a minute sooner, on the same core, with the same result; INSAG-7 came to think as much).

The last chapter runs through the destruction of the reactor. It is shown soberly: the instruments fail, the view goes white for a moment, and what stands afterwards is the unit as it was found, with the upper plate of the reactor on its edge and the roof of the hall gone. An epilogue says what followed and what is still disputed, with its sources. Nobody is depicted.

What the scenario imposes and what it leaves to the model are kept apart. Imposed, because they were acts of people or are simply on record: the power setpoints and their times, the switching of pumps, turbines and protections, the feedwater flows of the last half hour, and the fall of the power at 00:28 (why it fell was never established: the regulator's setpoint is run down to 30 MW, as low as the record has the power, and from 00:33 up to 200 MW). Left to the model: the xenon, the rods the operator's hand has to pull against it, the margin, the shape of the power in the core, the temperatures and the steam, and everything after 01:23:40.

How the model's night stands next to the record (INSAG-7 and its annexes). The model's figures are those of the saved chapters; `npm test` prints them.

| | On record | In the model |
|---|---|---|
| Margin at 01:06 on the 25th, at 3,200 MW | 31 rods | 30 |
| Margin at 07:10, at 1,600 MW | 13.2, the lowest of the day | 18 (its lowest, 13.4, comes at 03:50) |
| Margin at 15:20 | 16.8 | 19 |
| Margin at 23:10 | 26 | 26 |
| Margin at 01:22:30 | 6 to 8 (1.9 by the unit computer's standard count) | 4.3 |
| Rods at the top, of the 187 that enter from above | about 141 | 162 |
| Rod in the core, those 187 together | about 35 m | 40 m |
| Rods of the automatic regulator | 1.4 m and 1.6 m in | 2.6 m in |
| Water entering the core, short of boiling | 3 °C | 1 °C |
| Power along the height | two humps, the larger at the top | nearly level, 52 % of it in the upper half |
| What AZ-5 does first | adds reactivity: about 1 β in the reconstructions | adds 1.2 β over the first 1.25 m of travel |
| Power passes 530 MW | 3 s after the button | 2.3 s after |
| Pressure tubes burst | 7 to 9 s after the button | 4.3 s after; the plate lifts at 4.4 s |

(The count of rods at the top and their metres are not official figures: they are counted from the recorder's printout as a secondary source reproduces it.)

The model reaches the state of 01:23 by its own road, and gets there with less in hand than the record and a core that is quicker to go. Through the morning of the 25th it also leans further towards its top than a crew would have let it: at the worst the upper half of the core makes 63 % of the power.

## What is simulated

The plant is a physical model, not an animation with numbers attached. It is also a teaching model and not a licensing code; what was simplified, and what was fitted, is listed below.

- **Neutrons**: one-group diffusion with six groups of delayed neutrons, in three dimensions, on the real lattice: one cell for each of the 1,884 positions of the core (fuel channel, control rod or detector) inside a ring of reflector, fourteen layers of half a metre along the height. Each cell has its own absorption and production, and that is where the feedbacks live: water absorbs, so steam adds reactivity; hotter fuel absorbs more (Doppler); hotter graphite adds reactivity in a burnt core; xenon absorbs. Iodine-135 and xenon-135 are followed in every node, as is the heat of decay.
- **Rods**: all 211 individually, as geometry. At each height a control channel holds absorber, graphite displacer or water, and the cell's absorption follows from which. Nothing in the code says that an emergency shutdown may add reactivity: when it does, it is because water columns under withdrawn rods are being replaced by graphite where the flux is high.
- **Burn-up**: a map settled beforehand so that the core at full power is critical, level across its width and in balance with its own xenon and graphite temperatures, as a core refuelled a channel or two a day for years comes to be.
- **Fuel channels**: each of the 1,661 is a boiling channel along its height: enthalpy carried by the flow, quality, slip between steam and water, two-phase pressure drop, the fuel's own heat capacity and its heat transfer to the water, the graphite round it. Flows divide among the channels of a loop by their resistances.
- **Circulation**: two loops, each with two drum separators, four pumps with their head curves, inertia and coast-down, suction and pressure headers. Drums with mass and energy in balance at saturation, level with swell and shrink.
- **Steam and feedwater**: steam headers, the bypass to the condensers and the safety valves, two turbines with governor and stop valves and rotor inertia, condensers, feed pumps and feed valves with their level regulators.
- **Electrical**: two generators on a grid, their breakers, the 6 kV sections that feed the pumps, the reserve supply and the transfer to it, and the arrangement the 1986 test was about: a generator, cut off from steam and grid, feeding four circulation pumps as it coasts down.
- **Regulation and protection**: twelve local automatic regulators, three overall ones, the operator's hand on the manual and shortened rods; emergency protection on power, period, drum level and pressure, feedwater, pumps and turbines, each with the key that could block it in 1986.
- **Damage**: fuel enthalpy node by node, fuel breaking up and giving its heat to the water in milliseconds, pressure tubes bursting, steam in the reactor space, the upper plate lifting, the rods stopping where they are. After that the plant is destroyed: instruments read failed and nothing can be operated.

Two ways of computing share the work. Up to 10× everything is integrated in time, with steps down to 2 ms while fuel is being damaged; the display then runs slower than asked, and says so. At 60× and 600× the fast things are solved as a balance at every step and only the slow ones are integrated.

Reference figures from the model at full power: 3,200 MW thermal; 37,500 t/h through the core on six pumps, entering at 269 °C and leaving with 15 % of steam by mass; drum separators at 6.86 MPa; 5,600 t/h of steam; two turbogenerators at 505 MW each, 1,010 MW gross and 940 MW to the grid; a reactivity margin of 30 rods; the hottest channel at 1.43 times the mean; fuel at 590 °C on average and graphite at 460 °C. Held in reactivity: xenon −5.2 β, graphite +2.9 β, steam +1.5 β, fuel temperature −1.1 β. `npm run sim:report -- scripts/plant.report.ts` prints the whole balance.

Known simplifications, and what was fitted:

- **One energy group, homogenised cells.** The constants of the neutron model (in `src/plants/rbmk/params.ts`, each marked MODEL and saying what it was fitted to) were chosen so that the reactor behaves as published; they are not measured properties. Published and modelled figures stand side by side in `npm run sim:report -- scripts/rbmk.report.ts`. The model's rods are worth too much singly and too little all together (a manual rod near the middle about 70 pcm against a published 50; the whole emergency protection 6.0 % against 10.5 % or more). Its power coefficient at full power is −0.4 × 10⁻⁶ per MW against a published −0.5, and turns positive below about 40 % of full power where the published figure is about 20 %. And its core holds its shape along the height far less firmly than the real one (the first axial shape lies 8 mk below critical against a published 25), which is why it leans towards its top or its bottom so readily.
- **The burn-up map is synthetic.** Nobody outside has the loading of unit 4, channel by channel. Along the height the model's burn-up is made more uneven between the middle and the ends than its own full-power state would make it (`OPERATION.burnupContrast`). That figure was fitted to the night of 26 April: a core whose upper and lower halves, in the words of INSAG-7, ran almost independently, and an emergency protection that began by adding reactivity. The model's core of 01:23 does not show the two humps of the record for all that; its power stands nearly level along the height. At full power the same burn-up puts two low humps of power towards the ends of the core instead of one in the middle, and the hottest graphite stands at about 810 °C, above the design limit of 750 °C.
- **The reactivity of the fuel is fitted too**, to four figures (`NEUTRONICS.kFresh`), and the outcome of the night hangs on the fourth. It sets how many rods are still part-way in at 01:23, and a rod more than 1.25 m in has no water left under its displacer to push out. With half a part in a thousand more, some 47 m of rod are in instead of 40, AZ-5 begins by adding 0.8 to 0.9 β instead of 1.2, and the same button then either destroys the reactor two seconds later or, according to where the last rods happened to stand, sends the power to four or five times full power and shuts the reactor down intact. `scripts/night.report.ts` plays the last chapters again with other steps to show how far the outcome depends on such things.
- **The reactivity margin** is counted as rod lengths in the core weighted by the square of the local power, which is not the unit computer's own procedure (that one is not published in enough detail to copy).
- **Rod positions in the scenario are the hand's, not the record's.** The record has each rod's depth at 01:22:30. The scenario does not set them: the model's operator pulls rods against the xenon by its own rule, and arrives at its own pattern. The rule is simple: keep the regulators' own rods near the middle of their travel and the power level between top and bottom, taking the rod that is most out of line in the zone that most needs it. The twelve rods of the local regulators, once those are switched off at 00:28, are moved by the hand like any others.
- **Missing systems**: no emergency core cooling, no diesel generators, no emergency feedwater, no deaerators as separate vessels; the reactor cannot be started from cold, and opens at power.
- **Damage is an estimate.** Thresholds for fuel breaking up and tubes bursting are published energies per gram of fuel, applied node by node; the fuel's heat capacity is constant and the cladding is lumped into it. The model says that the reactor destroys itself and roughly how fast; it does not say how many explosions there were or what the second one was, which is still disputed. The wrecked unit is drawn stylised.
- **True-rate chapters run slower than the clock** on most machines while the plant is being worked out by the millisecond.

## Sources

- IAEA Safety Series No. 75-INSAG-7, *The Chernobyl Accident: Updating of INSAG-1* (1992), with its Annex I (report of a commission of the USSR state committee for the supervision of safety in industry and nuclear power, 1991) and Annex II (report of a working group of Soviet experts, 1991). The times and events of the scenario are these, and where the annexes disagree the step says so.
- USSR State Committee on the Utilization of Atomic Energy, *The accident at the Chernobyl nuclear power plant and its consequences* (information compiled for the IAEA experts' meeting, Vienna, August 1986), Part I and Annex 2, *Design of the reactor plant*: dimensions, counts, ratings and settings.
- IAEA Safety Series No. 75-INSAG-1, *Summary Report on the Post-Accident Review Meeting on the Chernobyl Accident* (1986): the first account, which INSAG-7 revised.
- N. A. Dollezhal, I. Ya. Emelyanov, *Kanalnyi yadernyi energeticheskii reaktor* (Atomizdat, 1980): the first-generation RBMK-1000, used only where nothing later gives a figure.
- US Department of Energy, DOE/NE-0076 (1986), and Atomic Energy of Canada Limited, AECL-9424 (1987) and AECL-9604 (1988): early Western analyses of the accident sequence.

Every DESIGN figure in `params.ts` cites the passage it comes from.

## How it is put together

```
src/
  core/            the bench: knows nothing about any particular plant
    types.ts       the contract between the bench and a plant
    Workbench.ts   loads a plant and runs the simulate-and-draw loop; time scales, the plant's clock
    Stage.ts       scene, camera, lights, sized to the plant
    Cutaway.ts     section planes and filled cut faces
    FlowSystem.ts  particles that travel along paths
    Parts.ts       picking, highlighting and name tags, also of instanced parts
    script.ts      automatic runs of a checklist or a scenario chapter
    pack.ts        saved plants as one binary file
    ...
  ui/              panels generated from a plant's specs; the core map, trends and alarm log
  physics/         building blocks with no three.js and no DOM in them
    kinetics/      lattice, diffusion solver, space-time kinetics, xenon, decay heat, point kinetics
    thermal/       water and steam properties, boiling channels, drum, pump
    steam/         turbine
    control/       PID
  plants/
    index.ts       the list of plants
    shared/        rig building, the figures for scale, the sound worklet's plumbing,
                   and remote/, which runs a plant's simulation in a worker
    rbmk/
      params.ts      every figure, DESIGN (with its source) or MODEL (with what it was fitted to)
      layout.ts      the lattice: which position holds what
      sim.ts, sim/   the simulation: core, rods, circuit, steam, feedwater, electrical,
                     regulators, protection, the operator's hand, damage
      spec.ts        controls, gauges, warning lights, as data
      checklists.ts  procedures, each step able to check and to perform itself
      faults.ts      faults
      scenarios/     25 and 26 April 1986, its what-ifs, and the timeline helpers
      states.ts      the saved plants it can open in
      model/         geometry of every part, built in code; wreck.ts is the unit afterwards
      view.ts, view/ the 3D rig, the coloured core, flows, and the overlay's five tabs
      audio.ts, audio/  sound from the turbines, pumps, steam and alarms
public/rbmk/       saved plants: the reference core, the opening states, the scenario's chapters
test/              physics, behaviour, procedures, faults, the scenario, geometry
scripts/           calibration reports, and states.build.ts, which makes public/rbmk/
```

There are no model files or textures: every part is generated from dimensions in code, which is what lets the section planes cut real solids.

The saved plants are the `.bin` files under `public/rbmk/`: a short JSON header, then the numbers of every rod, channel and node at one moment, as the simulation wrote them. They take from minutes to hours of computing to reach, so they are kept in the repository. Each carries a digest of `params.ts`. Change a figure there and they are out of date: the app says so when it loads one, a test fails, and `npm run build:states` makes them again.

## Adding a plant

A plant is a `PlantDefinition` (see [src/core/types.ts](src/core/types.ts)): a description in data, and a factory that builds three objects.

1. **Describe it.** Name, category, specs, and lists of `controls` (each on a console panel), `gauges`, `annunciators`, `faults`, `checklists`, initial conditions and scenarios. The whole user interface is generated from these, so a new plant needs no UI code.
2. **Simulate it.** Implement `PlantSim`: named `inputs` the controls write to, `outputs` in SI units the gauges read, `faults`, `step(dt, budgetMs)` returning the time it actually covered, the largest time scale it can honour just now, and `save()` and `load()` for snapshots. It may emit messages for the operator.
3. **Draw it.** Implement `PlantView`: build meshes under `root`, registering each material with the cutaway and each part with the part registry; say how large the scene is; declare flow groups and cut presets; animate everything in `update()`. An overlay of the plant's own goes in `hud`.
4. **Give it a voice** (optional). Implement `PlantAudio` and connect to the audio bus.
5. **List it** in [src/plants/index.ts](src/plants/index.ts), with `create: async (ctx) => (await import('./create')).createMyPlant(ctx)` so that its code is only loaded when it is put on the bench.

Nothing in `core/` or `ui/` assumes a reactor, except the core map, which a plant hands over through its `hud`. `physics/` is there to be shared: a pressurised water reactor would take the kinetics, xenon, decay heat, water properties, pumps and turbine as they are, and bring its own pressuriser and steam generators.

Things worth copying from the RBMK:

- Keep every figure in one `params.ts` and say for each whether it is the plant's or the model's, and where it comes from.
- Run the simulation in a worker (`plants/shared/remote/`) as soon as a step costs more than a millisecond or two: the page stays smooth while the plant is slow.
- Save the states that take long to reach, and stamp them with a digest of the parameters.
- Write the behaviour tests against the bare simulation: every procedure and every fault of the RBMK runs headless in [test/](test/).

## Calibrating

The reports in `scripts/` are how the model was fitted and how it can be refitted. Each runs with `npm run sim:report -- scripts/<name>.report.ts`, and takes other figures than those of `params.ts` from the environment (`TUNE="kFresh=1.25 burnupContrast=1.5"`, see `scripts/tune.ts`). `npm run build:states` takes them too, and with `STATES_DIR=<folder>` writes its plants there instead of `public/rbmk/`: a candidate set of figures can be built and played through the scenario without touching the app's own states.

| Report | What it prints |
|---|---|
| `rbmk.report.ts` | The core at full power against the published figures: coefficients, rod worths, xenon, emergency protection |
| `plant.report.ts` | The heat balance of the whole unit |
| `design.report.ts` | Settles a reference core with the figures given, and says what it is like |
| `quick.report.ts` | The core of 01:23 on 26 April by a short cut, in two minutes: the day's xenon on the core alone, then what AZ-5 is worth by metres of travel |
| `history.report.ts` | The whole of 25 and 26 April on the whole plant, stage by stage, in an hour or more |
| `night.report.ts` | The last chapters of the scenario again from their saved plants, with other steps: how far the outcome hangs on the path taken |
| `scram.report.ts`, `excursion.report.ts`, `margin.report.ts` | Emergency protection from different states; a power excursion and the damage it does; the reactivity margin by different counts |
| `procedures.report.ts`, `faults.report.ts`, `solver.report.ts` | Every procedure and fault, with timings; the cost of a step |
