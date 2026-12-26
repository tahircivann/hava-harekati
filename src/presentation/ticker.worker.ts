// Browsers stop animation frames in background tabs but not the timers of workers. A host who
// switches to another tab must keep simulating, or the game would freeze for all friends.
setInterval(() => postMessage(0), 16);
