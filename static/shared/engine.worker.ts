// Worker entry for the browser engine. The parsed rows live in this worker's memory and never leave it: the only
// messages back to the page are a hash, counts, an answer value, or a bare failure (see HostResponse).
import { createRowHost } from './engine.kernel';
import type { HostRequest } from './engine.kernel';

const host = createRowHost();

self.onmessage = (event: MessageEvent<HostRequest>) => {
  void host(event.data).then((response) => {
    self.postMessage(response);
  });
};
