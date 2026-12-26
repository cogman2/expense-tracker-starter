// Loads but never announces it is ready, like a worker stuck loading jsdom.
declare const self: Worker;
self.onmessage = () => {};

export {}; // a module, not a global script
