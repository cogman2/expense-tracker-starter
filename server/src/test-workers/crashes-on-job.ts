// Starts fine, then crashes (uncaught) on its first job instead of answering.
declare const self: Worker;
self.onmessage = () => {
  throw new Error("worker crashed mid-job");
};
self.postMessage({ ready: true });

export {}; // a module, not a global script
