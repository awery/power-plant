// The plant on one diagram, with its figures: reactor, the two circulation loops with their drum
// separators and pumps, steam to the two turbogenerators, feedwater back from the deaerators.

import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { h } from '../../../ui/dom';
import { FEED_PUMP_IDS } from '../inputs';
import { ELECTRICAL, PUMPS } from '../params';
import type { RbmkPlant } from '../plant';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

const WATER = '#38c6e8';
const STEAM = '#e8ecef';
const FEED = '#4da3ff';
const OFF = '#4a4d54';

export class MimicPane {
  readonly el: HTMLElement;
  private readonly texts = new Map<string, SVGTextElement>();
  private readonly shapes = new Map<string, SVGElement>();
  private readonly last = new Map<string, string>();

  constructor(private readonly sim: RbmkPlant) {
    const svg = s('svg', { viewBox: '0 0 384 330', class: 'mimic', role: 'img', 'aria-label': 'Plant diagram' });
    const line = (id: string, d: string, color: string, width = 2): void => {
      const p = s('path', { d, fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      this.shapes.set(id, p);
      svg.append(p);
    };
    const text = (id: string, x: number, y: number, anchor = 'middle', cls = 'mimic-value'): void => {
      const t = s('text', { x, y, 'text-anchor': anchor, class: cls });
      this.texts.set(id, t);
      svg.append(t);
    };
    const label = (x: number, y: number, content: string, anchor = 'middle'): void => {
      svg.append(s('text', { x, y, 'text-anchor': anchor, class: 'mimic-label' }, content));
    };
    const shape = <T extends SVGElement>(id: string, el: T, title?: string): T => {
      if (title) el.append(s('title', {}, title));
      this.shapes.set(id, el);
      svg.append(el);
      return el;
    };

    // --- steam: drums up to the header, header to the turbines
    line('steam1', 'M90 92 V16', STEAM);
    line('steam2', 'M294 92 V16', STEAM);
    line('header', 'M52 16 H332', STEAM, 3);
    line('admit7', 'M52 16 V28', STEAM);
    line('admit8', 'M332 16 V28', STEAM);
    text('header', 192, 11);
    for (const [n, x, gx] of [
      [7, 52, 104],
      [8, 332, 280],
    ] as const) {
      const dir = n === 7 ? 1 : -1;
      // turbine: narrow where the steam comes in, wide where it leaves
      shape(`tg${n}`, s('path', { d: `M${x - 10 * dir} 28 L${x + 26 * dir} 22 V50 L${x - 10 * dir} 44 Z`, class: 'mimic-machine' }), `Turbine ${n}: K-500-65/3000`);
      shape(`gen${n}`, s('circle', { cx: gx, cy: 36, r: 11, class: 'mimic-machine' }), `Generator ${n}`);
      svg.append(s('path', { d: `M${x + 26 * dir} 36 H${gx - 11 * dir}`, stroke: '#8f949c', 'stroke-width': 2 }));
      svg.append(s('text', { x: gx, y: 39.5, 'text-anchor': 'middle', class: 'mimic-glyph' }, 'G'));
      shape(`cond${n}`, s('rect', { x: x - (n === 7 ? 12 : 28), y: 54, width: 40, height: 11, rx: 2, class: 'mimic-vessel' }), `Condenser of turbine ${n}`);
      text(`tg${n}mw`, gx + 20 * dir, 33, n === 7 ? 'start' : 'end', 'mimic-value big');
      text(`tg${n}rpm`, gx + 20 * dir, 45, n === 7 ? 'start' : 'end');
      text(`tg${n}vac`, x - 16 * dir, 63, n === 7 ? 'end' : 'start');
    }
    label(192, 56, 'to the grid');
    text('grid', 192, 69, 'middle', 'mimic-value big');
    text('bypass', 192, 80);
    text('relief', 192, 90);

    // --- drum separators (two a loop, drawn as one)
    for (const [n, x] of [
      [1, 30],
      [2, 234],
    ] as const) {
      svg.append(s('rect', { x, y: 92, width: 120, height: 26, rx: 13, class: 'mimic-vessel' }));
      // the water in it: a strip whose height is set from the level
      const clip = s('clipPath', { id: `mimic-drum${n}` }, s('rect', { x, y: 92, width: 120, height: 26, rx: 13 }));
      svg.append(clip);
      shape(`water${n}`, s('rect', { x, y: 105, width: 120, height: 13, fill: WATER, opacity: 0.55, 'clip-path': `url(#mimic-drum${n})` }));
      text(`drumP${n}`, x + 34, 108.5);
      text(`drumL${n}`, x + 88, 108.5);
      label(x + 60, 88, `Drum separators, loop ${n}`);
    }

    // --- reactor, and the steam-water lines up to the drums
    line('riser1', 'M170 150 L128 118', WATER, 3);
    line('riser2', 'M214 150 L256 118', WATER, 3);
    svg.append(s('rect', { x: 152, y: 150, width: 80, height: 88, rx: 3, class: 'mimic-reactor' }));
    shape('glow', s('rect', { x: 158, y: 156, width: 68, height: 76, rx: 2, fill: '#ff8a3d', opacity: 0 }));
    svg.append(s('text', { x: 192, y: 166, 'text-anchor': 'middle', class: 'mimic-label plain' }, 'REACTOR'));
    text('power', 192, 187, 'middle', 'mimic-value huge plain');
    text('thermal', 192, 201, 'middle', 'mimic-value plain');
    text('quality', 192, 218, 'middle', 'mimic-value plain');
    svg.append(s('text', { x: 192, y: 228, 'text-anchor': 'middle', class: 'mimic-label plain' }, 'steam at outlet'));

    // --- circulation pumps: suction header from the drums, pressure header to the reactor
    for (const [loop, x0, drum, side] of [
      [1, 30, 58, 1],
      [2, 264, 326, -1],
    ] as const) {
      const xs = [0, 1, 2, 3].map((i) => x0 + 12 + i * 22);
      line(`down${loop}`, `M${drum} 118 V172`, WATER, 3);
      line(`suction${loop}`, `M${x0} 172 H${x0 + 90}`, WATER, 3);
      line(`pressure${loop}`, `M${x0} 222 H${x0 + 90}`, WATER, 3);
      const from = side > 0 ? x0 + 90 : x0;
      line(`inlet${loop}`, `M${from} 222 H${side > 0 ? 138 : 246} V246 H${side > 0 ? 176 : 208} V238`, WATER, 3);
      xs.forEach((x, i) => {
        const id = `${loop}${i + 1}`;
        svg.append(s('path', { d: `M${x} 172 V222`, stroke: OFF, 'stroke-width': 1.5 }));
        shape(`mcp${id}`, s('circle', { cx: x, cy: 197, r: 9, class: 'mimic-pump' }));
        svg.append(s('text', { x, y: 200.5, 'text-anchor': 'middle', class: 'mimic-glyph small' }, id));
      });
      text(`flow${loop}`, side > 0 ? x0 + 62 : x0 + 28, 166);
      text(`inlet${loop}`, x0 + 45, 236);
    }
    label(75, 250, 'Circulation pumps');
    label(309, 250, 'Circulation pumps');

    // --- 6 kV sections
    ELECTRICAL.buses.forEach((name, b) => {
      const x = 150 + b * 22;
      shape(`bus${name}`, s('rect', { x, y: 256, width: 18, height: 9, rx: 2, class: 'mimic-bus' }), `6 kV section ${name}`);
      svg.append(s('text', { x: x + 9, y: 263.5, 'text-anchor': 'middle', class: 'mimic-glyph tiny' }, name));
    });

    // --- feedwater: deaerators, feed pumps, and up both sides to the drums
    svg.append(s('rect', { x: 142, y: 276, width: 100, height: 18, rx: 9, class: 'mimic-vessel' }));
    label(192, 273, 'Deaerators');
    text('deaerator', 192, 288.5);
    line('feedHeader', 'M12 314 H372', FEED, 2.5);
    line('feed1', 'M12 314 V105 H30', FEED, 2.5);
    line('feed2', 'M372 314 V105 H354', FEED, 2.5);
    FEED_PUMP_IDS.forEach((n, i) => {
      const x = 152 + i * 20;
      svg.append(s('path', { d: `M${x} 294 V314`, stroke: OFF, 'stroke-width': 1.5 }));
      shape(`fp${n}`, s('circle', { cx: x, cy: 304, r: 6.5, class: 'mimic-pump' }), `Feed pump ${n}`);
      svg.append(s('text', { x, y: 307, 'text-anchor': 'middle', class: 'mimic-glyph tiny' }, String(n)));
    });
    text('feed1', 18, 276, 'start');
    text('feed2', 366, 276, 'end');
    text('feedT', 192, 326);
    label(60, 326, 'Feedwater');

    this.el = h('div', { class: 'hud-pane mimic-pane' });
    this.el.append(svg);
  }

  private set(id: string, value: string): void {
    if (this.last.get(id) === value) return;
    this.last.set(id, value);
    const t = this.texts.get(id);
    if (t) t.textContent = value;
  }

  private attr(id: string, name: string, value: string | number): void {
    const key = `${id}@${name}`;
    const v = String(value);
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    this.shapes.get(id)?.setAttribute(name, v);
  }

  /** A line carries something or it does not. */
  private live(id: string, color: string, on: boolean): void {
    this.attr(id, 'stroke', on ? color : OFF);
  }

  update(u: UnitSystem): void {
    const o = this.sim.outputs;
    const val = (key: string): number => o[key] ?? 0;
    const flow = (key: string): string => formatValue(val(key), 'tonneFlow', u);
    const pressure = (key: string): string => formatValue(val(key), 'pressure', u, 2);

    // reactor
    this.set('power', `${(val('neutronPower') * 100).toFixed(val('neutronPower') < 0.1 ? 2 : 1)} %`);
    this.set('thermal', formatValue(val('power'), 'megawatt', u));
    this.set('quality', `${(50 * (val('exitQuality1') + val('exitQuality2'))).toFixed(1)} %`);
    this.attr('glow', 'opacity', Math.min(0.75, 0.75 * val('neutronPower')).toFixed(2));

    // loops
    for (const n of [1, 2]) {
      this.set(`drumP${n}`, pressure(`drumPressure${n}`));
      this.set(`drumL${n}`, formatValue(val(`level${n}`), 'level', u));
      // the drum is 26 px high; its gauge zero stands a little under the middle
      const top = Math.min(117, Math.max(93, 106 - val(`level${n}`) * 10));
      this.attr(`water${n}`, 'y', top.toFixed(1));
      this.attr(`water${n}`, 'height', (118 - top).toFixed(1));
      this.set(`flow${n}`, flow(`flow${n}`));
      this.set(`inlet${n}`, `${formatValue(val(`inletT${n}`), 'temperature', u, 1)} in`);
      const moving = val(`flow${n}`) > 50;
      for (const id of [`down${n}`, `suction${n}`, `pressure${n}`, `inlet${n}`, `riser${n}`]) this.live(id, WATER, moving);
      this.live(`steam${n}`, STEAM, val(`steam${n}`) > 5);
      this.live(`feed${n}`, FEED, val(`feed${n}`) > 5);
      this.set(`feed${n}`, flow(`feed${n}`));
      for (let i = 1; i <= 4; i++) {
        const speed = val(`mcpSpeed${n}${i}`) / PUMPS.speed;
        this.attr(`mcp${n}${i}`, 'class', `mimic-pump ${speed > 0.9 ? 'on' : speed > 0.05 ? 'coasting' : ''}`);
      }
    }

    // steam side
    this.set('header', `${pressure('steamHeader')} · ${flow('steamFlow')}`);
    this.live('header', STEAM, val('steamFlow') > 5);
    for (const n of [7, 8]) {
      const tg = `tg${n}`;
      const latched = val(`${tg}StopValve`) > 0.5;
      const onGrid = val(`${tg}Output`) !== 0 || (val(`${tg}Frequency`) > 49.5 && latched && this.sim.inputs[`${tg}Breaker`]! > 0.5);
      this.attr(tg, 'class', `mimic-machine ${latched ? 'on' : ''}`);
      this.attr(`gen${n}`, 'class', `mimic-machine ${onGrid ? 'on' : val(`${tg}Rpm`) > 100 ? 'coasting' : ''}`);
      this.live(`admit${n}`, STEAM, val(`${tg}Steam`) > 2);
      this.set(`${tg}mw`, formatValue(val(`${tg}Output`), 'megawatt', u));
      this.set(`${tg}rpm`, formatValue(val(`${tg}Rpm`), 'rpm', u));
      this.set(`${tg}vac`, formatValue(val(`${tg}Vacuum`), 'smallPressure', u, 1));
    }
    this.set('grid', formatValue(val('net'), 'megawatt', u));
    const bypass = val('bypassFlow');
    this.set('bypass', bypass > 1 ? `bypass ${flow('bypassFlow')}` : '');
    this.set('relief', val('steamLost') > 1 ? `to atmosphere ${flow('steamLost')}` : '');

    // electrical
    for (const name of ELECTRICAL.buses) {
      const hz = val(`bus${name}`);
      this.attr(`bus${name}`, 'class', `mimic-bus ${hz > 49 ? 'on' : hz > 1 ? 'coasting' : 'dead'}`);
    }

    // feedwater
    this.set('deaerator', `${pressure('deaeratorPressure')} · ${(val('deaeratorLevel') * 100).toFixed(0)} % full`);
    this.set('feedT', `feedwater at ${formatValue(val('feedTemperature'), 'temperature', u)} · header ${pressure('feedHeader')}`);
    this.live('feedHeader', FEED, val('feedFlow') > 5);
    for (const n of FEED_PUMP_IDS) this.attr(`fp${n}`, 'class', `mimic-pump ${val(`fpFlow${n}`) > 1e-3 ? 'on' : ''}`);
  }
}
