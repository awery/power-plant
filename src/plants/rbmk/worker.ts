// The thread the RBMK-1000's simulation runs on.

import { SimHost } from '../shared/remote/host';
import type { ToSim } from '../shared/remote/protocol';
import { RbmkSim } from './sim';

// a message to oneself comes round after the messages already waiting, without a timer's delay
const again = new MessageChannel();
let turn: (() => void) | null = null;
again.port2.onmessage = () => {
  const run = turn;
  turn = null;
  run?.();
};

const host = new SimHost<RbmkSim>({
  make: (states, initial) => new RbmkSim(states, initial),
  post: (message, transfer) => (self as unknown as Worker).postMessage(message, transfer ?? []),
  soon: (run) => {
    turn = run;
    again.port1.postMessage(0);
  },
});

self.onmessage = (e: MessageEvent<ToSim>) => host.receive(e.data);
