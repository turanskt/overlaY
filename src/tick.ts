// A clock in a worker: page timers in a hidden document are slowed, a worker's are not.
let timer: ReturnType<typeof setInterval> | undefined;
self.onmessage = (event: MessageEvent<{ every?: number }>) => {
	if (timer) clearInterval(timer);
	timer = event.data.every ? setInterval(() => postMessage(0), event.data.every) : undefined;
};
