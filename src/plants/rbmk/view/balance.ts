// Where the reactivity is: what each thing in the core adds to or takes from the chain reaction,
// in units of β (the delayed-neutron fraction), and what is left over. A steady reactor is one
// where all of it cancels; the operator's whole job is to know which of these is moving.

import { h, setText, toggleClass } from '../../../ui/dom';
import { PERIOD_STEADY } from '../period';
import { marginAgeText } from '../spec';
import type { RbmkPlant } from '../plant';

interface Row {
  id: string;
  label: string;
  hint: string;
  value: (o: Record<string, number>) => number;
}

const ROWS: Row[] = [
  { id: 'rods', label: 'Rods', hint: 'Every absorber standing in the core, less the water the displacers keep out. More negative with more rods in.', value: (o) => o.rhoRods ?? 0 },
  { id: 'xenon', label: 'Xenon', hint: 'Xenon-135, the strongest absorber fission leaves behind. It is burnt by the neutrons themselves, and goes on being made for hours from iodine after the power falls: so it builds up after every reduction.', value: (o) => o.rhoXenon ?? 0 },
  { id: 'steam', label: 'Steam', hint: 'Steam in the channels in place of water. Water absorbs neutrons and this reactor does not need it to slow them down, so more steam means MORE reactivity: the positive void effect.', value: (o) => o.rhoSteam ?? 0 },
  { id: 'fuel', label: 'Fuel temperature', hint: 'Hot uranium-238 captures more neutrons (Doppler effect). Always negative, and immediate: the one feedback that opposes a fast rise in power.', value: (o) => o.rhoFuel ?? 0 },
  { id: 'graphite', label: 'Graphite temperature', hint: 'Hot graphite makes the neutrons more effective in burnt fuel. Positive, and slow: the graphite takes the best part of an hour to follow the power.', value: (o) => o.rhoGraphite ?? 0 },
];

const SPAN = 8; // beta at the end of a bar
const FINE = 1.2; // beta at the end of the net bar

export class BalancePane {
  readonly el: HTMLElement;
  private readonly bars: HTMLElement[] = [];
  private readonly values: HTMLElement[] = [];
  private readonly netBar = h('i', { class: 'balance-bar' });
  private readonly netValue = h('span', { class: 'balance-value' });
  private readonly period = h('span', { class: 'balance-figure' });
  private readonly margin = h('span', { class: 'balance-figure' });
  private readonly coefficient = h('span', { class: 'balance-figure' });
  private readonly first = h('span', { class: 'balance-figure' });
  private readonly xenon = h('span', { class: 'balance-figure' });
  private readonly marginNote = h('p', { class: 'note' });

  constructor(private readonly sim: RbmkPlant) {
    const table = h('div', { class: 'balance-table' });
    for (const row of ROWS) {
      const bar = h('i', { class: 'balance-bar' });
      const value = h('span', { class: 'balance-value' });
      this.bars.push(bar);
      this.values.push(value);
      table.append(h('span', { class: 'balance-label', text: row.label, title: row.hint }), h('span', { class: 'balance-track' }, h('b', {}), bar), value);
    }
    const net = h(
      'div',
      { class: 'balance-table net' },
      h('span', { class: 'balance-label', text: 'Net reactivity', title: 'What is left when everything is added up, with the reactivity built into the fuel. Zero when the power is steady.' }),
      h('span', { class: 'balance-track fine', title: 'From -1.2 to +1.2 β. The mark at +1 β is prompt criticality: beyond it the power no longer waits for the delayed neutrons.' }, h('b', {}), h('b', { class: 'prompt' }), this.netBar),
      this.netValue,
    );
    const figures = h(
      'div',
      { class: 'balance-figures' },
      h('span', { class: 'balance-label', text: 'Period', title: 'Time for the power to change by a factor e at its present rate.' }),
      this.period,
      h('span', { class: 'balance-label', text: 'Margin (ORM)', title: 'Operating reactivity margin: the absorber in the core, counted in fully inserted rods.' }),
      this.margin,
      h('span', { class: 'balance-label', text: 'Xenon in the core', title: 'How much xenon-135 there is, against what a core running steadily at full power holds, and which way it is going. It rises for some three hours after a reduction of power and falls after an increase, then turns.' }),
      this.xenon,
      h('span', { class: 'balance-label', text: 'Steam in the core', title: 'Share of the coolant volume that is steam, weighted as the neutrons see it.' }),
      this.coefficient,
      h('span', {
        class: 'balance-label',
        text: 'AZ-5, first 1.25 m',
        title: 'What the first three seconds of an emergency insertion would do to the reactivity with the rods where they are now. Above zero, the protection begins by adding reactivity: graphite displacers pushing water out of the bottom of the core before the absorbers have reached it.',
      }),
      this.first,
    );
    this.el = h(
      'div',
      { class: 'hud-pane balance-pane' },
      h('p', { class: 'note', text: 'Reactivity in β, counted from a cold core without rods or xenon. Bars run from -8 to +8 β.' }),
      table,
      net,
      figures,
      this.marginNote,
    );
  }

  update(): void {
    const o = this.sim.outputs;
    ROWS.forEach((row, i) => {
      const v = row.value(o);
      place(this.bars[i]!, v, SPAN);
      setText(this.values[i]!, signed(v, 2));
    });
    const net = o.reactivity ?? 0;
    place(this.netBar, net, FINE);
    setText(this.netValue, signed(net, 3));
    toggleClass(this.netBar, 'hot', net > 0.5);
    const period = o.period ?? Infinity;
    setText(this.period, Math.abs(period) < PERIOD_STEADY ? `${period > 0 ? 'rising' : 'falling'}, ${Math.abs(period).toFixed(Math.abs(period) < 10 ? 1 : 0)} s` : 'steady');
    const margin = o.marginShown ?? o.margin ?? 0;
    const age = o.marginAge ?? 0;
    setText(this.margin, age >= 30 ? `${margin.toFixed(1)} rods, ${marginAgeText(age)}` : `${margin.toFixed(1)} rods`);
    toggleClass(this.margin, 'warn', margin < 26 && margin >= 15);
    toggleClass(this.margin, 'bad', margin < 15);
    const trend = (o.xenonTrend ?? 0) * 100;
    setText(this.xenon, `${((o.xenon ?? 0) * 100).toFixed(0)} %, ${Math.abs(trend) < 0.3 ? 'steady' : `${trend > 0 ? 'rising' : 'falling'} ${Math.abs(trend).toFixed(Math.abs(trend) < 10 ? 1 : 0)} %/h`}`);
    setText(this.coefficient, `${((o.voidSeen ?? 0) * 100).toFixed(0)} %`);
    const first = o.scramFirst ?? 0;
    setText(this.first, signed(first, 2));
    toggleClass(this.first, 'bad', first > 0);
    const note =
      margin >= 26
        ? 'Margin within the 1986 rules (26 rods or more).'
        : margin >= 15
          ? 'Margin below 26 rods: under the 1986 rules, running on needed the chief engineer’s permission.'
          : 'Margin below 15 rods: under the 1986 rules the reactor was to be shut down at once. With so few rods in, an emergency insertion first adds reactivity at the bottom of the core.';
    setText(this.marginNote, note);
  }
}

const signed = (v: number, decimals: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(decimals)} β`;

/** Stretch a bar from the middle of its track to the value. */
function place(bar: HTMLElement, value: number, span: number): void {
  const half = Math.min(1, Math.abs(value) / span) * 50;
  const left = value >= 0 ? 50 : 50 - half;
  bar.style.left = `${left.toFixed(1)}%`;
  bar.style.width = `${half.toFixed(1)}%`;
  toggleClass(bar, 'negative', value < 0);
}
