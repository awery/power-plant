import type { LogEntry, Workbench } from '../core/Workbench';
import { formatClockTime } from '../core/units';
import { h, icon, ICONS, setText } from './dom';

const SHOWN = 120;

/**
 * The event log: every message the plant gave the operator, newest first,
 * with the time on the plant clock. What a control room keeps on paper.
 */
export class AlarmLog {
  readonly el: HTMLElement;
  private list = h('ol', { class: 'log-list' });
  private count = h('span', { class: 'log-count' });
  private empty = h('p', { class: 'note log-empty', text: 'Nothing has happened yet.' });
  private unread = 0;
  private open = false;

  constructor(private bench: Workbench) {
    const head = h(
      'button',
      {
        class: 'log-head',
        attrs: { type: 'button', 'aria-expanded': 'false' },
        on: { click: () => this.setOpen(!this.open) },
      },
      h('span', { class: 'group-title', text: 'Event log' }),
      this.count,
      icon(ICONS.chevron, 14),
    );
    const body = h('div', { class: 'log-body' }, this.empty, this.list);
    this.el = h('section', { class: 'event-log' }, head, body);
    this.head = head;
    bench.on('log', (entry) => this.add(entry));
    bench.on('unloaded', () => this.clear());
    bench.on('inputs', () => {
      // a reset empties the bench's own log
      if (!bench.log.length && this.list.childElementCount) this.clear();
    });
    this.setOpen(false);
  }

  private head: HTMLElement;

  private setOpen(open: boolean): void {
    this.open = open;
    this.el.classList.toggle('open', open);
    this.head.setAttribute('aria-expanded', String(open));
    if (open) this.unread = 0;
    this.refreshCount();
  }

  private refreshCount(): void {
    setText(this.count, this.unread > 0 ? String(this.unread) : '');
    this.count.hidden = this.unread === 0;
  }

  private add(entry: LogEntry): void {
    const epoch = this.bench.instance?.sim.epoch;
    const li = h('li', { class: `log-line ${entry.level}` }, h('time', { text: formatClockTime(entry.time, epoch) }), h('span', { text: entry.text }));
    this.list.prepend(li);
    while (this.list.childElementCount > SHOWN) this.list.lastElementChild!.remove();
    this.empty.hidden = true;
    if (!this.open && (entry.level === 'warn' || entry.level === 'alert')) {
      this.unread++;
      this.refreshCount();
    }
  }

  private clear(): void {
    this.list.replaceChildren();
    this.empty.hidden = false;
    this.unread = 0;
    this.refreshCount();
  }
}
