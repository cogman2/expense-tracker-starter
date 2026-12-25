// Throws while loading, like a worker whose imports fail.
throw new Error("worker failed to load");

export {}; // a module, not a global script
